// 巡回の失敗の切り分けと、収集先の自動更新（移転・404 のあとの代わりの一覧・構造の変化）
import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb } from "../scripts/sqlite-d1";
import { buildSeedSql } from "../scripts/gen-seed";
import { crawlSource, HttpStatusError } from "../src/ingest/crawl";
import { classifyFailure, judgeMove, listCandidates, looksLikeMaintenance, MaintenanceError, isTopPage, sameSite } from "../src/ingest/source-status";
import type { Env } from "../src/env";
import type { SourceRow } from "../src/db";

const noSleep = async () => {};
const table = (...rows: [string, string][]) =>
  `<html><head><title>催し一覧</title></head><body><table><tr><th>開催日</th><th>催事名</th></tr>${rows.map(([d, n]) => `<tr><td>${d}</td><td>${n}</td></tr>`).join("")}</table></body></html>`;

describe("失敗の切り分け", () => {
  it("HTTP の状態と例外を、一時的なものと恒久的な変化に分ける", () => {
    expect(classifyFailure(new HttpStatusError(503))).toBe("temporary");
    expect(classifyFailure(new HttpStatusError(429))).toBe("temporary");
    expect(classifyFailure(new HttpStatusError(502))).toBe("temporary");
    expect(classifyFailure(new HttpStatusError(404))).toBe("gone");
    expect(classifyFailure(new HttpStatusError(410))).toBe("gone");
    expect(classifyFailure(new HttpStatusError(403))).toBe("blocked");
    expect(classifyFailure(new HttpStatusError(400))).toBe("client_error");
    expect(classifyFailure(new MaintenanceError())).toBe("maintenance");
    expect(classifyFailure(new TypeError("fetch failed"))).toBe("network");
    expect(classifyFailure(new Error("Network connection lost."))).toBe("network");
    expect(classifyFailure(new Error("JSON の形が違う"))).toBe("other");
  });

  it("メンテナンスの案内は題名か短い本文で見分け、お知らせの中の語では拾わない", () => {
    expect(looksLikeMaintenance("<title>システムメンテナンスのお知らせ</title><body>ただいまメンテナンス中です</body>")).toBe(true);
    expect(looksLikeMaintenance("<title>会場</title><body>ただいまメンテナンス中です。12時に再開します。</body>")).toBe(true);
    const longPage = `<title>イベント一覧</title><body>${"展示会の案内 ".repeat(400)}<p>サーバーメンテナンスのため一時停止します（1月5日）</p></body>`;
    expect(looksLikeMaintenance(longPage)).toBe(false);
  });
});

describe("移転先を自動で採るかの判断", () => {
  it("同じサイトで、催しが取れて、前回と同じ催しがあるときだけ採る", () => {
    expect(judgeMove("https://hall.example/events/", "https://www.hall.example/event/list/", 8, 10, 5).apply).toBe(true);
    expect(judgeMove("https://hall.example/events/", "https://hall.example/new/", 8, 10, 1).apply).toBe(false);
    expect(judgeMove("https://hall.example/events/", "https://hall.example/new/", 3, 0, 0).apply).toBe(false);
    expect(judgeMove("http://hall.example/events/", "https://hall.example/events/", 2, 3, 0).apply).toBe(true);
    expect(judgeMove("https://hall.example/events/", "https://other.example/events/", 8, 10, 3).review).toBe("moved_other_site");
    expect(judgeMove("https://hall.example/events/", "https://hall.example/", 8, 10, 3).review).toBe("moved_to_top");
    expect(judgeMove("https://hall.example/events/", "https://hall.example/new/", 2, 10, 2).review).toBe("moved_few_events");
    expect(judgeMove("https://hall.example/events/", "https://hall.example/new/", 8, 10, 0).review).toBe("moved_few_events");
    expect(judgeMove("https://hall.example/events/", "https://hall.example/new/", 0, null, 0).review).toBe("moved_few_events");
  });

  it("トップページと同じサイトの判定", () => {
    expect(isTopPage("https://hall.example/")).toBe(true);
    expect(isTopPage("https://hall.example/index.html")).toBe(true);
    expect(isTopPage("https://hall.example/events/")).toBe(false);
    expect(sameSite("https://www.hall.example/a", "http://hall.example/b")).toBe(true);
    expect(sameSite("https://hall.example/a", "https://hall.example.evil.test/b")).toBe(false);
  });

  it("代わりの一覧の候補は、同じサイトの一覧らしいリンクだけ（元の URL の語を含むものが先）", () => {
    const html = `<a href="/about/">会社案内</a><a href="https://other.example/event/">他社のイベント</a><a href="/news/">イベント情報</a><a href="/schedule/events.html">催し</a><a href="/">トップ</a>`;
    expect(listCandidates(html, "https://hall.example/", "https://hall.example/events/")).toEqual(["https://hall.example/schedule/events.html", "https://hall.example/news/"]);
  });
});

