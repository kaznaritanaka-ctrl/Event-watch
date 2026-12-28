// 取りこぼしの兆候: ページ送りの打ち切り・先の月に届かない・保留ばかり・件数の急減を記録する
import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { createTestDb } from "../scripts/sqlite-d1";
import { crawlSource, expectedUntil, type SourceHealth } from "../src/ingest/crawl";
import { handleApi } from "../src/api/routes";
// @ts-expect-error JS のスクリプト
import { buildHealthIssue } from "../scripts/health/to-issue.mjs";
import type { Env } from "../src/env";
import type { SourceRow } from "../src/db";

const fx = (n: string) => readFileSync(new URL(`./fixtures/${n}`, import.meta.url), "utf8");
const noSleep = async () => {};
const KOBE = "https://kobe-cc.jp/ja/visitors/upcoming-events/";

let env: Env;
const source = async (id: string) => (await env.DB.prepare("SELECT * FROM sources WHERE id = ?1").bind(id).first<SourceRow>())!;
const healthOf = async (id: string) => JSON.parse((await source(id)).health!) as SourceHealth;

function fakeFetch(pages: Record<string, string>) {
  return async (input: Request | string) => {
    const url = typeof input === "string" ? input : input.url;
    if (url.endsWith("/robots.txt")) return new Response("User-agent: *\nAllow: /\n");
    const body = pages[url];
    return body === undefined ? new Response("not found", { status: 404 }) : new Response(body, { headers: { "content-type": "text/html; charset=utf-8" } });
  };
}

/** 1 ページに 1 件の会場カレンダー（表）。next があれば「次へ」のリンクを付ける */
const tablePage = (name: string, date: string, next?: string) =>
  `<html><body><table><tr><th>開催日</th><th>催事名</th></tr><tr><td>${date}</td><td>${name}</td></tr></table>${next ? `<a href="${next}">次へ</a>` : ""}</body></html>`;

/** 会場カレンダーの試験用ソース（神戸の会場を借りる） */
async function addSource(id: string, url: string, config: Record<string, unknown>) {
  await env.DB.prepare(
    "INSERT INTO sources (id, name, kind, url, venue_id, config, status, tos_status, frequency_hours, priority, consecutive_failures) VALUES (?1, ?1, 'html', ?2, 'v-kobe-exhibition', ?3, 'active', 'ok', 24, 1, 0)",
  )
    .bind(id, url, JSON.stringify(config))
    .run();
  return source(id);
}

beforeEach(() => {
  env = { DB: createTestDb(), PUBLIC_BASE_URL: "https://expograph.example", CONTACT_URL: "https://expograph.example/about" };
});

