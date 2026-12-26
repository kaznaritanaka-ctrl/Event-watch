// 巡回の枠: 読み切れないソースを途中まで保存しない・枠切れを robots.txt の障害と取り違えない・古い記録の掃除
import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { createTestDb } from "../scripts/sqlite-d1";
import { crawlSource, crawlBudget, plannedRequests, purgeOldRecords, DEFAULT_CRAWL_BUDGET } from "../src/ingest/crawl";
import { truncateUtf8 } from "../src/ingest/relay";
import type { Env } from "../src/env";
import type { SourceRow } from "../src/db";

const fx = (n: string) => readFileSync(new URL(`./fixtures/${n}`, import.meta.url), "utf8");
const noSleep = async () => {};
const KOBE = "https://kobe-cc.jp/ja/visitors/upcoming-events/";

let env: Env;
const source = async (id: string) => (await env.DB.prepare("SELECT * FROM sources WHERE id = ?1").bind(id).first<SourceRow>())!;

function fakeFetch(pages: Record<string, string>, robots: Response | (() => Response) = () => new Response("User-agent: *\nAllow: /\n")) {
  return async (input: Request | string) => {
    const url = typeof input === "string" ? input : input.url;
    if (url.endsWith("/robots.txt")) return typeof robots === "function" ? robots() : robots;
    const body = pages[url];
    return body === undefined ? new Response("not found", { status: 404 }) : new Response(body, { headers: { "content-type": "text/html; charset=utf-8" } });
  };
}

beforeEach(() => {
  env = { DB: createTestDb(), PUBLIC_BASE_URL: "https://expograph.example", CONTACT_URL: "https://expograph.example/about" };
});

describe("巡回の枠", () => {
  it("既定は 200。CRAWL_BUDGET で変えられ、小さすぎる値や壊れた値は既定に戻す", () => {
    expect(crawlBudget({})).toBe(DEFAULT_CRAWL_BUDGET);
    expect(crawlBudget({ CRAWL_BUDGET: "500" })).toBe(500);
    expect(crawlBudget({ CRAWL_BUDGET: "3" })).toBe(DEFAULT_CRAWL_BUDGET);
    expect(crawlBudget({ CRAWL_BUDGET: "abc" })).toBe(DEFAULT_CRAWL_BUDGET);
  });

  it("見込みのサブリクエスト数は、月別ページ × ページ送りの上限 ＋ ホストごとの robots.txt", async () => {
    // 神戸: 今月＋3 か月、ページ送り無し、1 ホスト
    expect(plannedRequests(await source("s-kobe-cc-calendar"), "2026-12-26")).toBe(5);
    // グランキューブ大阪: 今月＋3 か月、1 か月 4 ページまで、1 ホスト
    expect(plannedRequests(await source("s-gco-calendar"), "2026-12-26")).toBe(17);
    expect(plannedRequests({ kind: "html", url: "https://example.com/", config: "{壊れた" }, "2026-12-26")).toBe(2);
  });

  it("枠が尽きて読み切れなかったソースは保存せず、次の回に読み直す", async () => {
    const before = await source("s-kobe-cc-calendar");
    const r = await crawlSource(env, before, { fetchFn: fakeFetch({ [KOBE]: fx("kobe-cc.html") }), budget: { remaining: 3 }, sleep: noSleep });
    expect(r.outcome).toBe("skipped");
    const after = await source("s-kobe-cc-calendar");
    expect(after.next_fetch_at).toBe(before.next_fetch_at);
    expect(after.content_hash).toBe(before.content_hash);
    expect(after.consecutive_failures).toBe(before.consecutive_failures);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM observations WHERE source_id = 's-kobe-cc-calendar'").first<number>("n")).toBe(0);
    expect(await env.DB.prepare("SELECT outcome FROM crawl_runs WHERE source_id = 's-kobe-cc-calendar'").first<string>("outcome")).toBe("skipped");
  });

  it("allowPartial なら読めた分を保存する（枠全体より大きいソース・手動実行・中継）", async () => {
    const r = await crawlSource(env, await source("s-kobe-cc-calendar"), { fetchFn: fakeFetch({ [KOBE]: fx("kobe-cc.html") }), budget: { remaining: 3 }, sleep: noSleep, allowPartial: true });
    expect(r.outcome).toBe("ok");
    expect(r.extracted).toBe(3);
  });

  it("robots.txt の転送の途中で枠が尽きても「全面禁止」としてキャッシュしない", async () => {
    const robots = () => new Response(null, { status: 301, headers: { location: "https://kobe-cc.jp/robots2.txt" } });
    const r = await crawlSource(env, await source("s-kobe-cc-calendar"), { fetchFn: fakeFetch({}, robots), budget: { remaining: 1 }, sleep: noSleep });
    expect(r.outcome).toBe("skipped");
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM robots_cache").first<number>("n")).toBe(0);
    expect((await source("s-kobe-cc-calendar")).robots_status).not.toBe("disallowed");
  });
});

describe("古い記録の掃除", () => {
  it("90 日より前の巡回記録と 7 日より前の回数の記録を消し、新しいものは残す", async () => {
    const now = Date.parse("2026-12-26T00:00:00Z");
    for (const [id, at] of [["old", "2026-09-01T00:00:00Z"], ["new", "2026-12-20T00:00:00Z"]]) {
      await env.DB.prepare("INSERT INTO crawl_runs (id, source_id, started_at, outcome) VALUES (?1, 's-kobe-cc-calendar', ?2, 'ok')").bind(id, at).run();
    }
    for (const day of ["2026-12-10", "2026-12-25"]) {
      await env.DB.prepare("INSERT INTO daily_counters (day, scope, sender_hash, n) VALUES (?1, 'feedback', 'x', 1)").bind(day).run();
    }
    await purgeOldRecords(env.DB, now);
    expect((await env.DB.prepare("SELECT id FROM crawl_runs").all<{ id: string }>()).results.map((r) => r.id)).toEqual(["new"]);
    expect((await env.DB.prepare("SELECT day FROM daily_counters").all<{ day: string }>()).results.map((r) => r.day)).toEqual(["2026-12-25"]);
  });
});

describe("中継ページの大きさ", () => {
  it("UTF-8 のバイト数で切り、切れ目の文字は落とす", () => {
    expect(truncateUtf8("abc", 10)).toBe("abc");
    expect(truncateUtf8("展示会", 7)).toBe("展示"); // 3 バイト × 2 ＝ 6、3 文字目は割れるので落とす
    expect(new TextEncoder().encode(truncateUtf8("あ".repeat(1_000_000), 1_900_000)).length).toBeLessThanOrEqual(1_900_000);
  });
});
