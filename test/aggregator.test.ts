// 自治体のイベント情報集約サイト（kind "sitemap"）: sitemap から個別ページを少しずつ読み、参照URL を元の情報として残す
import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb } from "../scripts/sqlite-d1";
import { crawlSource, runScheduledCrawl } from "../src/ingest/crawl";
import { parseSitemap, extractAggregatorEventPage, referenceUrl } from "../src/ingest/extract/sitemap";
import type { Env } from "../src/env";
import type { SourceRow } from "../src/db";

const noSleep = async () => {};
const BASE = "https://event.nsa.pref.nara.jp";
const SITEMAP = `${BASE}/sitemap.xml`;

/** 今日から n 日後（JST の日付） */
const day = (n: number) => new Date(Date.now() + 9 * 3600_000 + n * 86400_000).toISOString().slice(0, 10);

function page(name: string, start: string, address: string, ref?: string) {
  const ld = { "@context": "https://schema.org", "@type": "Event", name, startDate: start, endDate: start, description: null, location: { "@type": "Place", name: "しあわせの森公園展望広場", address } };
  return `<!DOCTYPE html><html><head><title>${name}</title><script type="application/ld+json">${JSON.stringify(ld)}</script></head><body>
<table><tbody><tr><td class="a">参照サイト</td><td class="b">広報かつらぎ</td></tr><tr><td class="a">参照URL</td><td class="b">${
    ref ? `<a href="${ref}" target="_blank" rel="noopener noreferrer">${ref}</a>` : `<a href="javascript:alert(1)">x</a>`
  }</td></tr></tbody></table></body></html>`;
}

function sitemap(entries: { id: string; lastmod: string }[]) {
  return `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${BASE}/</loc><lastmod>2026-12-17T00:00:00.000Z</lastmod></url><url><loc>${BASE}/list?category=8&amp;a=1</loc></url>${entries
    .map((e) => `<url><loc>${BASE}/events/${e.id}</loc><lastmod>${e.lastmod}</lastmod><changefreq>daily</changefreq></url>`)
    .join("")}</urlset>`;
}

function fakeFetch(pages: Record<string, string>, log: string[] = []) {
  return async (input: Request | string) => {
    const url = typeof input === "string" ? input : input.url;
    if (url.endsWith("/robots.txt")) return new Response("User-agent: *\nAllow: /\n", { status: 200 });
    log.push(url);
    const body = pages[url];
    if (body === undefined) return new Response("not found", { status: 404 });
    return new Response(body, { status: 200, headers: { "content-type": url.endsWith(".xml") ? "application/xml" : "text/html; charset=utf-8" } });
  };
}

let env: Env;
const nara = async () => (await env.DB.prepare("SELECT * FROM sources WHERE id = 's-infomotion-nara'").first<SourceRow>())!;

beforeEach(() => {
  env = { DB: createTestDb(), PUBLIC_BASE_URL: "https://expograph.example", CONTACT_URL: "https://expograph.example/about" };
});

describe("集約サイトのページを読む", () => {
  it("sitemap から /events/ のページだけを lastmod 付きで取り出す", () => {
    const e = parseSitemap(sitemap([{ id: "A", lastmod: "2026-12-16T14:01:22.000Z" }]), "/events/");
    expect(e).toEqual([{ loc: `${BASE}/events/A`, lastmod: "2026-12-16T14:01:22.000Z" }]);
  });

  it("JSON-LD の催しを読み、url は参照URL、出典は集約サイトのページにする", () => {
    const html = page("新春！たこあげ", day(20), "奈良県葛城市太田しあわせの森公園", "https://www.city.katsuragi.nara.jp/material/files/group/1/kouhou202612.pdf");
    const [ev] = extractAggregatorEventPage(html, { url: `${BASE}/events/A`, refDate: day(0) });
    expect(ev).toMatchObject({
      name: "新春!たこあげ",
      start: day(20),
      url: "https://www.city.katsuragi.nara.jp/material/files/group/1/kouhou202612.pdf",
      sourceUrl: `${BASE}/events/A`,
      address: "奈良県葛城市太田しあわせの森公園",
      extractor: "aggregator:jsonld",
    });
  });

  it("参照URL が http(s) でなければ使わず、集約サイトのページを url にする", () => {
    const html = page("たこあげ", day(20), "奈良県葛城市");
    expect(referenceUrl(html)).toBeUndefined();
    expect(extractAggregatorEventPage(html, { url: `${BASE}/events/A`, refDate: day(0) })[0].url).toBe(`${BASE}/events/A`);
  });
});