describe("巡回での扱い", () => {
  let env: Env;
  const base = "https://hall.example/events/";
  let calls: string[];
  const fetchOf = (pages: Record<string, string | { status: number; location?: string; body?: string }>) => async (input: Request | string) => {
    const url = typeof input === "string" ? input : input.url;
    calls.push(url);
    if (url.endsWith("/robots.txt")) return new Response("User-agent: *\nAllow: /\n");
    const p = pages[url];
    if (p === undefined) return new Response("not found", { status: 404 });
    if (typeof p === "string") return new Response(p, { headers: { "content-type": "text/html; charset=utf-8" } });
    return new Response(p.body ?? null, { status: p.status, headers: p.location ? { location: p.location } : {} });
  };
  const source = async () => (await env.DB.prepare("SELECT * FROM sources WHERE id = 's-test-status'").first<SourceRow>())!;
  const crawl = async (pages: Parameters<typeof fetchOf>[0]) => crawlSource(env, await source(), { fetchFn: fetchOf(pages), budget: { remaining: 45 }, sleep: noSleep, force: true });

  beforeEach(async () => {
    env = { DB: createTestDb(), PUBLIC_BASE_URL: "https://expograph.example", CONTACT_URL: "https://expograph.example/about" } as Env;
    calls = [];
    await env.DB.prepare(
      "INSERT INTO sources (id, name, kind, url, venue_id, config, status, tos_status, frequency_hours, priority, consecutive_failures) VALUES ('s-test-status', 's-test-status', 'html', ?1, 'v-kobe-exhibition', ?2, 'active', 'ok', 24, 1, 0)",
    )
      .bind(base, JSON.stringify({ calendar: { mode: "table" } }))
      .run();
    // 最初は正常に 3 件取れている
    await crawl({ [base]: table(["2027年4月10日", "春の技術展"], ["2027年5月10日", "ロボット展"], ["2027年6月10日", "材料展"]) });
  });

  it("503 は一時的な失敗として記録し、7 日以上続いたら確認に回す", async () => {
    await crawl({ [base]: { status: 503 } });
    let s = await source();
    expect(s.failure_kind).toBe("temporary");
    expect(s.review_reason).toBeNull();
    expect(s.last_count).toBe(3);
    await env.DB.prepare("UPDATE sources SET failure_since = ?1 WHERE id = 's-test-status'").bind(new Date(Date.now() - 8 * 86400_000).toISOString()).run();
    await crawl({ [base]: { status: 503 } });
    s = await source();
    expect(s.review_reason).toBe("long_outage");
    // 取れたら外れる
    await crawl({ [base]: table(["2027年4月10日", "春の技術展"]) });
    s = await source();
    expect([s.failure_kind, s.review_reason]).toEqual([null, null]);
    expect(s.last_ok_at).toBeTruthy();
  });

  it("メンテナンス中の案内だけのページは 0 件として保存せず、一時的な失敗にする", async () => {
    await crawl({ [base]: "<html><head><title>メンテナンス中</title></head><body>ただいまメンテナンス中です</body></html>" });
    const s = await source();
    expect(s.failure_kind).toBe("maintenance");
    expect(s.last_count).toBe(3);
    const run = await env.DB.prepare("SELECT failure_kind FROM crawl_runs WHERE source_id = 's-test-status' ORDER BY started_at DESC, rowid DESC LIMIT 1").first<string>("failure_kind");
    expect(run).toBe("maintenance");
  });

  it("同じサイトの中の移転（301）で前回と同じ催しが取れたら、収集先を自動で書き換え、次からそちらを読む", async () => {
    const next = "https://hall.example/event/list/";
    await crawl({ [base]: { status: 301, location: next }, [next]: table(["2027年4月10日", "春の技術展"], ["2027年5月10日", "ロボット展"], ["2027年7月1日", "夏の展示会"]) });
    let s = await source();
    expect(s.url_override).toBe(next);
    expect(s.review_reason).toBeNull();
    const change = await env.DB.prepare("SELECT reason, applied FROM source_url_changes WHERE source_id = 's-test-status'").first<{ reason: string; applied: number }>();
    expect(change).toEqual({ reason: "redirect", applied: 1 });
    calls = [];
    await crawl({ [next]: table(["2027年4月10日", "春の技術展"]) });
    expect(calls).toContain(next);
    expect(calls).not.toContain(base);
    s = await source();
    expect(s.url).toBe(base);
  });

  it("別のサイトへの移転・トップページへの転送は採らず、確認に回す", async () => {
    await crawl({ [base]: { status: 301, location: "https://other.example/events/" }, "https://other.example/events/": table(["2027年4月10日", "春の技術展"], ["2027年9月9日", "別サイトの見本市"]) });
    let s = await source();
    expect(s.url_override).toBeNull();
    expect(s.review_reason).toBe("moved_other_site");
    expect(s.review_detail).toContain("https://other.example/events/");
    // 確認が済むまで転送先の催しは保存せず、件数の記録も前回のまま
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM events WHERE name = '別サイトの見本市'").first<number>("n")).toBe(0);
    expect(s.last_count).toBe(3);
    const run = await env.DB.prepare("SELECT outcome, message FROM crawl_runs WHERE source_id = 's-test-status' ORDER BY started_at DESC, rowid DESC LIMIT 1").first<{ outcome: string; message: string }>();
    expect(run?.outcome).toBe("skipped");
    expect(run?.message).toContain("確認待ち");
    await crawl({ [base]: { status: 308, location: "https://hall.example/" }, "https://hall.example/": "<html><body>ようこそ</body></html>" });
    s = await source();
    expect(s.review_reason).toBe("moved_to_top");
    expect(s.url_override).toBeNull();
  });

  it("同じサイトでも日付の違う転送先を保存しない", async () => {
    const before = await source();
    const next = "https://hall.example/other/";
    await crawl({ [base]: { status: 301, location: next }, [next]: table(["2027年9月9日", "春の技術展"], ["2027年9月10日", "ロボット展"]) });
    expect(await source()).toMatchObject({ review_reason: "moved_few_events", url_override: null, last_count: 3, content_hash: before.content_hash, last_ok_at: before.last_ok_at });
  });

  it("前回 3 件以上あったのに 0 件になったら、構造が変わった疑いとして確認に回し、催しが戻ったら外す", async () => {
    await crawl({ [base]: "<html><body><div class='new-layout'>春の技術展 4/10</div></body></html>" });
    let s = await source();
    expect(s.review_reason).toBe("zero_events");
    expect(s.failure_kind).toBeNull();
    await crawl({ [base]: "<html><body><div class='new-layout'>春の技術展 4/10。改装</div></body></html>" });
    expect((await source()).review_reason).toBe("zero_events");
    await crawl({ [base]: table(["2027年4月10日", "春の技術展"]) });
    expect((await source()).review_reason).toBeNull();
  });

  it("404 が 2 回続いたら同じサイトのトップから代わりの一覧を探し、前回と同じ催しがあれば自動で採る", async () => {
    const top = "https://hall.example/";
    const cand = "https://hall.example/schedule/events/";
    const pages = { [top]: `<html><body><a href="/schedule/events/">イベント情報</a><a href="/access/">アクセス</a></body></html>`, [cand]: table(["2027年5月10日", "ロボット展"], ["2027年4月10日", "春の技術展"]) };
    await crawl(pages);
    let s = await source();
    expect([s.failure_kind, s.review_reason, s.url_override]).toEqual(["gone", null, null]);
    await crawl(pages);
    s = await source();
    expect(s.url_override).toBe(cand);
    expect(s.review_reason).toBeNull();
    // 1 時間後に読み直す
    expect(Date.parse(s.next_fetch_at!) - Date.now()).toBeLessThan(2 * 3600_000);
    const change = await env.DB.prepare("SELECT reason, applied FROM source_url_changes WHERE source_id = 's-test-status'").first<{ reason: string; applied: number }>();
    expect(change).toEqual({ reason: "discovered", applied: 1 });
  });

  it("接続の失敗のあとの 1 回目の 404 では、まだ代わりの一覧を探さない（404 が 2 回続いたときだけ）", async () => {
    const top = "https://hall.example/";
    const cand = "https://hall.example/schedule/events/";
    const pages = { [top]: `<a href="/schedule/events/">イベント情報</a>`, [cand]: table(["2027年5月10日", "ロボット展"]) };
    await env.DB.prepare("UPDATE sources SET consecutive_failures = 1, failure_kind = 'network', failure_since = '2026-12-20T00:00:00Z' WHERE id = 's-test-status'").run();
    await crawl(pages);
    const s = await source();
    expect([s.failure_kind, s.url_override, s.review_reason]).toEqual(["gone", null, null]);
    const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM source_url_changes WHERE source_id = 's-test-status'").first<number>("n");
    expect(n).toBe(0);
  });

  it("代わりの候補に前回と同じ催しが無ければ、採らずに候補として確認に回す", async () => {
    const top = "https://hall.example/";
    const cand = "https://hall.example/news/events/";
    const pages = { [top]: `<a href="/news/events/">イベント</a>`, [cand]: table(["2027年9月1日", "まったく別の講演会"]) };
    await crawl(pages);
    await crawl(pages);
    const s = await source();
    expect(s.url_override).toBeNull();
    expect(s.review_reason).toBe("gone_candidate");
    expect(s.review_detail).toContain(cand);
  });

  it("人が data/sources.json の URL を書き換えたら、自動で採った URL と確認待ちの理由は種データで外れる", () => {
    const sql = buildSeedSql();
    expect(sql).toContain("url_override = CASE WHEN sources.url IS NOT excluded.url THEN NULL ELSE sources.url_override END");
    expect(sql).toContain("review_reason = CASE WHEN sources.url IS NOT excluded.url THEN NULL ELSE sources.review_reason END");
  });
});
