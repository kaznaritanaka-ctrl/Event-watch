// 行儀のよい取得: 身元を名乗り、robots.txt を守り、同じホストへは間隔を空け、変化が無ければ本文を取らない。
import { parseRobots, isAllowed } from "./robots";
import { nowIso } from "../lib/time";
import type { Renderer } from "./render";

export type FetchFn = (input: Request | string, init?: RequestInit) => Promise<Response>;

export interface FetcherOptions {
  db: D1Database;
  contactUrl: string;
  fetchFn?: FetchFn;
  /** 同じホストへの最小間隔（ミリ秒） */
  minIntervalMs?: number;
  /** この回で使えるサブリクエストの残り */
  budget: { remaining: number };
  sleep?: (ms: number) => Promise<void>;
  /** JavaScript で描くページ用（config.render のソースだけが使う） */
  renderer?: Renderer;
}

export interface FetchResult {
  status: number;
  body: string | null;
  etag: string | null;
  lastModified: string | null;
  notModified: boolean;
  disallowed: boolean;
  url: string;
}

const MAX_BYTES = 3 * 1024 * 1024;
export const BOT_NAME = "ExpoGraphBot";

export class Fetcher {
  private lastHit = new Map<string, number>();
  private robotsMem = new Map<string, ReturnType<typeof parseRobots> | null>();
  private fetchFn: FetchFn;
  private sleep: (ms: number) => Promise<void>;
  readonly userAgent: string;

  constructor(private opts: FetcherOptions) {
    this.fetchFn = opts.fetchFn ?? ((i, init) => fetch(i as any, init));
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.userAgent = `Mozilla/5.0 (compatible; ${BOT_NAME}/0.1; +${opts.contactUrl})`;
  }

  get budget() {
    return this.opts.budget;
  }

  private async politeWait(host: string, crawlDelaySec?: number) {
    const min = Math.max(this.opts.minIntervalMs ?? 3000, (crawlDelaySec ?? 0) * 1000);
    const last = this.lastHit.get(host);
    if (last !== undefined) {
      const wait = last + min - Date.now();
      if (wait > 0) await this.sleep(Math.min(wait, 30_000));
    }
    this.lastHit.set(host, Date.now());
  }

  private async robotsFor(origin: string) {
    if (this.robotsMem.has(origin)) return this.robotsMem.get(origin)!;
    const cached = await this.opts.db
      .prepare("SELECT body, status, fetched_at FROM robots_cache WHERE origin = ?1")
      .bind(origin)
      .first<{ body: string | null; status: number; fetched_at: string }>();
    let body: string | null = null;
    let status = 0;
    // 取得に失敗した記録は 1 時間、成功した記録は 24 時間使う（一時的な障害で 1 日止めないため）
    const ttl = cached && (cached.status === 0 || cached.status >= 500) ? 3600 * 1000 : 24 * 3600 * 1000;
    if (cached && Date.parse(cached.fetched_at) > Date.now() - ttl) {
      body = cached.body;
      status = cached.status;
    } else {
      if (this.opts.budget.remaining <= 0) throw new Error("budget exhausted");
      this.opts.budget.remaining--;
      try {
        await this.politeWait(new URL(origin).host);
        const res = await this.fetchFn(origin + "/robots.txt", { headers: { "User-Agent": this.userAgent }, redirect: "follow" });
        status = res.status;
        body = res.ok ? (await res.text()).slice(0, 500_000) : null;
      } catch {
        status = 0;
      }
      await this.opts.db
        .prepare("INSERT INTO robots_cache (origin, body, status, fetched_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(origin) DO UPDATE SET body = excluded.body, status = excluded.status, fetched_at = excluded.fetched_at")
        .bind(origin, body, status, nowIso())
        .run();
    }
    // 4xx は「制限なし」、5xx と接続失敗は「全面禁止」とみなす（RFC 9309）
    let rules: ReturnType<typeof parseRobots> | null;
    if (status >= 500 || status === 0) rules = { allow: [], disallow: ["/"] };
    else if (status >= 400 || body === null) rules = { allow: [], disallow: [] };
    else rules = parseRobots(body, BOT_NAME);
    this.robotsMem.set(origin, rules);
    return rules;
  }

  async get(url: string, cond?: { etag?: string | null; lastModified?: string | null }, accept = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8", extraHeaders: Record<string, string> = {}, opts: { render?: boolean; waitFor?: string; officialApi?: boolean } = {}): Promise<FetchResult> {
    const u = new URL(url);
    // officialApi: 利用規約でプログラムからの利用が認められた公式 API（トークン付き）。API 用ドメインの robots.txt は
    // 検索エンジン向けに全体を拒否していることがあるので適用しない（2026-12-15 利用者の判断。会場・主催者のページには使わない）
    const rules = opts.officialApi ? null : await this.robotsFor(u.origin);
    const base: FetchResult = { status: 0, body: null, etag: null, lastModified: null, notModified: false, disallowed: false, url };
    if (rules && !isAllowed(rules, u.pathname + u.search)) return { ...base, disallowed: true };
    if (this.opts.budget.remaining <= 0) throw new Error("budget exhausted");
    this.opts.budget.remaining--;
    await this.politeWait(u.host, rules?.crawlDelay);
    if (opts.render) {
      if (!this.opts.renderer) throw new Error("描画が必要なソースだが Browser Rendering が使えない（BROWSER バインディング未設定）");
      const r = await this.opts.renderer.render(url, this.userAgent, opts.waitFor);
      return { ...base, status: r.status, body: r.status >= 400 ? null : r.html };
    }
    const headers: Record<string, string> = { ...extraHeaders, "User-Agent": this.userAgent, Accept: accept, "Accept-Language": "ja,en;q=0.5" };
    if (cond?.etag) headers["If-None-Match"] = cond.etag;
    if (cond?.lastModified) headers["If-Modified-Since"] = cond.lastModified;
    const res = await this.fetchFn(url, { headers, redirect: "follow" });
    const out: FetchResult = { ...base, status: res.status, etag: res.headers.get("etag"), lastModified: res.headers.get("last-modified") };
    if (res.status === 304) return { ...out, notModified: true };
    if (!res.ok) return out;
    const buf = await res.arrayBuffer();
    if (buf.byteLength > MAX_BYTES) throw new Error(`response too large: ${buf.byteLength} bytes`);
    return { ...out, body: decodeBody(new Uint8Array(buf), res.headers.get("content-type")) };
  }
}

/** Content-Type か meta の charset で文字コードを決めて復号する */
export function decodeBody(bytes: Uint8Array, contentType: string | null): string {
  let charset = contentType?.match(/charset=["']?([\w-]+)/i)?.[1];
  if (!charset) {
    const head = new TextDecoder("latin1").decode(bytes.slice(0, 4096));
    charset = head.match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1] ?? head.match(/<\?xml[^>]+encoding=["']([\w-]+)/i)?.[1];
  }
  const cs = (charset ?? "utf-8").toLowerCase();
  try {
    return new TextDecoder(cs === "sjis" || cs === "x-sjis" ? "shift_jis" : cs).decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}