describe("kind sitemap の巡回", () => {
  it("1 回に読むのは上限まで。残りは次の回に読み、読み残しがあれば 1 時間後に続ける", async () => {
    const ids = Array.from({ length: 20 }, (_, i) => `E${String(i).padStart(2, "0")}`);
    const pages: Record<string, string> = { [SITEMAP]: sitemap(ids.map((id) => ({ id, lastmod: "2026-12-16T14:01:22.000Z" }))) };
    ids.forEach((id, i) => (pages[`${BASE}/events/${id}`] = page(`奈良の催し ${id} 第${i}回`, day(10 + i), "奈良県奈良市登大路町", `https://www.pref.nara.lg.jp/n002/${id}.html`)));

    const log1: string[] = [];
    const r1 = await crawlSource(env, await nara(), { fetchFn: fakeFetch(pages, log1), budget: { remaining: 45 }, sleep: noSleep });
    expect(r1.outcome).toBe("ok");
    expect(r1.extracted).toBe(15);
    expect(r1.backlog).toBe(5);
    expect(r1.store?.created).toBe(15);
    const s1 = await nara();
    expect(Date.parse(s1.next_fetch_at!) - Date.now()).toBeLessThan(2 * 3600_000);

    const log2: string[] = [];
    const r2 = await crawlSource(env, await nara(), { fetchFn: fakeFetch(pages, log2), budget: { remaining: 45 }, sleep: noSleep });
    expect(r2.extracted).toBe(5);
    expect(r2.backlog).toBe(0);
    expect(log2.filter((u) => u.includes("/events/"))).toHaveLength(5);

    // 3 回目: 変化なし（sitemap だけ読む）
    const log3: string[] = [];
    const r3 = await crawlSource(env, await nara(), { fetchFn: fakeFetch(pages, log3), budget: { remaining: 45 }, sleep: noSleep });
    expect(r3.outcome).toBe("not_modified");
    expect(log3).toEqual([SITEMAP]);

    const row: any = await env.DB.prepare("SELECT * FROM events WHERE name = '奈良の催し E00 第0回'").first();
    expect(row.url).toBe("https://www.pref.nara.lg.jp/n002/E00.html");
    expect(row.source_url).toBe(`${BASE}/events/E00`);
    expect(row.pref_code).toBe("29");
    expect(row.confidence).toBeLessThanOrEqual(0.6);
  });

  it("同じ広報誌 PDF に載る別々の催しを、URL が同じでも 1 つにまとめない", async () => {
    const pdf = "https://www.town.heguri.nara.jp/uploaded/attachment/13787.pdf";
    const pages: Record<string, string> = {
      [SITEMAP]: sitemap([
        { id: "P1", lastmod: "2026-12-16T00:00:00.000Z" },
        { id: "P2", lastmod: "2026-12-16T00:00:00.000Z" },
      ]),
      [`${BASE}/events/P1`]: page("図書館のおはなし会", day(5), "奈良県生駒郡平群町", pdf),
      [`${BASE}/events/P2`]: page("ウォーキング教室", day(5), "奈良県生駒郡平群町", pdf),
    };
    // 1 件ずつ別の回に読む（バッチ内の URL 数による判定に頼らない）
    const s = await nara();
    const one = { ...s, config: JSON.stringify({ category: "platform", sitemap: { include: "/events/", maxPagesPerRun: 1 } }) };
    await crawlSource(env, one, { fetchFn: fakeFetch(pages), budget: { remaining: 45 }, sleep: noSleep });
    await crawlSource(env, { ...(await nara()), config: one.config }, { fetchFn: fakeFetch(pages), budget: { remaining: 45 }, sleep: noSleep });
    const n: any = await env.DB.prepare("SELECT COUNT(*) AS n FROM events WHERE url = ?1").bind(pdf).first();
    expect(n.n).toBe(2);
  });

  it("lastmod が変わっても、前回の取得から日が浅いページは読み直さない。sitemap から消えたページの記録は消す", async () => {
    const pages: Record<string, string> = {
      [SITEMAP]: sitemap([
        { id: "A", lastmod: "2026-12-16T00:00:00.000Z" },
        { id: "B", lastmod: "2026-12-16T00:00:00.000Z" },
      ]),
      [`${BASE}/events/A`]: page("催しA", day(5), "奈良県奈良市"),
      [`${BASE}/events/B`]: page("催しB", day(6), "奈良県奈良市"),
    };
    await crawlSource(env, await nara(), { fetchFn: fakeFetch(pages), budget: { remaining: 45 }, sleep: noSleep });
    pages[SITEMAP] = sitemap([{ id: "A", lastmod: "2026-12-17T00:00:00.000Z" }]);
    const log: string[] = [];
    const r = await crawlSource(env, await nara(), { fetchFn: fakeFetch(pages, log), budget: { remaining: 45 }, sleep: noSleep });
    expect(r.outcome).toBe("not_modified");
    expect(log).toEqual([SITEMAP]);
    const rows: any = await env.DB.prepare("SELECT url FROM page_cache WHERE source_id = 's-infomotion-nara'").all();
    expect(rows.results.map((x: any) => x.url)).toEqual([`${BASE}/events/A`]);

    // 4 日たったことにすると読み直す
    await env.DB.prepare("UPDATE page_cache SET fetched_at = '2026-01-01T00:00:00Z'").run();
    const log2: string[] = [];
    const r2 = await crawlSource(env, await nara(), { fetchFn: fakeFetch(pages, log2), budget: { remaining: 45 }, sleep: noSleep });
    expect(r2.outcome).toBe("ok");
    expect(log2).toContain(`${BASE}/events/A`);
  });

  it("通常の Cron は sitemap のソースを回さず、専用の Cron は sitemap のソースだけを回す", async () => {
    const log: string[] = [];
    await env.DB.prepare("UPDATE sources SET next_fetch_at = '2099-01-01T00:00:00Z' WHERE kind != 'sitemap'").run();
    const regular = await runScheduledCrawl(env, { fetchFn: fakeFetch({}, log), sleep: noSleep, only: "regular" });
    expect(regular).toHaveLength(0);
    const only = await runScheduledCrawl(env, { fetchFn: fakeFetch({}, log), sleep: noSleep, only: "sitemap" });
    expect(only.length).toBeGreaterThan(0);
    expect(only.every((o) => o.sourceId.startsWith("s-infomotion-"))).toBe(true);
  });
});

describe("府県の観光協会の一覧（pinPref）", () => {
  it("題名の地名（天神・小倉）で府県を変えない", async () => {
    const html = `<div class="articleLayout__articles"><article class="spotArticle"><a class="spotArticle__link" href="/event/1437"><span class="spotArticle__eventDate">${day(30).slice(5, 7)}. ${day(30).slice(8, 10)}（月）</span><h1 class="spotArticle__title">北野天満宮 初天神</h1><span class="u-articleTag u-articleTag--area">京都市</span></a></article></div>`;
    const s = (await env.DB.prepare("SELECT * FROM sources WHERE id = 's-kyoto-kankou'").first<SourceRow>())!;
    const r = await crawlSource(env, s, { fetchFn: fakeFetch({ "https://www.kyoto-kankou.or.jp/event": html }), budget: { remaining: 45 }, sleep: noSleep });
    expect(r.store?.created).toBe(1);
    const row: any = await env.DB.prepare("SELECT pref_code FROM events WHERE name = '北野天満宮 初天神'").first();
    expect(row.pref_code).toBe("26");
  });
});
