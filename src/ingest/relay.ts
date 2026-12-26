// 中継取得: 海外から接続できない会場サイト（インテックス大阪など）を、利用者の NAS など国内の端末が取得して送る。
//   GET  /relay/plan    … 取得してほしい URL の一覧（config.fetchVia = "relay" のソース）
//   POST /relay/ingest  … 取得したページを送る。受け取ったら通常の巡回と同じ抽出・保存を行う
// どちらも Authorization: Bearer <RELAY_TOKEN> が必要。RELAY_TOKEN が未設定なら 404。
import type { Env } from "../env";
import type { SourceRow } from "../db";
import { crawlSource, monthPages, isRelaySource, type SourceConfig, type CrawlOutcome } from "./crawl";
import { jstDate, nowIso } from "../lib/time";

export interface RelayPlanItem {
  source_id: string;
  name: string;
  urls: string[];
  /** robots.txt も取得して一緒に送る（禁止されている URL は送られても読まない） */
  robots: string[];
}

/** 取得の時期が来たソース（next_fetch_at が空か過去）だけを返す。all なら全部。
 *  NAS は 1 時間ごとに聞きに来るので、設定を変えて next_fetch_at が空になれば次の 1 時間以内に読み直される */
export async function relayPlan(env: Env, opts: { all?: boolean } = {}): Promise<RelayPlanItem[]> {
  const sql = opts.all
    ? "SELECT * FROM sources WHERE status = 'active'"
    : "SELECT * FROM sources WHERE status = 'active' AND (next_fetch_at IS NULL OR next_fetch_at <= ?1)";
  const stmt = env.DB.prepare(sql);
  const rows = (await (opts.all ? stmt : stmt.bind(nowIso())).all<SourceRow>()).results.filter(isRelaySource);
  const today = jstDate();
  return rows.map((s) => {
    const cfg: SourceConfig = JSON.parse(s.config || "{}");
    const urls = monthPages(cfg, s.url, today);
    return { source_id: s.id, name: s.name, urls, robots: [...new Set(urls.map((u) => new URL(u).origin + "/robots.txt"))] };
  });
}

/** D1 の 1 行の上限（2 MB）に収まるよう、本文は UTF-8 のバイト数で切る（日本語は 1 文字 3 バイトなので、文字数で切ると上限を超える） */
export const MAX_PAGE_BYTES = 1_900_000;

export function truncateUtf8(text: string, maxBytes: number): string {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length <= maxBytes) return text;
  // 切れ目で文字が割れたら、その文字は落とす
  return new TextDecoder("utf-8").decode(bytes.slice(0, maxBytes)).replace(/\uFFFD$/, "");
}
const MAX_PAGES = 20;

export interface RelayPage {
  url: string;
  status: number;
  body: string;
}

export class RelayError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function relayIngest(env: Env, payload: unknown): Promise<CrawlOutcome> {
  const p = payload as { source_id?: unknown; pages?: unknown };
  if (typeof p?.source_id !== "string" || !Array.isArray(p.pages)) throw new RelayError(400, "source_id と pages が必要です");
  if (p.pages.length > MAX_PAGES) throw new RelayError(400, `pages は ${MAX_PAGES} 件までです`);
  const source = await env.DB.prepare("SELECT * FROM sources WHERE id = ?1").bind(p.source_id).first<SourceRow>();
  if (!source || source.status !== "active" || !isRelaySource(source)) throw new RelayError(404, "中継取得のソースではありません");

  const pages = new Map<string, RelayPage>();
  const allowedOrigins = new Set(monthPages(JSON.parse(source.config || "{}"), source.url, jstDate()).map((u) => new URL(u).origin));
  for (const raw of p.pages as RelayPage[]) {
    if (typeof raw?.url !== "string" || typeof raw.body !== "string" || typeof raw.status !== "number") throw new RelayError(400, "pages の各要素は url・status・body が必要です");
    if (raw.url.length > 2000) throw new RelayError(400, "URL は 2000 文字までです");
    let origin: string;
    try {
      origin = new URL(raw.url).origin;
    } catch {
      throw new RelayError(400, `URL が不正です: ${raw.url}`);
    }
    // ソースのサイト以外のページは受け取らない（中継を別の目的に使わせない）
    if (!allowedOrigins.has(origin)) throw new RelayError(400, `ソースのサイト以外の URL です: ${raw.url}`);
    const page = { url: raw.url, status: raw.status, body: truncateUtf8(raw.body, MAX_PAGE_BYTES) };
    pages.set(page.url, page);
    await env.DB.prepare(
      "INSERT INTO relay_pages (source_id, url, status, body, received_at) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT(source_id, url) DO UPDATE SET status = excluded.status, body = excluded.body, received_at = excluded.received_at",
    )
      .bind(source.id, page.url, page.status, page.body, nowIso())
      .run();
  }

  // ソースごとに直近 14 日間・最大 500 件だけを残す
  const cutoff = new Date(Date.parse(nowIso()) - 14 * 24 * 60 * 60 * 1000).toISOString();
  await env.DB.prepare("DELETE FROM relay_pages WHERE source_id = ?1 AND received_at < ?2")
    .bind(source.id, cutoff)
    .run();
  await env.DB.prepare(
    "DELETE FROM relay_pages WHERE source_id = ?1 AND url IN (SELECT url FROM relay_pages WHERE source_id = ?1 ORDER BY received_at DESC, url ASC LIMIT -1 OFFSET ?2)",
  )
    .bind(source.id, 500)
    .run();

