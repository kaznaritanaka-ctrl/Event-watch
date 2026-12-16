// 巡回: 期限の来たソースを選び、取得 → 抽出 → 正規化・重複排除 → 保存 を行う。
import type { Env } from "../env";
import type { SourceRow } from "../db";
import type { RawEvent } from "./types";
import { Fetcher, type FetchFn, type FetchResult } from "./fetcher";
import { browserRenderer, type Renderer } from "./render";
import { extractJsonLd } from "./extract/jsonld";
import { extractIcs } from "./extract/ics";
import { extractRss } from "./extract/rss";
import { extractJsonList, type JsonListConfig } from "./extract/jsonlist";
import { extractCalendar, findNextPage, type CalendarConfig, mergeDailyRepeats } from "./extract/calendar";
import { mapDoorkeeper, mapConnpass } from "./extract/apis";
import { storeEvents, loadLookup, type StoreResult } from "./store";
import { sha256Hex, ulid } from "../lib/ids";
import { nowIso, jstDate } from "../lib/time";

export interface SourceConfig {
  /** 一覧を JSON で配るサイト: 項目の場所とキー（extract/jsonlist.ts） */
  jsonList?: JsonListConfig;
  calendar?: CalendarConfig;
  /** 月別ページ: {yyyy} {mm}（0 埋め）{m}（0 埋めなし）を置き換える。count は今月を含む月数 */
  months?: { template: string; count: number };
  maxPagesPerMonth?: number;
  venueFromHall?: boolean;
  prefectures?: string[];
  /** 利用規約でプログラムからの利用が認められた公式 API。API 用ドメインの robots.txt を適用しない（利用者の判断で個別に付ける） */
  officialApi?: boolean;
  /** API の最大ページ数（Doorkeeper。既定 10） */
  maxPages?: number;
  /** 一覧を JavaScript で描くページ。Browser Rendering で描画してから読む */
  render?: boolean;
  /** 描画後、この CSS セレクタの要素が現れるまで待つ（一覧を後から読み込むページ用） */
  renderWaitFor?: string;
  /** 1 ページ目のほかに読むページ（同じサイトの一覧の続きや、構造を調べるための候補ページ） */
  extraPages?: string[];
  /** "relay": 海外から読めないサイト。利用者の NAS など国内の端末が取得して /relay/ingest に送る（Cron では取りに行かない） */
  fetchVia?: "relay";
}

export interface CrawlOutcome {
  sourceId: string;
  outcome: "ok" | "not_modified" | "robots_disallowed" | "error" | "skipped";
  extracted: number;
  store?: StoreResult;
  message?: string;
  httpStatus?: number;
}

export function dropLongPast(events: RawEvent[], refDate: string, days = 60): RawEvent[] {
  const cutoff = new Date(Date.parse(refDate + "T00:00:00Z") - days * 86400_000).toISOString().slice(0, 10);
  return events.filter((e) => !e.end || e.end >= cutoff);
}

export function monthPages(cfg: SourceConfig, baseUrl: string, today: string): string[] {
  const urls = [baseUrl, ...(cfg.extraPages ?? [])];
  if (!cfg.months) return urls;
  let y = Number(today.slice(0, 4));
  let m = Number(today.slice(5, 7));
  for (let i = 1; i < cfg.months.count; i++) {
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
    urls.push(cfg.months.template.replace("{yyyy}", String(y)).replace("{mm}", String(m).padStart(2, "0")).replace("{m}", String(m)));
  }
  return urls;
}

