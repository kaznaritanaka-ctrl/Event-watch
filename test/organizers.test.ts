// 主催者・学会側の一覧を読む（会場がまちまちの一覧）と、会場側との照合
import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync } from "node:fs";
import { createTestDb } from "../scripts/sqlite-d1";
import worker from "../src/index";
import { crawlSource } from "../src/ingest/crawl";
import { extractCalendar, splitVenue } from "../src/ingest/extract/calendar";
import { mergedConfidence, siteOf } from "../src/ingest/store";
import { prefFromText } from "../src/lib/prefs";
import type { Env } from "../src/env";
import type { SourceRow } from "../src/db";

const fx = (n: string) => readFileSync(new URL(`./fixtures/${n}`, import.meta.url), "utf8");
const sources = JSON.parse(readFileSync(new URL("../data/sources.json", import.meta.url), "utf8")).sources as any[];
const cfgOf = (id: string) => sources.find((s) => s.id === id).config;
const noSleep = async () => {};

function fakeFetch(pages: Record<string, string>) {
  return async (input: Request | string) => {
    const url = typeof input === "string" ? input : input.url;
    if (url.endsWith("/robots.txt")) return new Response("User-agent: *\nDisallow: /private/\n", { status: 200 });
    const body = pages[url];
    if (body === undefined) return new Response("not found", { status: 404 });
    return new Response(body, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
  };
}

describe("主催者・学会の一覧を読む", () => {
  it("日本機械学会: 表の「開催場所」を会場名として読み、空欄は会場なし", () => {
    const ev = extractCalendar(fx("jsme-events.html"), cfgOf("s-jsme").calendar, { url: "https://www.jsme.or.jp/events/category/lecture-meeting/", refDate: "2026-12-15" });
    expect(ev).toHaveLength(4);
    expect(ev[0]).toMatchObject({ name: "第35回交通・物流部門大会(TRANSLOG2026)", start: "2026-12-16", end: "2026-12-18", venueName: "大阪公立大学 中百舌鳥キャンパス", url: "https://www.jsme.or.jp/event/26-100/" });
    expect(ev[0].hints).toContain("研究発表講演会");
    expect(ev[2].venueName).toBeUndefined();
    expect(ev[3]).toMatchObject({ start: "2027-09-05", end: "2027-09-08", venueName: "九州大学伊都キャンパス" });
  });

  it("応用物理学会: 行の属性から年付きの会期を読み、Online はオンライン開催にする", () => {
    const ev = extractCalendar(fx("jsap-meetings.html"), cfgOf("s-jsap-calendar").calendar, { url: "https://www.jsap.or.jp/meetings", refDate: "2026-12-15" });
    expect(ev.map((e) => e.name)).toEqual([
      "39th International Symposium on Superconductivity (ISS2026)",
      "第17回社会人のための表面科学ベーシック講座",
      "第35回 ポリマー材料フォーラム(PMF2026)",
      "第181回微小光学研究会",
    ]);
    expect(ev[0]).toMatchObject({ start: "2026-12-01", end: "2026-12-03", venueName: "Toyama International Conference Center" });
    expect(ev[1]).toMatchObject({ start: "2026-12-01", end: "2027-01-11", attendanceMode: "online" });
    expect(ev[1].venueName).toBeUndefined();
    expect(ev[3]).toMatchObject({ start: "2026-12-22", end: "2026-12-22" });
  });

  it("会場の文字列から会場名を取り出し、中継 URL を外す", () => {
    expect(splitVenue("2027/05/12 - 14 大阪 (インテックス大阪)", "\\(([^)]+)\\)\\s*$")).toEqual({ venueName: "インテックス大阪", online: false });
    expect(splitVenue("オンライン開催")).toEqual({ online: true });
    const html = `<div class="ev"><h3>テスト展</h3><p class="d">2027/05/12 - 14 大阪 (インテックス大阪)</p><a href="/track-link?url=https%3A%2F%2Fexample.jp%2Fshow.html">t</a></div>`;
    const ev = extractCalendar(html, { mode: "selectors", itemSelector: "div.ev", nameSelector: "h3", dateSelector: "p.d", linkSelector: "a", venueSelector: "p.d", venuePattern: "\\(([^)]+)\\)\\s*$", urlParam: "url" }, { url: "https://organizer.example/schedule", refDate: "2026-12-15" });
    expect(ev[0]).toMatchObject({ start: "2027-05-12", end: "2027-05-14", venueName: "インテックス大阪", url: "https://example.jp/show.html" });
  });

  it("学会の一覧によくある大学名・英語の会場名から府県を推し量る（会場名だけ）", () => {
    expect(prefFromText("関西大学 千里山キャンパス", true)).toBe("27");
    expect(prefFromText("九州大学伊都キャンパス", true)).toBe("40");
    expect(prefFromText("Toyama International Conference Center", true)).toBe("16");
    expect(prefFromText("Kyoto University", true)).toBe("26");
    expect(prefFromText("The University of Tokyo", true)).toBe("13");
    // 題名（loose=false）では大学名から府県を決めない
    expect(prefFromText("九州大学 東京フォーラム")).toBe(null);
  });
});

describe("照合度（confidence）", () => {
  it("別々のサイトで確認できたら 0.9 以上、同じサイトだけなら上げない", () => {
    expect(mergedConfidence(0.8, 0.75, true)).toBeGreaterThanOrEqual(0.9);
    expect(mergedConfidence(0.95, 0.8, true)).toBe(0.97);
    expect(mergedConfidence(0.8, 0.75, false)).toBe(0.8);
    expect(siteOf("https://www.jsme.or.jp/events/category/int-meeting/")).toBe(siteOf("https://jsme.or.jp/events/"));
  });
});

describe("会場と主催者・学会の両方から来たイベント", () => {
  let env: Env;
  const call = async (path: string) => worker.fetch(new Request("http://test.local" + path), env);
  beforeAll(async () => {
    env = { DB: createTestDb(), PUBLIC_BASE_URL: "https://expograph.example", CONTACT_URL: "https://expograph.example/about" };
    const kobe = await env.DB.prepare("SELECT * FROM sources WHERE id = 's-kobe-cc-calendar'").first<SourceRow>();
    await crawlSource(env, kobe!, { fetchFn: fakeFetch({ "https://kobe-cc.jp/ja/visitors/upcoming-events/": fx("kobe-cc.html") }), budget: { remaining: 45 }, sleep: noSleep });
    const jsap = await env.DB.prepare("SELECT * FROM sources WHERE id = 's-jsap-calendar'").first<SourceRow>();
    const r = await crawlSource(env, jsap!, { fetchFn: fakeFetch({ "https://www.jsap.or.jp/meetings": fx("jsap-meetings.html") }), budget: { remaining: 45 }, sleep: noSleep });
    expect(r.outcome).toBe("ok");
  });

  it("名前の表記が違っても、同じ会場・同じ会期なら 1 件にまとめ、照合度を 0.9 以上にする", async () => {
    const body: any = await (await call("/v1/events?from=2026-12-01&q=ポリマー")).json();
    expect(body.items).toHaveLength(1);
    const e = body.items[0];
    expect(e.venue.id).toBe("v-kobe-exhibition");
    expect(e.source_count).toBe(2);
    expect(e.confidence).toBeGreaterThanOrEqual(0.9);
  });

  it("学会の一覧にしか無いものは、会場名から府県を補って新しく載せる", async () => {
    const body: any = await (await call("/v1/events?from=2026-11-01&q=Superconductivity")).json();
    expect(body.items).toHaveLength(1);
    expect(body.items[0].venue.id).toBe("v-toyama-icc");
    expect(body.items[0].pref_code).toBe("16");
    expect(body.items[0].source_count).toBe(1);
    expect(body.items[0].confidence).toBeLessThan(0.9);
    const online: any = await (await call("/v1/events?from=2026-11-01&q=ベーシック講座")).json();
    expect(online.items[0].attendance_mode).toBe("online");
  });

  it("MCP の要約に照合度と確認できた情報源の数が出る", async () => {
    const res = await worker.fetch(
      new Request("http://test.local/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "search_events", arguments: { q: "ポリマー", from: "2026-12-01" } } }) }),
      env,
    );
    const body: any = await res.json();
    const text = body.result.content[0].text as string;
    expect(text).toContain("照合度");
    expect(text).toContain("(2ソース)");
  });
});