describe("取りこぼしの兆候", () => {
  it("月別ページの最後の月の 1 日を、先の月まで読めたかの目安にする", () => {
    expect(expectedUntil({ months: { template: "x?{yyyy}{mm}", count: 4 } }, "2026-12-26")).toBe("2027-03-01");
    expect(expectedUntil({}, "2026-12-26")).toBeNull();
  });

  it("問題の無いソースは兆候なし。読んだページ数・件数・最も先の日付を残す", async () => {
    await crawlSource(env, await source("s-kobe-cc-calendar"), { fetchFn: fakeFetch({ [KOBE]: fx("kobe-cc.html") }), budget: { remaining: 45 }, sleep: noSleep });
    const h = await healthOf("s-kobe-cc-calendar");
    expect(h.pages_read).toBe(4);
    expect(h.count).toBe(3);
    expect(h.furthest_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(h.flags).not.toContain("page_capped");
    expect(h.flags).not.toContain("mostly_held");
    const run = await env.DB.prepare("SELECT health FROM crawl_runs WHERE source_id = 's-kobe-cc-calendar'").first<string>("health");
    expect(JSON.parse(run!).count).toBe(3);
  });

  it("ページ送りの上限で止めたのに次のページがあれば page_capped（たどらない設定でも見つける）", async () => {
    const base = "https://hall.example/events/";
    const s = await addSource("s-test-paged", base, { calendar: { mode: "table" } });
    await crawlSource(env, s, { fetchFn: fakeFetch({ [base]: tablePage("春の技術展", "2027年4月10日", "/events/?page=2") }), budget: { remaining: 45 }, sleep: noSleep });
    const h = await healthOf("s-test-paged");
    expect(h.flags).toContain("page_capped");
    expect(h.unread_next_page).toBe("https://hall.example/events/?page=2");
  });

  it("上限まで読んで続きが無ければ page_capped にしない", async () => {
    const base = "https://hall.example/events/";
    const s = await addSource("s-test-paged2", base, { calendar: { mode: "table" }, maxPagesPerMonth: 3 });
    const pages = { [base]: tablePage("春の技術展", "2027年4月10日", "/events/?page=2"), "https://hall.example/events/?page=2": tablePage("夏の技術展", "2027年7月10日") };
    await crawlSource(env, s, { fetchFn: fakeFetch(pages), budget: { remaining: 45 }, sleep: noSleep });
    const h = await healthOf("s-test-paged2");
    expect(h.pages_read).toBe(2);
    expect(h.flags).not.toContain("page_capped");
    expect(h.furthest_date).toBe("2027-07-10");
  });

  it("接続の失敗は例外の種類も last_error に残す（「error」だけでは原因が分からない）", async () => {
    const base = "https://hall.example/events/";
    const s = await addSource("s-test-neterr", base, { calendar: { mode: "table" } });
    const fetchFn = async (input: Request | string) => {
      const url = typeof input === "string" ? input : input.url;
      if (url.endsWith("/robots.txt")) return new Response("User-agent: *\nAllow: /\n");
      throw new TypeError("error");
    };
    await crawlSource(env, s, { fetchFn, budget: { remaining: 45 }, sleep: noSleep });
    expect((await source("s-test-neterr")).last_error).toBe("TypeError: error");
  });

  it("月別ページを読む設定なのに最後の月まで届かなければ horizon_short", async () => {
    const base = "https://hall2.example/cal/";
    const s = await addSource("s-test-horizon", base, { calendar: { mode: "table" }, months: { template: "https://hall2.example/cal/?ym={yyyy}{mm}", count: 6 } });
    const today = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
    await crawlSource(env, s, { fetchFn: fakeFetch({ [base]: tablePage("今月の展示会", `${today.slice(0, 4)}年${Number(today.slice(5, 7))}月28日`) }), budget: { remaining: 45 }, sleep: noSleep });
    const h = await healthOf("s-test-horizon");
    expect(h.flags).toContain("horizon_short");
    expect(h.expected_until! > h.furthest_date!).toBe(true);
  });

  it("これからの催しの半分以上が保留なら mostly_held", async () => {
    // 会場を持たないソース（府県も分からない）なので、すべて「会場未定」の保留になる
    const base = "https://org.example/seminars/";
    await env.DB.prepare("INSERT INTO sources (id, name, kind, url, config, status, tos_status, frequency_hours, priority, consecutive_failures) VALUES ('s-test-held', 's-test-held', 'html', ?1, ?2, 'active', 'ok', 24, 1, 0)")
      .bind(base, JSON.stringify({ calendar: { mode: "table" } }))
      .run();
    const html = `<table><tr><th>開催日</th><th>催事名</th></tr>${["量子計算セミナー", "材料工学セミナー", "ロボット工学セミナー"].map((n, i) => `<tr><td>2027年5月${10 + i}日</td><td>${n}</td></tr>`).join("")}</table>`;
    await crawlSource(env, await source("s-test-held"), { fetchFn: fakeFetch({ [base]: html }), budget: { remaining: 45 }, sleep: noSleep });
    const h = await healthOf("s-test-held");
    expect(h.upcoming).toBe(3);
    expect(h.held).toBe(3);
    expect(h.flags).toContain("mostly_held");
  });

  it("GET /v1/sources に各ソースの兆候と種類ごとの件数を出す", async () => {
    const base = "https://hall.example/events/";
    const s = await addSource("s-test-paged", base, { calendar: { mode: "table" } });
    await crawlSource(env, s, { fetchFn: fakeFetch({ [base]: tablePage("春の技術展", "2027年4月10日", "/events/?page=2") }), budget: { remaining: 45 }, sleep: noSleep });
    const res = await handleApi(new Request("https://expograph.example/v1/sources"), env);
    const body = (await res!.json()) as any;
    expect(body.summary.health_flags.page_capped).toBe(1);
    expect(body.items.find((i: any) => i.id === "s-test-paged").health.flags).toEqual(["page_capped"]);
  });
});

describe("週次まとめの Issue", () => {
  it("兆候のあるソースだけを種類ごとの表にし、@ や改行で表を壊さない", () => {
    const rows = [
      { id: "s-a", name: "A 会場 @someone", url: "https://a.example/", health: JSON.stringify({ checked_at: "2026-12-26T00:00:00Z", count: 2, prev_count: 10, furthest_date: "2027-01-10", expected_until: "2027-03-01", held: 0, upcoming: 2, flags: ["count_dropped", "horizon_short"] }) },
      { id: "s-b", name: "B 会場", url: "https://b.example/", health: JSON.stringify({ checked_at: "2026-12-26T00:00:00Z", count: 5, prev_count: 5, furthest_date: "2027-05-01", expected_until: null, held: 0, upcoming: 5, flags: [] }) },
      { id: "s-c", name: "C 会場", url: "https://c.example/", health: "壊れた" },
    ];
    const { title, body, count } = buildHealthIssue(rows, "2026-12-28");
    expect(title).toBe("取りこぼしの兆候（週次まとめ）");
    expect(count).toBe(1);
    expect(body).toContain("## 月別ページの最後の月まで催しが届かない（1 件）");
    expect(body).toContain("## 件数が前回の半分未満に減った（1 件）");
    expect(body).toContain("2（前回 10）");
    expect(body).not.toContain("@");
    expect(body).not.toContain("B 会場");
  });

  it("兆候が無ければその旨を書く", () => {
    expect(buildHealthIssue([], "2026-12-28").body).toContain("兆候のあるソースはありません");
  });
});
