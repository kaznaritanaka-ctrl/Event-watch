// 巡回: 期限の来たソースを選び、取得 → 抽出 → 正規化・重複排除 → 保存 を行う。
import type { Env } from "../env";
import type { SourceRow } from "../db";
import type { RawEvent } from "./types";
import { Fetcher, BudgetExhaustedError, type FetchFn, type FetchResult } from "./fetcher";
import { browserRenderer, type Renderer } from "./render";
import { extractJsonLd } from "./extract/jsonld";
import { extractIcs } from "./extract/ics";
import { extractRss } from "./extract/rss";
import { extractJsonList, type JsonListConfig } from "./extract/jsonlist";
import { applySocietyDetail, extractCalendar, findNextPage, nextNumberedPage, type CalendarConfig, mergeDailyRepeats } from "./extract/calendar";
import { mapDoorkeeper, mapConnpass, mapAxesCalendar, axesMonth, mapStudioEvents, mapAtcEvents, mapGoogleCalendar } from "./extract/apis";
import { parseSitemap, extractAggregatorEventPage } from "./extract/sitemap";
import { cancelCalendarEvents, storeEvents, loadLookup, type StoreResult } from "./store";
import { sha256Hex, ulid } from "../lib/ids";
import { nowIso, jstDate, addDays } from "../lib/time";
import { parseDateRange } from "./dates";
import { normalizeEvent } from "./store";
import { classifyFailure, judgeMove, listCandidates, looksLikeMaintenance, MaintenanceError, LONG_OUTAGE_DAYS, TEMPORARY_KINDS, type FailureKind } from "./source-status";

export interface SourceConfig {
  /** kind "studio": STUDIO CMS の公開検索 API のプロジェクト・スキーマと、対象施設の参照 UID */
  studio?: { projectId: string; schemaKey: string; facilityUids: string[] };
  /** kind "gcal": Google カレンダー API。pageUrl は出典として見せる公式ページ（API の URL ではなく） */
  gcal?: { pageUrl?: string };
  /** 一覧を JSON で配るサイト: 項目の場所とキー（extract/jsonlist.ts） */
  jsonList?: JsonListConfig;
  calendar?: CalendarConfig;
  /** 月別ページ: {yyyy} {mm}（0 埋め）{m}（0 埋めなし）を置き換える。count は今月を含む月数 */
  /** currentFromTemplate: 今月も template で読む（source.url が特定の月のページで、月が替わると古くなるソース） */
  months?: { template: string; count: number; currentFromTemplate?: boolean };
  maxPagesPerMonth?: number;
  /** 同一一覧の /page/N/ を順に読み、途中までの結果は保存しない */
  numberedPages?: boolean;
  venueFromHall?: boolean;
  prefectures?: string[];
  /** defaultPref の府県の催しだけを載せる一覧（府県の観光協会など）。題名の地名で府県を変えない */
  pinPref?: boolean;
  /** 「土日のみ」「毎週日曜」「休館日を除く」など飛び飛びの開催と読める催しを保存しない（観光一覧。src/ingest/schedule.ts） */
  skipRestrictedSchedule?: boolean;
  /** 利用規約でプログラムからの利用が認められた公式 API。API 用ドメインの robots.txt を適用しない（利用者の判断で個別に付ける） */
  officialApi?: boolean;
  /** API の最大ページ数（Doorkeeper 既定 10、connpass は全問い合わせの合計で既定 20） */
  maxPages?: number;
  /** connpass: keyword_or に渡す語（技術系に絞る） */
  keywordsOr?: string[];
  /** 同じホストへの最小の間隔（秒）。API の回数制限に合わせる（connpass は既定 12） */
  minIntervalSec?: number;
  /** connpass: 今月から何か月分を取るか（既定 3） */
  monthsAhead?: number;
  /** 会期の終了からこの日数を過ぎたら、このソースの観測を消す（他の情報源が無ければイベントも消す）。connpass の申請条件 */
  retainDaysAfterEnd?: number;
  /** 一覧を JavaScript で描くページ。Browser Rendering で描画してから読む */
  render?: boolean;
  /** 描画後、この CSS セレクタの要素が現れるまで待つ（一覧を後から読み込むページ用） */
  renderWaitFor?: string;
  /**
   * 一覧を JavaScript が POST で読み込むページ（みやこめっせ）。1 ページ目（source.url）の代わりにこの窓口へ
   * form を POST して返ってきた HTML を読む。画面の 1 ページ分（9 件など）より多くを 1 回で取れるように件数を指定する
   */
  listRequest?: { url: string; form: string };
  /** 1 ページ目のほかに読むページ（同じサイトの一覧の続きや、構造を調べるための候補ページ） */
  extraPages?: string[];
  /** "relay": 海外から読めないサイト。利用者の NAS など国内の端末が取得して /relay/ingest に送る（Cron では取りに行かない） */
  fetchVia?: "relay";
  /** kind "sitemap": sitemap.xml から読む個別ページの URL の条件と、1 回に読むページ数 */
  sitemap?: { include?: string; maxPagesPerRun?: number; refetchAfterDays?: number };
}

export interface CrawlOutcome {
  sourceId: string;
  outcome: "ok" | "not_modified" | "robots_disallowed" | "error" | "skipped";
  extracted: number;
  store?: StoreResult;
  message?: string;
  httpStatus?: number;
  /** kind "sitemap": まだ読んでいない（または更新された）ページの残り */
  backlog?: number;
}

export function dropLongPast(events: RawEvent[], refDate: string, days = 60): RawEvent[] {
  const cutoff = new Date(Date.parse(refDate + "T00:00:00Z") - days * 86400_000).toISOString().slice(0, 10);
  return events.filter((e) => !e.end || e.end >= cutoff);
}

export function monthPages(cfg: SourceConfig, baseUrl: string, today: string): string[] {
  const first = cfg.months?.currentFromTemplate ? monthUrl(cfg.months.template, Number(today.slice(0, 4)), Number(today.slice(5, 7))) : baseUrl;
  return [first, ...(cfg.extraPages ?? []), ...templateMonthPages(cfg, today).keys()];
}

function monthUrl(template: string, y: number, m: number): string {
  // 同じ置き場所が 2 回出る URL（「from={yyyy}-{mm}-01&to={yyyy}-{mm}-31」）もあるので、すべて置き換える
  return template.replaceAll("{yyyy}", String(y)).replaceAll("{mm}", String(m).padStart(2, "0")).replaceAll("{m}", String(m));
}

/** 月別ページの URL と、その月（YYYY-MM）。今月は 1 ページ目（source.url）なので含まない */
export function templateMonthPages(cfg: SourceConfig, today: string): Map<string, string> {
  const out = new Map<string, string>();
  if (!cfg.months) return out;
  let y = Number(today.slice(0, 4));
  let m = Number(today.slice(5, 7));
  for (let i = 1; i < cfg.months.count; i++) {
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
    const url = monthUrl(cfg.months.template, y, m);
    out.set(url, `${y}-${String(m).padStart(2, "0")}`);
  }
  return out;
}

/**
 * 月別ページの催事のうち、その月にかからないものを除く。
 * 京都パルスプラザは催事の無い先の月（?y=2027&m=3 など）を開くと今月の一覧を返すので、
 * 年の無い「12月4日」が URL の年（2027 年）で読まれて、1 年先の架空の催事になる
 */
export function keepEventsInMonth(events: RawEvent[], month: string): RawEvent[] {
  const first = `${month}-01`;
  const last = `${month}-31`;
  return events.filter((e) => !e.start || (e.start <= last && (e.end ?? e.start) >= first));
}

/** 取得の結果、相手のサーバーが返した状態（間隔の決め方を変える） */
export class HttpStatusError extends Error {
  constructor(readonly status: number, readonly retryAfterSec?: number) {
    super(`HTTP ${status}`);
  }
}