async function extractSource(source: SourceRow, cfg: SourceConfig, fetcher: Fetcher, env: Env): Promise<{ events: RawEvent[]; hashInput: string; httpStatus?: number; disallowed?: boolean; etag?: string | null; lastModified?: string | null; notModified?: boolean; pageUrl: string }> {
  const refDate = jstDate();
  const events: RawEvent[] = [];
  let hashInput = "";

  if (source.kind === "doorkeeper") {
    // Doorkeeper API は公開イベントの取得にもアクセストークン（Authorization: Bearer）が要る。
    // 利用条件: イベントを表示するときは Doorkeeper のイベントページへ nofollow なしでリンクする（固定ページの「公式ページ」リンクで満たす）
    if (!env.DOORKEEPER_TOKEN) throw new Error("DOORKEEPER_TOKEN が未設定");
    const prefs = cfg.prefectures && cfg.prefectures.length ? cfg.prefectures : [null];
    const maxPages = cfg.maxPages ?? 10;
    for (const pref of prefs) {
      for (let page = 1; page <= maxPages; page++) {
        const u = new URL(source.url);
        if (pref) u.searchParams.set("prefecture", pref);
        u.searchParams.set("since", new Date().toISOString());
        u.searchParams.set("sort", "starts_at");
        u.searchParams.set("locale", "ja");
        u.searchParams.set("page", String(page));
        const r = await fetcher.get(u.toString(), undefined, "application/json", { Authorization: `Bearer ${env.DOORKEEPER_TOKEN}` }, { officialApi: cfg.officialApi === true });
        if (r.disallowed) return { events, hashInput, disallowed: true, pageUrl: source.url };
        if (!r.body) break;
        const rows = JSON.parse(r.body);
        if (!Array.isArray(rows) || rows.length === 0) break;
        hashInput += r.body;
        events.push(...mapDoorkeeper(rows));
      }
    }
    return { events, hashInput, pageUrl: source.url };
  }

  if (source.kind === "connpass") {
    if (!env.CONNPASS_API_KEY) throw new Error("CONNPASS_API_KEY が未設定");
    for (const pref of cfg.prefectures ?? []) {
      const u = new URL(source.url);
      u.searchParams.set("prefecture", pref);
      u.searchParams.set("count", "100");
      u.searchParams.set("order", "2");
      // connpass は API キーをヘッダーで渡す。Fetcher を通すと robots.txt と間隔は守られる
      const r = await fetcherGetWithHeader(fetcher, u.toString(), { "X-API-Key": env.CONNPASS_API_KEY });
      if (!r) continue;
      hashInput += r;
      events.push(...mapConnpass(JSON.parse(r)));
    }
    return { events, hashInput, pageUrl: source.url };
  }

  // html / ics / rss
  const pages = source.kind === "html" ? monthPages(cfg, source.url, refDate) : [source.url];
  let first = true;
  let meta: { httpStatus?: number; etag?: string | null; lastModified?: string | null; notModified?: boolean } = {};
  for (const startUrl of pages) {
    let url: string | undefined = startUrl;
    const seen = new Set<string>();
    for (let p = 0; url && p < (cfg.maxPagesPerMonth ?? 1) && !seen.has(url); p++) {
      seen.add(url);
      if (fetcher.budget.remaining <= 1) break;
      const single = pages.length === 1 && (cfg.maxPagesPerMonth ?? 1) === 1;
      const r: FetchResult = cfg.render
        ? await fetcher.get(url, undefined, undefined, {}, { render: true, waitFor: cfg.renderWaitFor })
        : await fetcher.get(url, single ? { etag: source.etag, lastModified: source.last_modified } : undefined);
      if (first) {
        meta = { httpStatus: r.status, etag: r.etag, lastModified: r.lastModified, notModified: r.notModified };
        first = false;
        if (r.disallowed) return { events, hashInput, disallowed: true, pageUrl: source.url };
        if (r.notModified) return { events, hashInput, ...meta, pageUrl: source.url };
        if (!r.body) throw new Error(`HTTP ${r.status}`);
      }
      if (!r.body) break;
      hashInput += r.body.replace(/\s+/g, " ");
      const ctx = { url, refDate };
      if (source.kind === "ics") events.push(...extractIcs(r.body, ctx));
      else if (source.kind === "rss") events.push(...extractRss(r.body, ctx));
      else if (cfg.jsonList && /^\s*[\[{]/.test(r.body)) events.push(...extractJsonList(r.body, cfg.jsonList, ctx));
      else {
        // JSON-LD があればそれを使い、なければ会場カレンダーとして読む
        const ld = extractJsonLd(r.body, ctx);
        events.push(...(ld.length ? ld : extractCalendar(r.body, cfg.calendar ?? {}, ctx)));
      }
      url = (cfg.maxPagesPerMonth ?? 1) > 1 ? findNextPage(r.body, url) : undefined;
    }
  }
  // 月をまたぐ催事が月別ページに分かれて出る場合もまとめる。
  // 何年分もの過去の催事を並べる一覧（大学の行事一覧など）もあるので、60 日より前に終わったものは保存しない
  if (source.kind === "html") return { events: dropLongPast(mergeDailyRepeats(events), refDate), hashInput, ...meta, pageUrl: source.url };
  return { events, hashInput, ...meta, pageUrl: source.url };
}

async function fetcherGetWithHeader(fetcher: Fetcher, url: string, headers: Record<string, string>): Promise<string | null> {
  const r = await fetcher.get(url, undefined, "application/json", headers);
  return r.body;
}

export async function crawlSource(env: Env, source: SourceRow, opts: { fetchFn?: FetchFn; budget: { remaining: number }; sleep?: (ms: number) => Promise<void>; renderer?: Renderer }): Promise<CrawlOutcome> {
  const started = nowIso();
  const cfg: SourceConfig = JSON.parse(source.config || "{}");
  // 描画は config.render のソースだけ。テストでは opts.renderer を差し込む
  const renderer: Renderer | undefined = cfg.render ? (opts.renderer ?? (env.BROWSER ? browserRenderer(env.BROWSER) : undefined)) : undefined;
  const fetcher = new Fetcher({ db: env.DB, contactUrl: env.CONTACT_URL, fetchFn: opts.fetchFn, budget: opts.budget, sleep: opts.sleep, renderer });
  let outcome: CrawlOutcome;
  try {
    const r = await extractSource(source, cfg, fetcher, env);
    if (r.disallowed) {
      outcome = { sourceId: source.id, outcome: "robots_disallowed", extracted: 0, message: "robots.txt で禁止" };
      await env.DB.prepare("UPDATE sources SET robots_status = 'disallowed' WHERE id = ?1").bind(source.id).run();
    } else if (r.notModified) {
      outcome = { sourceId: source.id, outcome: "not_modified", extracted: 0, httpStatus: 304 };
    } else {
      // 分類や抽出の規則を変えたら PARSE_VERSION を上げる。ページが前回と同じでも一度は読み直して保存し直す
      const hash = await sha256Hex(`${PARSE_VERSION}\n${r.hashInput}`);
      if (hash === source.content_hash) {
        outcome = { sourceId: source.id, outcome: "not_modified", extracted: 0, httpStatus: r.httpStatus };
      } else {
        const lookup = await loadLookup(env.DB);
        const store = await storeEvents(env.DB, source, r.events, r.pageUrl, lookup);
        outcome = { sourceId: source.id, outcome: "ok", extracted: r.events.length, store, httpStatus: r.httpStatus };
        // 取得件数が前回の半分未満に減ったら、パーサーが壊れた可能性がある
        if (source.last_count !== null && source.last_count >= 5 && r.events.length < source.last_count / 2) {
          console.warn(JSON.stringify({ alert: "extracted_count_drop", source: source.id, prev: source.last_count, now: r.events.length }));
        }
        await env.DB.prepare("UPDATE sources SET content_hash = ?2, prev_count = last_count, last_count = ?3, robots_status = 'allowed' WHERE id = ?1")
          .bind(source.id, hash, r.events.length)
          .run();
      }
      await env.DB.prepare("UPDATE sources SET etag = ?2, last_modified = ?3 WHERE id = ?1").bind(source.id, r.etag ?? null, r.lastModified ?? null).run();
    }
  } catch (e) {
    outcome = { sourceId: source.id, outcome: "error", extracted: 0, message: String((e as Error)?.message ?? e).slice(0, 500) };
  } finally {
    if (renderer && !opts.renderer) await renderer.close();
  }

  const failed = outcome.outcome === "error";
  const failures = failed ? source.consecutive_failures + 1 : 0;
  // 失敗が続くソースは間隔を広げる（最大 7 日）
  const hours = failed ? Math.min(168, source.frequency_hours * 2 ** Math.min(failures - 1, 3)) : source.frequency_hours;
  const next = new Date(Date.now() + hours * 3600 * 1000).toISOString();
  await env.DB.prepare("UPDATE sources SET last_fetched_at = ?2, next_fetch_at = ?3, last_error = ?4, consecutive_failures = ?5 WHERE id = ?1")
    .bind(source.id, started, next, failed ? outcome.message ?? null : null, failures)
    .run();
  await env.DB.prepare("INSERT INTO crawl_runs (id, source_id, started_at, outcome, http_status, extracted, created, updated, message) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)")
    .bind(ulid(), source.id, started, outcome.outcome, outcome.httpStatus ?? null, outcome.extracted, outcome.store?.created ?? 0, outcome.store?.updated ?? 0, outcome.message ?? null)
    .run();
  console.log(JSON.stringify({ crawl: outcome }));
  return outcome;
}

/** Cron から呼ぶ。期限の来た active なソースを優先度順に処理する */
export function isRelaySource(s: Pick<SourceRow, "config">): boolean {
  try {
    return JSON.parse(s.config || "{}").fetchVia === "relay";
  } catch {
    return false;
  }
}

function isRenderSource(s: SourceRow): boolean {
  try {
    return JSON.parse(s.config || "{}").render === true;
  } catch {
    return false;
  }
}

/** 抽出・分類の規則の版。上げるとページ不変のソースも次の巡回で保存し直す（2: 会場ジャンルでの分類、PR 60。3: イベント URL のスキーム検証） */
export const PARSE_VERSION = 3;

export async function runScheduledCrawl(env: Env, opts: { fetchFn?: FetchFn; sleep?: (ms: number) => Promise<void>; renderer?: Renderer } = {}): Promise<CrawlOutcome[]> {
  const limit = Number(env.SOURCES_PER_RUN ?? "8");
  // 中継（NAS）のソースは Cron では取りに行かないので、件数の枠を使わせない。
  // 以前は LIMIT の中に入っていて、NAS が取れない間ずっと枠を占め、通常の巡回が 1 時間に数件しか進まなかった
  const due = (
    await env.DB.prepare(
      `SELECT * FROM sources WHERE status = 'active' AND tos_status != 'ng' AND (next_fetch_at IS NULL OR next_fetch_at <= ?1)
       AND COALESCE(config, '') NOT LIKE '%"fetchVia"%'
       ORDER BY priority ASC, COALESCE(next_fetch_at, '') ASC LIMIT ?2`,
    )
      .bind(nowIso(), limit)
      .all<SourceRow>()
  ).results;
  // Workers 無料プランのサブリクエスト上限（50）を超えないよう、1 回の実行全体で予算を共有する
  const budget = { remaining: 45 };
  const out: CrawlOutcome[] = [];
  // 描画（Browser Rendering）は無料枠が 1 日 10 分なので、1 回の実行で 1 ソースまで。残りは次の回に回る
  let rendered = 0;
  for (const s of due) {
    if (budget.remaining <= 2) break;
    if (isRelaySource(s)) continue;
    if (isRenderSource(s)) {
      if (rendered >= 1) continue;
      rendered++;
    }
    out.push(await crawlSource(env, s, { ...opts, budget }));
  }
  return out;
}
