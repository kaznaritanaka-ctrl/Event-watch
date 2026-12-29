// 巡回の無駄を減らす仕組み: ページごとの条件付き取得、変化の頻度による間隔、拒否・消失・転送の扱い
import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { createTestDb } from "../scripts/sqlite-d1";
import { crawlSource, nextIntervalHours } from "../src/ingest/crawl";
import { trustedLastModified, parseRetryAfter } from "../src/ingest/fetcher";
import type { Env } from "../src/env";
import type { SourceRow } from "../src/db";

const fx = (n: string) => readFileSync(new URL(`./fixtures/${n}`, import.meta.url), "utf8");
const noSleep = async () => {};
const KOBE = "https://kobe-cc.jp/ja/visitors/upcoming-events/";

type Page = { body?: string; status?: number; headers?: Record<string, string> };

/** ETag を返し、If-None-Match が一致すれば 304 を返す偽のサーバー */
function fakeServer(pages: Record<string, Page>, log: { url: string; cond: boolean }[] = []) {
  return async (input: Request | string, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.url;
    const h = (init?.headers ?? {}) as Record<string, string>;
    if (url.endsWith("/robots.txt")) return new Response("User-agent: *\nDisallow: /private/\n", { status: 200 });
    log.push({ url, cond: !!h["If-None-Match"] });
    const p = pages[url];
    if (!p) return new Response("not found", { status: 404 });
    const status = p.status ?? 200;
    const etag = p.body !== undefined ? `"${p.body.length}-${[...p.body].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7)}"` : undefined;
    if (status === 200 && etag && h["If-None-Match"] === etag) return new Response(null, { status: 304, headers: { etag } });
    return new Response(status >= 300 && status < 400 ? null : p.body ?? "", { status, headers: { "content-type": "text/html; charset=utf-8", ...(etag ? { etag } : {}), ...(p.headers ?? {}) } });
  };
}

let env: Env;
const kobe = async () => (await env.DB.prepare("SELECT * FROM sources WHERE id = 's-kobe-cc-calendar'").first<SourceRow>())!;

beforeEach(() => {
  env = { DB: createTestDb(), PUBLIC_BASE_URL: "https://expograph.example", CONTACT_URL: "https://expograph.example/about" };
});

describe("ページごとの条件付き取得", () => {
  it("2 回目は全ページに If-None-Match を送り、304 なら前回の抽出結果を使う", async () => {
    const pages = { [KOBE]: { body: fx("kobe-cc.html") } };
    const r1 = await crawlSource(env, await kobe(), { fetchFn: fakeServer(pages), budget: { remaining: 45 }, sleep: noSleep });
    expect(r1.outcome).toBe("ok");
    expect(r1.extracted).toBe(3);

    const log: { url: string; cond: boolean }[] = [];
    const r2 = await crawlSource(env, await kobe(), { fetchFn: fakeServer(pages, log), budget: { remaining: 45 }, sleep: noSleep });
    expect(r2.outcome).toBe("not_modified");
    expect(log.find((l) => l.url === KOBE)?.cond).toBe(true);

    // 内容ハッシュを消しても（手動の再保存と同じ）、304 のページの抽出結果から 3 件を保存し直せる
    const s = { ...(await kobe()), content_hash: null };
    const r3 = await crawlSource(env, s, { fetchFn: fakeServer(pages), budget: { remaining: 45 }, sleep: noSleep });
    expect(r3.outcome).toBe("ok");
    expect(r3.extracted).toBe(3);
  });

  it("一部のページだけ変わったら、そのページを読んで保存する", async () => {
    const pages: Record<string, Page> = { [KOBE]: { body: fx("kobe-cc.html") } };
    await crawlSource(env, await kobe(), { fetchFn: fakeServer(pages), budget: { remaining: 45 }, sleep: noSleep });
    pages[KOBE] = { body: fx("kobe-cc.html").replace("第35回ポリマー材料フォーラム</a>", "【中止】第35回ポリマー材料フォーラム</a>") };
    const r = await crawlSource(env, await kobe(), { fetchFn: fakeServer(pages), budget: { remaining: 45 }, sleep: noSleep });
    expect(r.outcome).toBe("ok");
    expect(r.store).toMatchObject({ updated: 1 });
  });

  it("手動実行（force）では条件付き取得をしない", async () => {
    const pages = { [KOBE]: { body: fx("kobe-cc.html") } };
    await crawlSource(env, await kobe(), { fetchFn: fakeServer(pages), budget: { remaining: 45 }, sleep: noSleep });
    const log: { url: string; cond: boolean }[] = [];
    await crawlSource(env, await kobe(), { fetchFn: fakeServer(pages, log), budget: { remaining: 45 }, sleep: noSleep, force: true });
    expect(log.some((l) => l.cond)).toBe(false);
  });

  it("取得時刻とほぼ同じ Last-Modified は使わない", () => {
    const date = "Wed, 16 Dec 2026 10:00:00 GMT";
    expect(trustedLastModified("Wed, 16 Dec 2026 09:59:58 GMT", date)).toBeNull();
    expect(trustedLastModified("Tue, 01 Dec 2026 00:00:00 GMT", date)).toBe("Tue, 01 Dec 2026 00:00:00 GMT");
    expect(trustedLastModified("garbage", date)).toBeNull();
    expect(parseRetryAfter("120")).toBe(120);
  });
});