interface PageCacheRow {
  url: string;
  etag: string | null;
  last_modified: string | null;
  body_hash: string;
  events: string;
  next_url: string | null;
  parse_key: string;
}

/** page_cache に入れる抽出結果の上限（D1 の 1 行の上限より十分小さく） */
const PAGE_CACHE_MAX_CHARS = 500_000;

interface ExtractResult {
  cancelledIds?: string[];
  events: RawEvent[];
  hashInput: string;
  httpStatus?: number;
  disallowed?: boolean;
  etag?: string | null;
  lastModified?: string | null;
  notModified?: boolean;
  /** 1 ページ目が 301/308 で移った先 */
  movedTo?: string;
  pageUrl: string;
  backlog?: number;
  /** この回の枠が尽きて、読む予定のページを読み切れなかった */
  truncated?: boolean;
  /** 読んだページ数（304 を含む） */
  pagesRead?: number;
  /** ページ送りの上限で止めたが、次のページがあった（最初の 1 つ） */
  unreadNextPage?: string;
  /** 1 ページ目がメンテナンス中・一時停止の案内に見える */
  maintenance?: boolean;
}

async function extractSource(source: SourceRow, cfg: SourceConfig, fetcher: Fetcher, env: Env, force = false, probe = false): Promise<ExtractResult> {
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

  if (source.kind === "sitemap") return extractSitemapSource(source, cfg, fetcher, env, force);

  if (source.kind === "connpass") {
    // connpass API v2。集約・公開は connpass の承諾済み（2026-12-17）。申請どおり技術系のキーワードで絞り、今月から先の数か月分を取る
    if (!env.CONNPASS_API_KEY) throw new Error("CONNPASS_API_KEY が未設定");
    // 並び順は開催日の降順しか無いので、上限で切れても近い日のものが残るよう、今月の残りの日（ymd）→ 来月以降（ym）の順に問い合わせる
    const queries = connpassQueries(refDate, cfg.monthsAhead ?? 3);
    let pagesLeft = cfg.maxPages ?? 20;
    for (const q of queries) {
      for (let page = 0; pagesLeft > 0 && fetcher.budget.remaining > 3; page++) {
        pagesLeft--;
        const u = new URL(source.url);
        for (const k of cfg.keywordsOr ?? []) u.searchParams.append("keyword_or", k);
        u.searchParams.set(q.key, q.value);
        u.searchParams.set("count", "100");
        u.searchParams.set("start", String(page * 100 + 1));
        u.searchParams.set("order", "2");
        // connpass API は短い間隔で続けて呼ぶと 429 を返す（6 秒おきで 2 回に 1 回 429 だった）。間を空け、429 なら 1 回だけ待って取り直す
        const get = () => fetcher.get(u.toString(), undefined, "application/json", { "X-API-Key": env.CONNPASS_API_KEY! }, { officialApi: cfg.officialApi === true, minIntervalSec: cfg.minIntervalSec ?? 12 });
        let r = await get();
        if (r.status === 429 && fetcher.budget.remaining > 2) r = await get();
        if (r.disallowed) return { events, hashInput, disallowed: true, pageUrl: source.url };
        if (!r.body) {
          if (events.length === 0) throw new Error(`connpass API HTTP ${r.status}`);
          console.log(JSON.stringify({ connpass_stop: { query: q.value, page, status: r.status } }));
          break;
        }
        const json = JSON.parse(r.body);
        hashInput += r.body;
        events.push(...mapConnpass(json));
        const returned = Array.isArray(json?.events) ? json.events.length : 0;
        if (returned < 100 || (typeof json?.results_available === "number" && (page + 1) * 100 >= json.results_available)) break;
      }
    }
    return { events, hashInput, pageUrl: source.url };
  }

  if (source.kind === "studio") {
    // STUDIO CMS の公開検索 API（マリンメッセ福岡・福岡国際会議場の公式サイトが使用）。
    // 全施設の文書が 1 つのスキーマに同居するので全件を取り、施設の参照 UID で振り分ける（mapStudioEvents）。
    // 日付は表示テキストしかなく年も無いため、曜日との照合で年を推定する（extract/apis.ts の parseStudioDateText）
    const st = cfg.studio;
    if (!st?.projectId || !st?.schemaKey || !st?.facilityUids?.length) throw new Error("studio ソースには config.studio.projectId / schemaKey / facilityUids が必要");
    const seen = new Set<string>();
    for (let offset = 0; offset < 2500; offset += 500) {
      const q = btoa(JSON.stringify({ project_id: st.projectId, schema_key: st.schemaKey, offset, limit: 500 }));
      const u = `${source.url}?q=${encodeURIComponent(q)}`;
      const r = await fetcher.get(u, undefined, "application/json", undefined, { officialApi: cfg.officialApi === true });
      if (r.disallowed) return { events, hashInput, disallowed: true, pageUrl: source.url };
      if (!r.body || r.status >= 400) throw new HttpStatusError(r.status, r.retryAfterSec);
      const json = JSON.parse(r.body);
      if (!Array.isArray(json)) throw new Error("STUDIO: 一覧形式が不正です");
      const signature = JSON.stringify(json.map(item => item?.document?.name ?? item));
      if (seen.has(signature)) throw new Error("STUDIO: 同じページが返りました");
      seen.add(signature);
      hashInput += r.body;
      events.push(...mapStudioEvents(json, { facilityUids: st.facilityUids, refDate }));
      if (json.length < 500) return { events, hashInput, pageUrl: source.url, pagesRead: offset / 500 + 1 };
      if (json.length > 500) throw new Error("STUDIO: ページ件数が不正です");
    }
    return { events, hashInput, pageUrl: source.url, pagesRead: 5, unreadNextPage: source.url };
  }


  if (source.kind === "axes") {
    // アクセスサッポロ: 月別ページの script 埋め込みデータ（this.events[N]）を読む。
    // 月またぎの会期を復元するため、前月〜2 か月先の 4 ページ分をまとめて id で名寄せする
    const [ry, rm] = refDate.split("-").map(Number);
    const bodies: string[] = [];
    for (let off = -1; off <= 2; off++) {
      const t = new Date(Date.UTC(ry, rm - 1 + off, 1));
      const u = `${source.url}?input[year]=${t.getUTCFullYear()}&input[month]=${t.getUTCMonth() + 1}`;
      const r = await fetcher.get(u, undefined, "text/html");
      if (r.disallowed) return { events, hashInput, disallowed: true, pageUrl: source.url };
      if (!r.body || r.status >= 400) throw new HttpStatusError(r.status, r.retryAfterSec);
      const ym = axesMonth(r.body);
      if (!ym || ym.year !== t.getUTCFullYear() || ym.month !== t.getUTCMonth() + 1)
        throw new Error("アクセスサッポロ: 月別ページの年月が一致しません");
      hashInput += r.body;
      bodies.push(r.body);
    }
    events.push(...mapAxesCalendar(bodies));
    return { events, hashInput, pageUrl: source.url, pagesRead: bodies.length };
  }


  if (source.kind === "gcal") {
    // Google カレンダー API v3 の events.list（公開カレンダー）。calendar.google.com の iCal は robots.txt が全面禁止のため使わない。
    // キーは URL に載せずヘッダーで送る（ログや記録に URL が残っても漏れないように）
    if (!env.GOOGLE_CALENDAR_API_KEY) throw new Error("GOOGLE_CALENDAR_API_KEY が未設定");
    const maxPages = cfg.maxPages ?? 3;
    const cancelledIds: string[] = [];
    let pageToken: string | undefined;
    for (let page = 1; page <= maxPages; page++) {
      const u = new URL(source.url);
      u.searchParams.set("showDeleted", "true");
      u.searchParams.set("singleEvents", "true");
      u.searchParams.set("orderBy", "startTime");
      u.searchParams.set("timeMin", `${addDays(refDate, -60)}T00:00:00+09:00`);
      u.searchParams.set("timeMax", `${addDays(refDate, 730)}T00:00:00+09:00`);
      u.searchParams.set("timeZone", "Asia/Tokyo");
      u.searchParams.set("maxResults", "2500");
      if (pageToken) u.searchParams.set("pageToken", pageToken);
      const r = await fetcher.get(u.toString(), undefined, "application/json", { "X-goog-api-key": env.GOOGLE_CALENDAR_API_KEY }, { officialApi: cfg.officialApi === true });
      if (r.disallowed) return { events, hashInput, disallowed: true, pageUrl: source.url };
      if (!r.body || r.status >= 400) throw new HttpStatusError(r.status, r.retryAfterSec);
      const json = JSON.parse(r.body);
      if (!Array.isArray(json?.items)) throw new Error("Google カレンダー API: items がありません");
      // etag・updated は中身が同じでも変わりうるので、変化の判定には予定そのものだけを使う
      hashInput += JSON.stringify(json.items);
      // 削除通知は id しかない場合もある。全ページの取得成功後にのみ反映する。
      for (const item of json.items) {
        if (item?.status === "cancelled" && typeof item.id === "string") cancelledIds.push("gcal:" + item.id);
      }
      events.push(...mapGoogleCalendar({ items: json.items.filter((item: any) => item?.status !== "cancelled") }, { pageUrl: cfg.gcal?.pageUrl }));
      if (!json.nextPageToken) return { events, cancelledIds, hashInput, pageUrl: source.url, pagesRead: page };
      pageToken = String(json.nextPageToken);
    }
    return { events, hashInput, pageUrl: source.url, pagesRead: maxPages, unreadNextPage: source.url };
  }

  if (source.kind === "atc") {
    // ATC 公式サイトのイベント API（/event/ 一覧の表示に使う wp-json）。トップページのイベント欄に
    // 載らない催事も全件返るため、従来の html ソース（s-atc）と併存させる（2026-12-28 に構造を確認）
    const maxPages = cfg.maxPages ?? 5;
    const seen = new Set<string>();
    let received = 0;
    for (let page = 1; page <= maxPages; page++) {
      const u = new URL(source.url);
      if (page > 1) u.searchParams.set("page", String(page));
      const r = await fetcher.get(u.toString(), undefined, "application/json");
      if (r.disallowed) return { events, hashInput, disallowed: true, pageUrl: source.url };
      if (!r.body || r.status >= 400) throw new HttpStatusError(r.status, r.retryAfterSec);
      const json = JSON.parse(r.body);
      const rows = Array.isArray(json) ? json : json?.events;
      if (!Array.isArray(rows)) throw new Error("ATC API: events がありません");
      const signature = JSON.stringify(rows);
      if ((json.page != null && Number(json.page) !== page) || seen.has(signature)) {
        throw new Error("ATC API: ページが進みません " + page);
      }
      seen.add(signature);
      received += rows.length;
      hashInput += r.body;
      events.push(...mapAtcEvents(json));
      if (!json.has_more) {
        if (received < Number(json.total)) throw new Error("ATC API: 総件数に未達");
        return { events, hashInput, pageUrl: source.url, pagesRead: page };
      }
      if (page === maxPages) {
        u.searchParams.set("page", String(page + 1));
        return { events, hashInput, pageUrl: source.url, pagesRead: page, unreadNextPage: u.toString() };
      }
    }
    throw new Error("ATC API: maxPages が不正です");
  }

  // html / ics / rss
  // ページごとに ETag / Last-Modified と抽出結果を page_cache に残し、次回は条件付きで取る。
  // 304 のページは前回の抽出結果をそのまま使う（月別ページなど複数ページのソースも、変わったページだけ読む）
  const pages = [...new Set(source.kind === "html" ? monthPages(cfg, source.url, refDate) : [source.url])];
  const monthOf = source.kind === "html" ? templateMonthPages(cfg, refDate) : new Map<string, string>();
  const parseKey = await sha256Hex(`${PARSE_VERSION}\n${source.config || ""}`);
  let first = true;
  let meta: { httpStatus?: number; etag?: string | null; lastModified?: string | null; notModified?: boolean; movedTo?: string } = {};
  let allNotModified = true;
  let truncated = false;
  let pagesRead = 0;
  let unreadNextPage: string | undefined;
  let maintenance = false;
  const pageSet = new Set(pages);
  const maxPages = cfg.maxPagesPerMonth ?? 1;
  for (const startUrl of pages) {
    if (truncated) break;
    let url: string | undefined = startUrl;
    const seen = new Set<string>();
    for (let p = 0; url && p < maxPages && !seen.has(url); p++) {
      seen.add(url);
      if (fetcher.budget.remaining <= 1) {
        truncated = true;
        break;
      }
      // 1 ページ目を POST の窓口で読むソース。応答に ETag などが無いので page_cache は使わない
      const post = cfg.listRequest && startUrl === source.url && p === 0 ? cfg.listRequest : undefined;
      if (post) url = post.url;
      const cached: PageCacheRow | null =
        !cfg.render && !post && !force
          ? await env.DB.prepare("SELECT url, etag, last_modified, body_hash, events, next_url, parse_key FROM page_cache WHERE url = ?1 AND source_id = ?2").bind(url, source.id).first<PageCacheRow>()
          : null;
      const valid: PageCacheRow | null = cached && cached.parse_key === parseKey ? cached : null;
      const r: FetchResult = post
        ? await fetcher.get(post.url, undefined, undefined, {}, { form: post.form })
        : cfg.render
          ? await fetcher.get(url, undefined, undefined, {}, { render: true, waitFor: cfg.renderWaitFor })
          : await fetcher.get(url, valid ? { etag: valid.etag, lastModified: valid.last_modified } : undefined);
      if (probe && r.finalUrl !== url) return { events: [], hashInput, pageUrl: source.url };
      if (first) {
        // 304 でもソース全体が変わっていないとは限らない（他のページが変わり得る）。変化の有無は内容ハッシュで決める
        meta = { httpStatus: r.status, etag: r.etag, lastModified: r.lastModified, movedTo: r.permanentRedirect && r.finalUrl !== url ? r.finalUrl : undefined };
        first = false;
        if (r.disallowed) return { events, hashInput, disallowed: true, pageUrl: source.url };
        if (!r.notModified && !r.body) throw new HttpStatusError(r.status, r.retryAfterSec);
        if (r.body && looksLikeMaintenance(r.body)) maintenance = true;
      }
      pagesRead++;
      if (r.notModified && valid) {
        events.push(...(JSON.parse(valid.events) as RawEvent[]));
        hashInput += valid.body_hash;
        url = valid.next_url ?? undefined;
        continue;
      }
      allNotModified = false;
      // 続きのページが失敗したときは部分的な結果を正常な巡回として保存しない。
      if (p > 0 && r.disallowed) return { events, hashInput, disallowed: true, pageUrl: source.url };
      if (p > 0 && (!r.body || r.status >= 400)) throw new HttpStatusError(r.status, r.retryAfterSec);
      if (!r.body) break;
      const bodyHash = await sha256Hex(r.body.replace(/\s+/g, " "));
      hashInput += bodyHash;
      const ctx = { url, refDate };
      const pageEvents: RawEvent[] = [];
      if (source.kind === "ics") pageEvents.push(...extractIcs(r.body, ctx));
      else if (source.kind === "rss") pageEvents.push(...extractRss(r.body, ctx));
      else if (cfg.jsonList && (cfg.jsonList.embedded || /^\s*[\[{]/.test(r.body))) pageEvents.push(...extractJsonList(r.body, cfg.jsonList, ctx));
      else {
        // JSON-LD があればそれを使い、なければ会場カレンダーとして読む
        const ld = extractJsonLd(r.body, ctx);
        pageEvents.push(...(ld.length ? ld : extractCalendar(r.body, cfg.calendar ?? {}, ctx)));
      }
      const month = monthOf.get(startUrl);
      if (month) {
        const kept = keepEventsInMonth(pageEvents, month);
        pageEvents.length = 0;
        pageEvents.push(...kept);
      }
      events.push(...pageEvents);
      // 次のページは、たどらない設定（maxPagesPerMonth が 1）でも探して残す。上限で止めたのに続きがあったことを記録するため
      const foundNext = cfg.numberedPages ? nextNumberedPage(r.body, url) : findNextPage(r.body, url);
      const nextUrl = foundNext && foundNext !== url ? foundNext : undefined;
      // 条件付き取得に使える値があるページだけ残す（無ければ次回も全部取るので残しても意味が無い）
      const eventsJson = JSON.stringify(pageEvents);
      if (probe || meta.movedTo) {
        // Do not mutate cache before a move has been verified.
      } else if (!cfg.render && !post && (r.etag || r.lastModified) && eventsJson.length <= PAGE_CACHE_MAX_CHARS) {
        await env.DB.prepare(
          `INSERT INTO page_cache (url, source_id, etag, last_modified, body_hash, events, next_url, parse_key, fetched_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
           ON CONFLICT(url) DO UPDATE SET source_id = excluded.source_id, etag = excluded.etag, last_modified = excluded.last_modified, body_hash = excluded.body_hash, events = excluded.events, next_url = excluded.next_url, parse_key = excluded.parse_key, fetched_at = excluded.fetched_at`,
        )
          .bind(url, source.id, r.etag, r.lastModified, bodyHash, eventsJson, nextUrl ?? null, parseKey, nowIso())
          .run();
      } else if (cached) {
        await env.DB.prepare("DELETE FROM page_cache WHERE url = ?1").bind(url).run();
      }
      url = nextUrl;
    }
    // ページ送りの上限で止めたのに続きがあった（月別ページとして別に読む URL は除く）
    if (!truncated && url && !seen.has(url) && !pageSet.has(url) && !unreadNextPage) unreadNextPage = url;
  }
  if (allNotModified && !first) meta = { ...meta, httpStatus: 304 };
  // 月をまたぐ催事が月別ページに分かれて出る場合もまとめる。
  // 何年分もの過去の催事を並べる一覧（大学の行事一覧など）もあるので、60 日より前に終わったものは保存しない
  if (source.id === "s-sice") {
    // 一覧が304でも詳細の会期や会場は変化し得る。学会サイト内の行事ページだけを読む。
    for (const ev of dropLongPast(events, refDate).slice(0, 40)) {
      if (!ev.url || !ev.url.startsWith("https://www.sice.jp/info/")) continue;
      if (fetcher.budget.remaining <= 1) throw new BudgetExhaustedError();
      const detail = await fetcher.get(ev.url);
      if (!detail.disallowed && detail.body && detail.status === 200) {
        applySocietyDetail(ev, detail.body, refDate);
        hashInput += JSON.stringify([ev.url, ev.start, ev.end, ev.venueName, ev.attendanceMode]);
      }
    }
  }
  if (source.kind === "html") return { events: dropLongPast(mergeDailyRepeats(events), refDate), hashInput, ...meta, pageUrl: source.url, truncated, pagesRead, unreadNextPage, maintenance };
  return { events, hashInput, ...meta, pageUrl: source.url, truncated, pagesRead, unreadNextPage, maintenance };
}

interface SitemapCacheRow {
  url: string;
  last_modified: string | null;
  parse_key: string;
  fetched_at: string;
}

/**
 * kind "sitemap": 自治体のイベント情報集約サイトのように、sitemap.xml に個別ページを lastmod 付きで並べるサイト。
 * 1 回の巡回では、まだ読んでいないページと lastmod が変わったページだけを少しずつ読む（サブリクエストの枠に収める）。
 * 読んだページは page_cache（last_modified に sitemap の lastmod）に残し、返すのはこの回に読んだページの催しだけ
 * （保存は差分。sitemap から消えたページの記録は消すが、保存済みの催しは消さない）
 */
async function extractSitemapSource(source: SourceRow, cfg: SourceConfig, fetcher: Fetcher, env: Env, force: boolean): Promise<ExtractResult> {
  const refDate = jstDate();
  const sm = cfg.sitemap ?? {};
  const r = await fetcher.get(source.url, undefined, "application/xml,text/xml;q=0.9,*/*;q=0.8");
  if (r.disallowed) return { events: [], hashInput: "", disallowed: true, pageUrl: source.url };
  if (!r.body) throw new HttpStatusError(r.status, r.retryAfterSec);
  const entries = parseSitemap(r.body, sm.include ?? "/events/");
  const parseKey = await sha256Hex(`${PARSE_VERSION}\n${source.config || ""}`);
  const cached = new Map(
    (
      await env.DB.prepare("SELECT url, last_modified, parse_key, fetched_at FROM page_cache WHERE source_id = ?1").bind(source.id).all<SitemapCacheRow>()
    ).results.map((c) => [c.url, c]),
  );
  // 読む順: 初めてのページ → 抽出の規則が変わったページ → lastmod が変わったページ（前回の取得から refetchAfterDays 日以上たったものだけ。
  // 集約サイトは表示の更新だけで lastmod が一斉に変わることがあり、毎回すべて読み直すと枠が足りない）
  const refetchBefore = new Date(Date.now() - (sm.refetchAfterDays ?? 3) * 86400_000).toISOString();
  const fresh: string[] = [];
  const reparse: string[] = [];
  const changed: { url: string; fetchedAt: string }[] = [];
  for (const e of entries) {
    const c = cached.get(e.loc);
    if (!c || force) fresh.push(e.loc);
    else if (c.parse_key !== parseKey) reparse.push(e.loc);
    else if (e.lastmod && c.last_modified !== e.lastmod && c.fetched_at < refetchBefore) changed.push({ url: e.loc, fetchedAt: c.fetched_at });
  }
  changed.sort((a, b) => a.fetchedAt.localeCompare(b.fetchedAt));
  const todo = [...fresh, ...reparse, ...changed.map((c) => c.url)];
  const lastmodOf = new Map(entries.map((e) => [e.loc, e.lastmod]));

  const events: RawEvent[] = [];
  let hashInput = "";
  let done = 0;
  const limit = sm.maxPagesPerRun ?? 15;
  for (const url of todo) {
    // 同じ回の他のソースのために少し残す
    if (done >= limit || fetcher.budget.remaining <= 2) break;
    const p = await fetcher.get(url);
    done++;
    if (p.disallowed) continue;
    const pageEvents = p.body ? extractAggregatorEventPage(p.body, { url, refDate }) : [];
    const bodyHash = p.body ? await sha256Hex(p.body.replace(/\s+/g, " ")) : `status:${p.status}`;
    hashInput += bodyHash;
    events.push(...pageEvents);
    // 取れなかったページ（404 など）も記録し、lastmod が変わるまで読み直さない
    await env.DB.prepare(
      `INSERT INTO page_cache (url, source_id, etag, last_modified, body_hash, events, next_url, parse_key, fetched_at) VALUES (?1, ?2, NULL, ?3, ?4, ?5, NULL, ?6, ?7)
       ON CONFLICT(url) DO UPDATE SET source_id = excluded.source_id, etag = NULL, last_modified = excluded.last_modified, body_hash = excluded.body_hash, events = excluded.events, next_url = NULL, parse_key = excluded.parse_key, fetched_at = excluded.fetched_at`,
    )
      .bind(url, source.id, lastmodOf.get(url) ?? null, bodyHash, JSON.stringify(pageEvents).slice(0, PAGE_CACHE_MAX_CHARS), parseKey, nowIso())
      .run();
  }
  // sitemap から消えたページ（終わった催しなど）の記録を消す
  if (entries.length) {
    await env.DB.prepare("DELETE FROM page_cache WHERE source_id = ?1 AND url NOT IN (SELECT value FROM json_each(?2))")
      .bind(source.id, JSON.stringify(entries.map((e) => e.loc)))
      .run();
  }
  return {
    events: dropLongPast(events, refDate),
    hashInput,
    httpStatus: r.status,
    notModified: done === 0,
    pageUrl: source.url,
    backlog: todo.length - done,
  };
}

export async function crawlSource(
  env: Env,
  source: SourceRow,
  opts: {
    fetchFn?: FetchFn;
    budget: { remaining: number };
    sleep?: (ms: number) => Promise<void>;
    renderer?: Renderer;
    force?: boolean;
    /**
     * 枠が尽きて読み切れなかったときも、読めた分を保存する。既定は保存せず、次の回に読み直す
     * （以前は読めた月だけを保存し、残りの月は次の巡回日まで読まれず、件数の急減の警告も出ていた）
     */
    allowPartial?: boolean;
  },
): Promise<CrawlOutcome> {
  const started = nowIso();
  const cfg: SourceConfig = JSON.parse(source.config || "{}");
  // 移転先を自動で採ったソースは、その URL を読む（data/sources.json の URL を人が書き換えると、種データの投入で消える）
  if (source.url_override) source = { ...source, url: source.url_override };
  // 描画は config.render のソースだけ。テストでは opts.renderer を差し込む
  const renderer: Renderer | undefined = cfg.render ? (opts.renderer ?? (env.BROWSER ? browserRenderer(env.BROWSER) : undefined)) : undefined;
  const fetcher = new Fetcher({ db: env.DB, contactUrl: env.CONTACT_URL, fetchFn: opts.fetchFn, budget: opts.budget, sleep: opts.sleep, renderer });
  let outcome: CrawlOutcome;
  let movedTo: string | null = null;
  let httpError: HttpStatusError | null = null;
  let backlog: number | undefined;
  let health: SourceHealth | null = null;
  let failureKind: FailureKind | null = null;
  let review: { reason: string; detail?: string } | null | undefined; // undefined: 変えない / null: 外す
  let urlOverride: string | null | undefined;
  let retrySoon = false;
  let holdForReview = false;
  try {
    const r = await extractSource(source, cfg, fetcher, env, opts.force === true);
    // メンテナンス中の案内だけが返ったときは、0 件として保存せず一時的な失敗にする
    if (r.maintenance && r.events.length === 0) throw new MaintenanceError();
    // 移転（301・308）: 新しい先を自動で採るか、人の確認に回すか。前回と同じ催しの数は保存の前に数える
    if (r.movedTo && r.movedTo !== source.url) {
      const overlap = await knownOverlap(env.DB, source, r.events);
      const j = judgeMove(source.url, r.movedTo, r.events.length, source.last_count, overlap);
      if (j.apply) {
        urlOverride = r.movedTo;
        await recordUrlChange(env.DB, source.id, source.url, r.movedTo, "redirect", true, j.evidence, started);
        console.warn(JSON.stringify({ alert: "source_url_updated", source: source.id, from: source.url, to: r.movedTo, evidence: j.evidence }));
      } else {
        review = { reason: j.review!, detail: `${r.movedTo}（${j.evidence}）` };
        // 審査を通らなかった転送は、誤った先の催しを載せかねないので、確認が済むまで保存しない
        holdForReview = true;
      }
    }
    if ((cfg.numberedPages || source.kind === "atc" || source.kind === "studio" || source.kind === "gcal") && r.unreadNextPage) {
      health = await measureHealth(env.DB, source, cfg, r, jstDate());
      await env.DB.prepare("UPDATE sources SET health = ?2 WHERE id = ?1").bind(source.id, JSON.stringify(health)).run();
      throw new Error("巡回: page_capped（未取得ページあり）");
    }
    if (r.truncated && (cfg.numberedPages || !opts.allowPartial)) throw new BudgetExhaustedError();
    if (r.truncated) console.warn(JSON.stringify({ alert: "crawl_truncated", source: source.id, extracted: r.events.length }));
    movedTo = r.movedTo ?? null;
    backlog = r.backlog;
    if (r.disallowed) {
      outcome = { sourceId: source.id, outcome: "robots_disallowed", extracted: 0, message: "robots.txt で禁止" };
      await env.DB.prepare("UPDATE sources SET robots_status = 'disallowed' WHERE id = ?1").bind(source.id).run();
    } else if (r.notModified) {
      outcome = { sourceId: source.id, outcome: "not_modified", extracted: 0, httpStatus: 304 };
    } else if (holdForReview) {
      // 件数・内容の記録（last_count・content_hash）は前回のまま残し、人が転送先を確かめてから読み直す
      outcome = { sourceId: source.id, outcome: "skipped", extracted: 0, message: `転送先の確認待ちのため保存しない（${review?.reason}）`, httpStatus: r.httpStatus };
    } else {
      // 分類や抽出の規則を変えたら PARSE_VERSION を上げる。ページが前回と同じでも一度は読み直して保存し直す
      const hash = await sha256Hex(`${PARSE_VERSION}\n${r.hashInput}`);
      if (hash === source.content_hash && source.kind !== "sitemap") {
        outcome = { sourceId: source.id, outcome: "not_modified", extracted: 0, httpStatus: r.httpStatus };
      } else {
        const lookup = await loadLookup(env.DB);
        const store = await storeEvents(env.DB, source, r.events, r.pageUrl, lookup);
        if (r.cancelledIds?.length) store.updated += await cancelCalendarEvents(env.DB, source.id, r.cancelledIds);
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
      // 取りこぼしの兆候（sitemap は少しずつ読むので対象外）
      if (source.kind !== "sitemap") {
        health = await measureHealth(env.DB, source, cfg, r, jstDate());
        if (health.flags.length) console.warn(JSON.stringify({ alert: "source_health", source: source.id, flags: health.flags }));
        await env.DB.prepare("UPDATE sources SET health = ?2 WHERE id = ?1").bind(source.id, JSON.stringify(health)).run();
      }
      if (review === undefined) {
        // 構造が変わった疑い: 前回 3 件以上あったのに 0 件（0 件が続く間は外さない）。催しが取れたら確認の理由を外す
        if (r.events.length === 0 && ((source.last_count ?? 0) >= 3 || source.review_reason === "zero_events")) review = { reason: "zero_events", detail: `前回 ${source.last_count ?? 0} 件 → 0 件` };
        else if (r.events.length > 0) review = null;
      }
    }
  } catch (e) {
    // 枠切れはソースの失敗ではない。保存も失敗の回数も次回の予定も変えず、次の回にもう一度読む（finally で描画は閉じる）
    if (e instanceof BudgetExhaustedError) return recordBudgetSkip(env, source, started);
    if (e instanceof HttpStatusError) httpError = e;
    outcome = { sourceId: source.id, outcome: "error", extracted: 0, message: describeError(e), httpStatus: httpError?.status };
    failureKind = classifyFailure(e);
    const since = source.failure_kind === failureKind && source.failure_since ? source.failure_since : started;
    if (failureKind === "blocked") review = { reason: "blocked", detail: outcome.message };
    else if (TEMPORARY_KINDS.has(failureKind) && Date.parse(started) - Date.parse(since) >= LONG_OUTAGE_DAYS * 86400_000) {
      review = { reason: "long_outage", detail: `${failureKind}（${since.slice(0, 10)} から）` };
    } else if (failureKind === "gone" && source.failure_kind === "gone" && ["html", "ics", "rss"].includes(source.kind)) {
      // 2 回続けて無い（前回も 404・410 で、7 日以上空けて確かめた）一覧は、同じサイトのトップから代わりの一覧を探す
      const found = await discoverReplacement(env, source, cfg, fetcher, started);
      if (found?.apply) {
        urlOverride = found.url;
        retrySoon = true;
        review = null;
      } else review = found ? { reason: "gone_candidate", detail: `${found.url}（${found.evidence}）` } : { reason: "gone", detail: outcome.message };
    }
  } finally {
    if (renderer && !opts.renderer) await renderer.close();
  }

  const failed = outcome.outcome === "error";
  const failures = failed ? source.consecutive_failures + 1 : 0;
  // 続けて変化の無かった回数。保存して何も変わらなかった回も「変化なし」と数える（本文の飾りだけが変わるページのため）
  const changed = outcome.outcome === "ok" && (outcome.store ? outcome.store.created + outcome.store.updated > 0 : true);
  const streak = failed ? source.unchanged_streak ?? 0 : changed ? 0 : (source.unchanged_streak ?? 0) + 1;
  if (backlog !== undefined) outcome.backlog = backlog;
  // 読み残しのある sitemap ソースは、次の回（1 時間後）に続きを読む。代わりの一覧を自動で採ったときも 1 時間後に読む
  const hours = (!failed && backlog) || retrySoon ? 1 : nextIntervalHours(source, { failed, failures, streak, httpStatus: httpError?.status, retryAfterSec: httpError?.retryAfterSec });
  const next = new Date(Date.now() + hours * 3600 * 1000).toISOString();
  if (httpError && BLOCKED_STATUSES.has(httpError.status)) console.warn(JSON.stringify({ alert: "http_blocked", source: source.id, status: httpError.status }));
  if (movedTo && movedTo !== source.moved_to) console.warn(JSON.stringify({ alert: "moved_permanently", source: source.id, from: source.url, to: movedTo }));
  await env.DB.prepare("UPDATE sources SET last_fetched_at = ?2, next_fetch_at = ?3, last_error = ?4, consecutive_failures = ?5, unchanged_streak = ?6, moved_to = ?7 WHERE id = ?1")
    .bind(source.id, started, next, failed ? outcome.message ?? null : null, failures, streak, failed ? source.moved_to ?? null : movedTo)
    .run();
  // 失敗の種類と、人の確認の理由（理由が変わったときだけ開始日時を更新する）
  const since = failed ? (source.failure_kind === failureKind && source.failure_since ? source.failure_since : started) : null;
  const sets: string[] = ["failure_kind = ?2", "failure_since = ?3", "last_ok_at = COALESCE(?4, last_ok_at)"];
  const vals: unknown[] = [source.id, failed ? failureKind : null, since, failed || holdForReview ? null : started];
  if (review !== undefined) {
    sets.push("review_reason = ?5", "review_detail = ?6", "review_since = ?7");
    vals.push(review?.reason ?? null, review?.detail ?? null, review ? (source.review_reason === review.reason && source.review_since ? source.review_since : started) : null);
  }
  if (urlOverride !== undefined) {
    sets.push(`url_override = ?${vals.length + 1}`);
    vals.push(urlOverride);
  }
  await env.DB.prepare(`UPDATE sources SET ${sets.join(", ")} WHERE id = ?1`).bind(...vals).run();
  await env.DB.prepare("INSERT INTO crawl_runs (id, source_id, started_at, outcome, http_status, extracted, created, updated, message, health, failure_kind) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)")
    .bind(ulid(), source.id, started, outcome.outcome, outcome.httpStatus ?? null, outcome.extracted, outcome.store?.created ?? 0, outcome.store?.updated ?? 0, outcome.message ?? null, health ? JSON.stringify(health) : null, failureKind)
    .run();
  console.log(JSON.stringify({ crawl: outcome }));
  return outcome;
}

/**
 * 取りこぼしの兆候。どれも「壊れている」とは限らないが、手で網羅率を測るまで気づけなかった不具合の多くがこの形をしていた
 * （幕張メッセの 20 件だけ・東京国際フォーラムの今月分だけ・ポートメッセなごやの全件「会場未定」など）。
 *   page_capped   : ページ送りの上限で止めたのに、次のページがあった
 *   horizon_short : 月別ページを読む設定なのに、最も先の催しが最後の月に届かない
 *   mostly_held   : これからの催しの半分以上が保留（会場未定・会期 1 年超）で公開されていない
 *   count_dropped : 取れた件数が前回の半分未満に減った
 */
export interface SourceHealth {
  checked_at: string;
  pages_read: number;
  count: number;
  prev_count: number | null;
  furthest_date: string | null;
  expected_until: string | null;
  unread_next_page: string | null;
  upcoming: number;
  held: number;
  flags: ("page_capped" | "horizon_short" | "mostly_held" | "count_dropped")[];
}

/** 月別ページの最後の月の 1 日（その月にかかる催しがあれば、先の月まで読めているとみなす） */
export function expectedUntil(cfg: SourceConfig, today: string): string | null {
  if (!cfg.months || cfg.months.count < 2) return null;
  const d = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1 + cfg.months.count - 1, 1));
  return d.toISOString().slice(0, 10);
}

async function measureHealth(db: D1Database, source: SourceRow, cfg: SourceConfig, r: ExtractResult, today: string): Promise<SourceHealth> {
  // 抽出の段階では日付が文字列（dateText）のままのものが多いので、保存のときと同じ読み方で会期の終わりを出す
  let furthest: string | null = null;
  for (const e of r.events) {
    const d = e.end ?? e.start ?? (e.dateText ? (parseDateRange(e.dateText, { refDate: today })?.end ?? null) : null);
    if (d && (!furthest || d > furthest)) furthest = d;
  }
  const until = expectedUntil(cfg, today);
  // このソースで観測した、これからの催しのうち保留のもの（公開の検索に出ない）
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS upcoming, SUM(CASE WHEN (e.pref_code IS NULL AND e.attendance_mode != 'online') OR e.hold_reason IS NOT NULL THEN 1 ELSE 0 END) AS held
       FROM observations o JOIN events e ON e.id = o.event_id WHERE o.source_id = ?1 AND e.end_date >= ?2`,
    )
    .bind(source.id, today)
    .first<{ upcoming: number; held: number | null }>();
  const upcoming = row?.upcoming ?? 0;
  const held = row?.held ?? 0;
  const flags: SourceHealth["flags"] = [];
  if (r.unreadNextPage) flags.push("page_capped");
  // 読めた日付が 1 つも無いときは判定しない（件数 0 は count_dropped で拾う）
  if (until && furthest && furthest < until) flags.push("horizon_short");
  if (upcoming >= 3 && held * 2 >= upcoming) flags.push("mostly_held");
  if (source.last_count !== null && source.last_count >= 5 && r.events.length < source.last_count / 2) flags.push("count_dropped");
  return {
    checked_at: nowIso(),
    pages_read: r.pagesRead ?? 0,
    count: r.events.length,
    prev_count: source.last_count,
    furthest_date: furthest,
    expected_until: until,
    unread_next_page: r.unreadNextPage ?? null,
    upcoming,
    held,
    flags,
  };
}

/** 枠切れで読み切れなかった回の記録。sources の状態は変えないので、期限が来たままになり次の回に選ばれる */
async function recordBudgetSkip(env: Env, source: SourceRow, started: string): Promise<CrawlOutcome> {
  const outcome: CrawlOutcome = { sourceId: source.id, outcome: "skipped", extracted: 0, message: "この回の取得の枠を使い切ったため、次の回に読み直す" };
  await env.DB.prepare("INSERT INTO crawl_runs (id, source_id, started_at, outcome, http_status, extracted, created, updated, message) VALUES (?1, ?2, ?3, ?4, NULL, 0, 0, 0, ?5)")
    .bind(ulid(), source.id, started, outcome.outcome, outcome.message)
    .run();
  console.log(JSON.stringify({ crawl: outcome }));
  return outcome;
}

/** サイトに拒否された（401/403/451）。回避はせず、間を長く空けて確認し直す */
const BLOCKED_STATUSES = new Set([401, 403, 451]);
/** 無くなった（404/410）。記事の調べでは 1 週間以内に戻るのは 1% 程度 */
const GONE_STATUSES = new Set([404, 410]);

function describeError(e: unknown): string {
  if (e instanceof HttpStatusError) {
    if (BLOCKED_STATUSES.has(e.status)) return `HTTP ${e.status}（サイトに拒否された。回避せず 30 日後に確認し直す）`;
    if (GONE_STATUSES.has(e.status)) return `HTTP ${e.status}（ページが無い。URL の確認が要る）`;
  }
  // 接続の失敗は「error」「Network connection lost.」のように短い文だけのことがあるので、例外の種類も残す（京都リサーチパークの「error」）
  const msg = String((e as Error)?.message ?? e);
  const name = (e as Error)?.name;
  const label = name && name !== "Error" && !(e instanceof HttpStatusError) && !msg.startsWith(name) ? `${name}: ${msg}` : msg;
  return label.slice(0, 500);
}

/**
 * 次の巡回までの時間。
 * - 成功: 続けて変化が無ければ間隔を広げる（3 回で 2 倍、6 回で 3 倍。重点ソース priority 1 は 2 倍まで）
 * - 拒否（401/403/451）: 30 日。404/410: 7 日以上
 * - 429/503: Retry-After があればそれ以上空ける
 * - その他の失敗: 失敗が続くほど広げる（最大 7 日）
 */
export function nextIntervalHours(
  source: Pick<SourceRow, "frequency_hours" | "priority">,
  r: { failed: boolean; failures: number; streak: number; httpStatus?: number; retryAfterSec?: number },
): number {
  const base = source.frequency_hours;
  if (!r.failed) {
    const maxMult = source.priority <= 1 ? 2 : 3;
    const mult = Math.min(maxMult, r.streak >= 6 ? 3 : r.streak >= 3 ? 2 : 1);
    return Math.min(base * mult, Math.max(base, 168));
  }
  if (r.httpStatus !== undefined && BLOCKED_STATUSES.has(r.httpStatus)) return 720;
  const backoff = Math.min(168, base * 2 ** Math.min(r.failures - 1, 3));
  if (r.httpStatus !== undefined && GONE_STATUSES.has(r.httpStatus)) return Math.max(168, backoff);
  if (r.retryAfterSec !== undefined) return Math.min(168, Math.max(backoff, Math.ceil(r.retryAfterSec / 3600)));
  return backoff;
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

/** 抽出・分類の規則の版。上げるとページ不変のソースも次の巡回で保存し直す（2: 会場ジャンルでの分類、PR 60。3: イベント URL のスキーム検証。4: 閉じタグの無い <colgroup> を除いて表を読む、月別ページはその月にかかる催事だけ残す。5: 会場のカレンダーの館名を会場の中の場所として読む、名前のある場所は座標で会場に寄せない。6: ページ送りは本文の a を head の link より先に見て、月の指定を落とすものはたどらない（page_cache の next_url を作り直す）） */
export const PARSE_VERSION = 8;

/** sitemap のソース（集約サイトの個別ページを少しずつ読む）は専用の Cron（SITEMAP_CRON）で回し、通常の巡回の枠を使わない */
export const SITEMAP_CRON = "47 * * * *";

/** connpass の問い合わせ: 今月の残りの日（ymd、今日から）と、来月から n-1 か月分（ym） */
export function connpassQueries(refDate: string, n: number): { key: "ymd" | "ym"; value: string }[] {
  const [y, m, d] = refDate.split("-").map(Number);
  const days: string[] = [];
  for (let dd = d; ; dd++) {
    const dt = new Date(Date.UTC(y, m - 1, dd));
    if (dt.getUTCMonth() !== m - 1) break;
    days.push(`${y}${String(m).padStart(2, "0")}${String(dd).padStart(2, "0")}`);
  }
  const out: { key: "ymd" | "ym"; value: string }[] = [{ key: "ymd", value: days.join(",") }];
  for (let i = 1; i < n; i++) {
    const dt = new Date(Date.UTC(y, m - 1 + i, 1));
    out.push({ key: "ym", value: `${dt.getUTCFullYear()}${String(dt.getUTCMonth() + 1).padStart(2, "0")}` });
  }
  return out;
}

/** retainDaysAfterEnd を持つソース（connpass）の、終了から日数が過ぎた観測を消す。ほかの情報源が無いイベントは本体も消す */
export async function purgeExpired(db: D1Database, today: string): Promise<number> {
  const sources = (await db.prepare("SELECT id, config FROM sources WHERE config LIKE '%retainDaysAfterEnd%'").all<{ id: string; config: string }>()).results;
  let removed = 0;
  for (const s of sources) {
    const days = Number(JSON.parse(s.config || "{}").retainDaysAfterEnd);
    if (!Number.isFinite(days) || days <= 0) continue;
    const cutoff = new Date(Date.parse(today + "T00:00:00Z") - days * 86400_000).toISOString().slice(0, 10);
    const ids = (await db.prepare("SELECT o.event_id AS id FROM observations o JOIN events e ON e.id = o.event_id WHERE o.source_id = ?1 AND e.end_date < ?2").bind(s.id, cutoff).all<{ id: string }>()).results.map((r) => r.id);
    for (const id of ids) {
      await db.prepare("DELETE FROM observations WHERE source_id = ?1 AND event_id = ?2").bind(s.id, id).run();
      // 利用条件で保存の期間が決まっている情報源なので、その取得元の観測の履歴も消す
      await db.prepare("DELETE FROM observation_versions WHERE source_id = ?1 AND event_id = ?2").bind(s.id, id).run();
      const others = await db.prepare("SELECT 1 FROM observations WHERE event_id = ?1 LIMIT 1").bind(id).first();
      if (!others) {
        await db.prepare("DELETE FROM event_changes WHERE event_id = ?1").bind(id).run();
        await db.prepare("DELETE FROM event_versions WHERE event_id = ?1").bind(id).run();
        await db.prepare("DELETE FROM events WHERE id = ?1").bind(id).run();
        removed++;
      }
    }
  }
  return removed;
}

/**
 * 1 回の Cron で使うサブリクエストの枠。以前は Workers 無料プランの上限（50）に合わせて 45 にしていたが、
 * 有料プランの上限は 1 回 10,000（D1 の問い合わせも 10,000）なので、設定（CRAWL_BUDGET）で決める
 */
export const DEFAULT_CRAWL_BUDGET = 200;
export function crawlBudget(env: Pick<Env, "CRAWL_BUDGET">): number {
  const n = Number(env.CRAWL_BUDGET);
  return Number.isFinite(n) && n >= 10 ? Math.floor(n) : DEFAULT_CRAWL_BUDGET;
}

/**
 * 1 回の巡回で使うサブリクエストの見込み（多めに見積もる）。robots.txt はホストごとに 1 回と数える。
 * 実際は 304 やページ送りの終わりで少なく済むことが多い
 */
export function plannedRequests(source: Pick<SourceRow, "kind" | "url" | "config">, today: string): number {
  let cfg: SourceConfig = {};
  try {
    cfg = JSON.parse(source.config || "{}");
  } catch {
    /* 壊れた設定は 1 ページとみなす */
  }
  if (source.kind === "sitemap") return (cfg.sitemap?.maxPagesPerRun ?? 15) + 2;
  if (source.kind === "connpass") return (cfg.maxPages ?? 20) + 1;
  if (source.kind === "doorkeeper") return Math.max(1, cfg.prefectures?.length ?? 1) * (cfg.maxPages ?? 10) + 1;
  if (source.kind === "studio") return 6;
  if (source.kind === "gcal") return (cfg.maxPages ?? 3) + 1;
  if (source.kind === "axes") return 5;
  if (source.kind === "atc") return (cfg.maxPages ?? 5) + 1;
  const pages = source.kind === "html" ? [...new Set(monthPages(cfg, source.url, today))] : [source.url];
  const origins = new Set<string>();
  for (const u of pages) {
    try {
      origins.add(new URL(u).origin);
    } catch {
      /* 無視 */
    }
  }
  if (cfg.listRequest) {
    try {
      origins.add(new URL(cfg.listRequest.url).origin);
    } catch {
      /* 無視 */
    }
  }
  if (source.url === "https://www.sice.jp/info/info_event") return 42;
  return pages.length * (cfg.maxPagesPerMonth ?? 1) + origins.size;
}

/**
 * 増え続ける記録のうち、古いものを消す（crawl_runs は 90 日、日ごとの回数の上限の記録は 7 日）。
 * 変更履歴（updated_since・ウォッチの差分に使う）と要望は消さない
 */
export async function purgeOldRecords(db: D1Database, now = Date.now()): Promise<void> {
  const runsBefore = new Date(now - 90 * 86400_000).toISOString();
  const counterBefore = new Date(now - 7 * 86400_000).toISOString().slice(0, 10);
  await db.batch([
    db.prepare("DELETE FROM crawl_runs WHERE started_at < ?1").bind(runsBefore),
    db.prepare("DELETE FROM daily_counters WHERE day < ?1").bind(counterBefore),
  ]);
}

export async function runScheduledCrawl(
  env: Env,
  opts: { fetchFn?: FetchFn; sleep?: (ms: number) => Promise<void>; renderer?: Renderer; only?: "sitemap" | "regular" } = {},
): Promise<CrawlOutcome[]> {
  const limit = Number(env.SOURCES_PER_RUN ?? "8");
  const kindFilter = opts.only === "sitemap" ? "AND kind = 'sitemap'" : opts.only === "regular" ? "AND kind != 'sitemap'" : "";
  // 中継（NAS）のソースは Cron では取りに行かないので、件数の枠を使わせない。
  // 以前は LIMIT の中に入っていて、NAS が取れない間ずっと枠を占め、通常の巡回が 1 時間に数件しか進まなかった
  const due = (
    await env.DB.prepare(
      `SELECT * FROM sources WHERE status = 'active' AND tos_status != 'ng' AND (next_fetch_at IS NULL OR next_fetch_at <= ?1)
       AND COALESCE(config, '') NOT LIKE '%"fetchVia"%' ${kindFilter}
       ORDER BY priority ASC, COALESCE(next_fetch_at, '') ASC LIMIT ?2`,
    )
      .bind(nowIso(), limit)
      .all<SourceRow>()
  ).results;
  // 30 日使われなかったページの記録（過ぎた月のページなど）を消す
  // sitemap のソースの記録は lastmod で管理し、sitemap から消えたときに消す（古いだけで消すと読み直しになる）
  await env.DB.prepare("DELETE FROM page_cache WHERE fetched_at < ?1 AND source_id NOT IN (SELECT id FROM sources WHERE kind = 'sitemap')").bind(new Date(Date.now() - 30 * 86400_000).toISOString()).run();
  // 申請条件などで保持期限のあるソース（connpass: 終了後 30 日）の古い観測を消す
  if (opts.only !== "sitemap") {
    await purgeExpired(env.DB, jstDate());
    await purgeOldRecords(env.DB);
  }
  // 1 回の実行全体で枠を共有する
  const total = crawlBudget(env);
  const budget = { remaining: total };
  const today = jstDate();
  const out: CrawlOutcome[] = [];
  // 描画（Browser Rendering）は無料枠が 1 日 10 分なので、1 回の実行で 1 ソースまで。残りは次の回に回る
  let rendered = 0;
  for (const s of due) {
    if (budget.remaining <= 2) break;
    if (isRelaySource(s)) continue;
    // 読み切れる見込みの無いソースは途中まで読まず、次の回に回す（小さいソースは先に進める）。
    // 見込みが枠全体より大きいソースは、枠を丸ごと使える回に読み、読めた分を保存する
    const need = Math.min(plannedRequests(s, today), total);
    if (budget.remaining < need) continue;
    const fullBudget = budget.remaining === total;
    if (isRenderSource(s)) {
      if (rendered >= 1) continue;
      rendered++;
    }
    out.push(await crawlSource(env, s, { ...opts, budget, allowPartial: fullBudget }));
  }
  return out;
}


/** 直近の保存バッチだけを、正規化名・会期・会場で照合する。 */
async function knownOverlap(db: D1Database, source: SourceRow, events: RawEvent[]): Promise<number> {
  if (!events.length || !source.last_count) return 0;
  const rows = (await db.prepare(`SELECT e.normalized_name, e.start_date, e.end_date, e.venue_id, e.venue_name
    FROM observations o JOIN events e ON e.id = o.event_id
    WHERE o.source_id = ?1 AND o.fetched_at = (SELECT MAX(fetched_at) FROM observations WHERE source_id = ?1)`)
    .bind(source.id).all<Pick<import("../db").EventRow, "normalized_name" | "start_date" | "end_date" | "venue_id" | "venue_name">>()).results;
  const key = (e: typeof rows[number]) => JSON.stringify([e.normalized_name, e.start_date, e.end_date, e.venue_id || e.venue_name]);
  const known = new Set(rows.filter(e => e.venue_id || e.venue_name).map(key));
  const lookup = await loadLookup(db);
  const matches = new Set<string>();
  for (const raw of events) {
    const e = normalizeEvent(raw, source, lookup, jstDate());
    if (e && known.has(key(e))) matches.add(key(e));
  }
  return matches.size;
}

async function recordUrlChange(db: D1Database, sourceId: string, oldUrl: string, newUrl: string, reason: "redirect" | "discovered", applied: boolean, evidence: string, at: string) {
  await db
    .prepare("INSERT INTO source_url_changes (id, source_id, old_url, new_url, reason, applied, evidence, changed_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)")
    .bind(ulid(), sourceId, oldUrl, newUrl, reason, applied ? 1 : 0, evidence, at)
    .run();
}

/**
 * 一覧が 404・410 のとき、同じサイトのトップページのリンクから代わりの一覧を探す（候補は 3 件まで）。
 * 同じ読み取り設定で催しが取れ、前回と同じ催しが見つかる候補は自動で採る。催しは取れるが同じ催しが無いものは人の確認に回す
 */
async function discoverReplacement(env: Env, source: SourceRow, cfg: SourceConfig, fetcher: Fetcher, at: string): Promise<{ url: string; apply: boolean; evidence: string } | null> {
  // 候補を読むと月別ページなどの設定が合わないので、1 ページ目だけを同じ抽出で読む
  const probeCfg: SourceConfig = { ...cfg, months: undefined, extraPages: undefined, listRequest: undefined, maxPagesPerMonth: 1 };
  if (fetcher.budget.remaining < 6) return null;
  let top: FetchResult;
  try {
    top = await fetcher.get(new URL("/", source.url).toString());
  } catch {
    return null;
  }
  if (!top.body || top.disallowed) return null;
  let best: { url: string; apply: boolean; evidence: string } | null = null;
  for (const cand of listCandidates(top.body, top.finalUrl, source.url)) {
    if (fetcher.budget.remaining < 3) break;
    let r: ExtractResult;
    try {
      r = await extractSource({ ...source, url: cand, config: JSON.stringify(probeCfg) }, probeCfg, fetcher, env, true, true);
    } catch {
      continue;
    }
    if (r.disallowed || !r.events.length) continue;
    const overlap = await knownOverlap(env.DB, source, r.events);
    const j = judgeMove(source.url, cand, r.events.length, source.last_count, overlap);
    await recordUrlChange(env.DB, source.id, source.url, cand, "discovered", j.apply, j.evidence, at);
    if (j.apply) {
      console.warn(JSON.stringify({ alert: "source_url_updated", source: source.id, from: source.url, to: cand, evidence: j.evidence }));
      return { url: cand, apply: true, evidence: j.evidence };
    }
    best ??= { url: cand, apply: false, evidence: j.evidence };
  }
  return best;
}