  // 受け取ったページだけを返す取得関数で、通常の巡回と同じ処理を通す（robots.txt の判定・抽出・保存・次回予定）
  const fetchFn = async (input: Request | string) => {
    const url = typeof input === "string" ? input : input.url;
    const page = pages.get(url);
    if (!page) return new Response("not relayed", { status: 404 });
    return new Response(page.body, { status: page.status, headers: { "content-type": "text/html; charset=utf-8" } });
  };
  return crawlSource(env, { ...source, etag: null, last_modified: null }, { fetchFn, budget: { remaining: 1000 }, sleep: async () => {}, allowPartial: true });
}

const DATA_URL_RE = /["'`]((?:https?:)?\/?[\w\-./]*(?:\.json|\.xml|\.php|\.ics|\.csv|\/api\/|ajax|feed|calendar|calender|event)[^"'`\s]*)["'`]/gi;

function urlsInScript(text: string, label: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(DATA_URL_RE)) if (m[1].includes("/") || /\.(json|xml|php|ics|csv)/.test(m[1])) out.add(`${label} ${m[1].slice(0, 200)}`);
  return [...out].slice(0, 60);
}

/** スクリプトの中で word が出てくる前後を抜き出す（一覧の読み込みに渡す引数を調べるため）。最大 20 か所・前後 600 文字 */
export function scriptSnippets(text: string, word: string): string {
  const out: string[] = [];
  let from = 0;
  while (out.length < 20) {
    const i = text.indexOf(word, from);
    if (i < 0) break;
    const start = Math.max(0, i - 600);
    const end = Math.min(text.length, i + word.length + 600);
    out.push(`--- @${i}\n${text.slice(start, end)}`);
    from = end;
  }
  return out.join("\n");
}

/** 一覧を JavaScript で読み込むページのために、読み込むスクリプトとデータの取得先らしい URL を挙げる */
function scriptRefs(root: { querySelectorAll(sel: string): { getAttribute(n: string): string | undefined; text: string }[] }): string[] {
  const refs = new Set<string>();
  for (const s of root.querySelectorAll("script")) {
    const src = s.getAttribute("src");
    if (src) refs.add(`src ${src.slice(0, 200)}`);
    else for (const u of urlsInScript(s.text, "inline")) refs.add(u);
  }
  for (const l of root.querySelectorAll("link[rel=alternate]")) {
    const href = l.getAttribute("href");
    if (href) refs.add(`alternate ${href.slice(0, 200)}`);
  }
  return [...refs].slice(0, 60);
}

/** 受け取ったページの骨組み（タグ・class・短い文字列）。パーサーの設定を決めるための公開情報（会場の公開ページの構造だけ） */
/** opts.select: その CSS セレクタに合う要素だけを骨組みにする（大きなページで一覧の部分だけを見る）。opts.url: その URL のページだけ */
export async function relayOutline(env: Env, sourceId: string, opts: { select?: string; url?: string } = {}): Promise<{ url: string; status: number; received_at: string; outline: string; scripts: string[] }[]> {
  const { parse, HTMLElement } = await import("node-html-parser");
  const rows = (await env.DB.prepare("SELECT url, status, body, received_at FROM relay_pages WHERE source_id = ?1 ORDER BY url").bind(sourceId).all<{ url: string; status: number; body: string | null; received_at: string }>()).results;
  return rows
    .filter((r) => !r.url.endsWith("/robots.txt") && (!opts.url || r.url === opts.url))
    .map((r) => {
      const out: string[] = [];
      const walk = (el: InstanceType<typeof HTMLElement>, depth: number) => {
        if (out.length > 1500) return;
        const tag = el.tagName?.toLowerCase();
        if (!tag || ["script", "style", "noscript", "svg", "head"].includes(tag)) return;
        const cls = el.getAttribute("class") ? "." + el.getAttribute("class")!.trim().split(/\s+/).join(".") : "";
        const own = el.childNodes.filter((c) => !(c instanceof HTMLElement)).map((c) => c.text.trim()).join(" ").replace(/\s+/g, " ").slice(0, 60);
        const href = tag === "a" ? ` href=${(el.getAttribute("href") ?? "").slice(0, 100)}` : "";
        out.push(`${"  ".repeat(depth)}${tag}${cls}${href}${own ? ` "${own}"` : ""}`);
        for (const c of el.childNodes) if (c instanceof HTMLElement) walk(c, depth + 1);
      };
      const root = parse(r.body ?? "");
      const body = root.querySelector("body");
      let picked: InstanceType<typeof HTMLElement>[] = [];
      if (opts.select) {
        try {
          picked = root.querySelectorAll(opts.select);
        } catch {
          picked = [];
        }
      }
      if (opts.select) for (const el of picked) walk(el, 0);
      else if (body) walk(body, 0);
      else for (const c of root.childNodes) if (c instanceof HTMLElement) walk(c, 0);
      // スクリプトそのもの（.js）を中継したときは、中のデータの取得先らしい文字列を出す
      // JSON（一覧のデータ）は先頭をそのまま出す
      if (/\.json(\?|$)/.test(r.url)) return { url: r.url, status: r.status, received_at: r.received_at, outline: (r.body ?? "").slice(0, 20000), scripts: [] };
      if (/\.js(\?|$)/.test(r.url)) return { url: r.url, status: r.status, received_at: r.received_at, outline: opts.select ? scriptSnippets(r.body ?? "", opts.select) : "", scripts: urlsInScript(r.body ?? "", "js") };
      return { url: r.url, status: r.status, received_at: r.received_at, outline: out.join("\n"), scripts: scriptRefs(root) };
    });
}