describe("変化の頻度で間隔を変える", () => {
  const s = { frequency_hours: 24, priority: 2 };
  it("続けて変化が無いと 2 倍、3 倍に広げる。重点ソースは 2 倍まで", () => {
    expect(nextIntervalHours(s, { failed: false, failures: 0, streak: 0 })).toBe(24);
    expect(nextIntervalHours(s, { failed: false, failures: 0, streak: 3 })).toBe(48);
    expect(nextIntervalHours(s, { failed: false, failures: 0, streak: 10 })).toBe(72);
    expect(nextIntervalHours({ frequency_hours: 24, priority: 1 }, { failed: false, failures: 0, streak: 10 })).toBe(48);
  });

  it("巡回のたびに unchanged_streak を数え、変化があれば 0 に戻す", async () => {
    const pages: Record<string, Page> = { [KOBE]: { body: fx("kobe-cc.html") } };
    await crawlSource(env, await kobe(), { fetchFn: fakeServer(pages), budget: { remaining: 45 }, sleep: noSleep });
    expect((await kobe()).unchanged_streak).toBe(0);
    await crawlSource(env, await kobe(), { fetchFn: fakeServer(pages), budget: { remaining: 45 }, sleep: noSleep });
    await crawlSource(env, await kobe(), { fetchFn: fakeServer(pages), budget: { remaining: 45 }, sleep: noSleep });
    expect((await kobe()).unchanged_streak).toBe(2);
    pages[KOBE] = { body: fx("kobe-cc.html").replace("第35回ポリマー材料フォーラム</a>", "第36回ポリマー材料フォーラム</a>") };
    await crawlSource(env, await kobe(), { fetchFn: fakeServer(pages), budget: { remaining: 45 }, sleep: noSleep });
    expect((await kobe()).unchanged_streak).toBe(0);
  });
});

describe("拒否・消失・転送", () => {
  it("403 は回避せず 30 日空ける", async () => {
    const r = await crawlSource(env, await kobe(), { fetchFn: fakeServer({ [KOBE]: { status: 403, body: "forbidden" } }), budget: { remaining: 45 }, sleep: noSleep });
    expect(r.outcome).toBe("error");
    expect(r.httpStatus).toBe(403);
    const s = await kobe();
    expect(s.last_error).toContain("拒否");
    const days = (Date.parse(s.next_fetch_at!) - Date.now()) / 86400_000;
    expect(days).toBeGreaterThan(29);
  });

  it("404 は 7 日以上空ける", async () => {
    await crawlSource(env, await kobe(), { fetchFn: fakeServer({}), budget: { remaining: 45 }, sleep: noSleep });
    const days = (Date.parse((await kobe()).next_fetch_at!) - Date.now()) / 86400_000;
    expect(days).toBeGreaterThan(6.9);
    expect(nextIntervalHours({ frequency_hours: 24, priority: 2 }, { failed: true, failures: 1, streak: 0, retryAfterSec: 7200 })).toBe(24);
  });

  it("301 は転送先を読み、moved_to に記録する（同じサイトで催しが取れれば巡回先を url_override に採り、設定の URL は残す）", async () => {
    const NEW = "https://kobe-cc.jp/ja/events/";
    const pages = { [KOBE]: { status: 301, headers: { location: NEW } }, [NEW]: { body: fx("kobe-cc.html") } };
    const r = await crawlSource(env, await kobe(), { fetchFn: fakeServer(pages), budget: { remaining: 45 }, sleep: noSleep });
    expect(r.outcome).toBe("ok");
    expect(r.extracted).toBe(3);
    const s = await kobe();
    expect(s.moved_to).toBe(NEW);
    expect(s.url).toBe(KOBE);
    expect(s.url_override).toBe(NEW);
  });

  it("転送先が robots.txt で禁止なら読まない", async () => {
    const log: { url: string; cond: boolean }[] = [];
    const pages = { [KOBE]: { status: 302, headers: { location: "https://kobe-cc.jp/private/x" } } };
    const r = await crawlSource(env, await kobe(), { fetchFn: fakeServer(pages, log), budget: { remaining: 45 }, sleep: noSleep });
    expect(r.outcome).toBe("robots_disallowed");
    expect(log.map((l) => l.url)).not.toContain("https://kobe-cc.jp/private/x");
  });
});
