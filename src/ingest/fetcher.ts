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
  /** 転送をたどった後の URL（転送が無ければ url と同じ） */
  finalUrl: string;
  /** 301/308（恒久的な転送）を通った */
  permanentRedirect: boolean;
  /** 429/503 の Retry-After（秒） */
  retryAfterSec?: number;
}

/** 転送をたどる上限 */
const MAX_REDIRECTS = 3;
/** robots.txt の転送は 5 回までたどる（RFC 9309 は少なくとも 5 回を求める） */
export const ROBOTS_MAX_REDIRECTS = 5;

/** Last-Modified が応答時刻とほぼ同じなら、変更日時ではなく生成時刻なので使わない（条件付き取得が効かず、毎回取り直すだけになる） */
export function trustedLastModified(lastModified: string | null, date: string | null, now = Date.now()): string | null {
  if (!lastModified) return null;
  const lm = Date.parse(lastModified);
  if (Number.isNaN(lm)) return null;
  const ref = date && !Number.isNaN(Date.parse(date)) ? Date.parse(date) : now;
  return Math.abs(ref - lm) <= 5000 ? null : lastModified;
}

export function parseRetryAfter(v: string | null, now = Date.now()): number | undefined {
  if (!v) return undefined;
  if (/^\d+$/.test(v.trim())) return Number(v.trim());
  const t = Date.parse(v);
  return Number.isNaN(t) ? undefined : Math.max(0, Math.round((t - now) / 1000));
}

const MAX_BYTES = 3 * 1024 * 1024;
export const BOT_NAME = "ExpoGraphBot";

/** 上限を超える本文は読み続けない（robots.txt は切り詰める） */
async function readBody(res: Response, limit: number, truncate = false): Promise<Uint8Array> {
  const reader = res.body?.getReader();
  if (!reader) return new Uint8Array(0);
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const size = total + value.byteLength;
      if (size > limit && !truncate) {
        await reader.cancel().catch(() => {});
        throw new Error(`response too large: ${size} bytes`);
      }
      const chunk = size > limit ? value.slice(0, limit - total) : value;
      chunks.push(chunk);
      total += chunk.byteLength;
      if (truncate && total === limit) {
        await reader.cancel().catch(() => {});
        break;
      }
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/** この回のサブリクエストの枠を使い切った。ソースの失敗ではないので、次の回に読み直す */
export class BudgetExhaustedError extends Error {
  constructor() {
    super("budget exhausted");
  }
}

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
      if (this.opts.budget.remaining <= 0) throw new BudgetExhaustedError();
      this.opts.budget.remaining--;
      try {
        let current = origin + "/robots.txt";
        for (let hop = 0; ; hop++) {
          if (hop > 0) {
            if (this.opts.budget.remaining <= 0) throw new BudgetExhaustedError();
            this.opts.budget.remaining--;
          }
          await this.politeWait(new URL(current).host);
          const res = await this.fetchFn(current, { headers: { "User-Agent": this.userAgent }, redirect: "manual" });
          if (res.status >= 300 && res.status < 400 && res.status !== 304) {
            const loc = res.headers.get("location");
            await res.body?.cancel().catch(() => {});
            // 転送先が無い・多すぎるときは robots.txt が「無い」とみなして制限なしにする（RFC 9309 2.3.1.2）。
            // 状態は受けた 3xx のまま本文なしで残すので、下の判定で制限なし・キャッシュ 24 時間になる
            if (!loc || hop >= ROBOTS_MAX_REDIRECTS) {
              status = res.status;
              body = null;
              break;
            }
            current = new URL(loc, current).toString();
            continue;
          }
          status = res.status;
          body = res.ok ? new TextDecoder().decode(await readBody(res, 500_000, true)).slice(0, 500_000) : null;
          break;
        }
      } catch (e) {
        // 枠切れはサイトの障害ではない。「全面禁止」として 1 時間キャッシュしないよう、そのまま上に投げる
        if (e instanceof BudgetExhaustedError) throw e;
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

  async get(url: string, cond?: { etag?: string | null; lastModified?: string | null }, accept = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8", extraHeaders: Record<string, string> = {}, opts: { render?: boolean; waitFor?: string; officialApi?: boolean; minIntervalSec?: number; form?: string } = {}): Promise<FetchResult> {
    const base: FetchResult = { status: 0, body: null, etag: null, lastModified: null, notModified: false, disallowed: false, url, finalUrl: url, permanentRedirect: false };
    let current = url;
    let permanent = false;
    // 転送は自分でたどる: 転送先の robots.txt も守り、301/308 を記録して人が URL を直せるようにする
    for (let hop = 0; ; hop++) {
      const u = new URL(current);
      // officialApi: 利用規約でプログラムからの利用が認められた公式 API（トークン付き）。API 用ドメインの robots.txt は
      // 検索エンジン向けに全体を拒否していることがあるので適用しない（2026-12-15 利用者の判断。会場・主催者のページには使わない）
      const rules = opts.officialApi ? null : await this.robotsFor(u.origin);
      if (rules && !isAllowed(rules, u.pathname + u.search)) return { ...base, finalUrl: current, permanentRedirect: permanent, disallowed: true };
      if (this.opts.budget.remaining <= 0) throw new BudgetExhaustedError();
      this.opts.budget.remaining--;
      await this.politeWait(u.host, Math.max(rules?.crawlDelay ?? 0, opts.minIntervalSec ?? 0) || undefined);
      if (opts.render) {
        if (!this.opts.renderer) throw new Error("描画が必要なソースだが Browser Rendering が使えない（BROWSER バインディング未設定）");
        const r = await this.opts.renderer.render(current, this.userAgent, opts.waitFor);
        return { ...base, status: r.status, body: r.status >= 400 ? null : r.html };
      }
      const headers: Record<string, string> = { ...extraHeaders, "User-Agent": this.userAgent, Accept: accept, "Accept-Language": "ja,en;q=0.5" };
      // 条件付き取得は元の URL に対してだけ（転送先では前回の値が意味を持たない）
      if (hop === 0 && cond?.etag) headers["If-None-Match"] = cond.etag;
      if (hop === 0 && cond?.lastModified) headers["If-Modified-Since"] = cond.lastModified;
      // form: 一覧を JavaScript が POST で読み込むページの窓口（config.listRequest）。転送された先は GET で読む
      const post = opts.form !== undefined && hop === 0;
      if (post) headers["Content-Type"] = "application/x-www-form-urlencoded; charset=UTF-8";
      const res = await this.fetchFn(current, post ? { method: "POST", body: opts.form, headers, redirect: "manual" } : { headers, redirect: "manual" });
      const loc = res.headers.get("location");
      if (res.status >= 300 && res.status < 400 && res.status !== 304 && loc) {
        if (hop >= MAX_REDIRECTS) throw new Error(`転送が多すぎる: ${url}`);
        if (res.status === 301 || res.status === 308) permanent = true;
        current = new URL(loc, current).toString();
        continue;
      }
      const out: FetchResult = {
        ...base,
        finalUrl: current,
        permanentRedirect: permanent,
        status: res.status,
        etag: res.headers.get("etag"),
        lastModified: trustedLastModified(res.headers.get("last-modified"), res.headers.get("date")),
        retryAfterSec: res.status === 429 || res.status === 503 ? parseRetryAfter(res.headers.get("retry-after")) : undefined,
      };
      if (res.status === 304) return { ...out, notModified: true };
      if (!res.ok) return out;
      const bytes = await readBody(res, MAX_BYTES);
      return { ...out, body: decodeBody(bytes, res.headers.get("content-type")) };
    }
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
