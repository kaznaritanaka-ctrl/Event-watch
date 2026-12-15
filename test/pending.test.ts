import { describe, it, expect, beforeAll } from "vitest";
import { createTestDb } from "../scripts/sqlite-d1";
import worker from "../src/index";
import { storeEvents, loadLookup, normalizeEvent, isIndependent, PLATFORM_ONLY_CONFIDENCE_CAP } from "../src/ingest/store";
import { sourceCategory, type SourceRow } from "../src/db";
import type { Env } from "../src/env";

let env: Env;
const call = async (path: string) => (await worker.fetch(new Request("http://test.local" + path), env)).json() as Promise<any>;
const src = (id: string) => env.DB.prepare("SELECT * FROM sources WHERE id = ?1").bind(id).first<SourceRow>() as Promise<SourceRow>;

beforeAll(() => {
  env = { DB: createTestDb(), PUBLIC_BASE_URL: "https://expograph.example", CONTACT_URL: "https://expograph.example/about" };
});

describe("会場未定の保留", () => {
  it("府県が分からないイベントも捨てずに保留する（公開の検索には出さない）", async () => {
    const iee = await src("s-iee");
    const lookup = await loadLookup(env.DB);
    const r = await storeEvents(env.DB, iee, [{ name: "第99回 電気材料技術シンポジウム", start: "2099-03-10", end: "2099-03-11", extractor: "html:selectors", url: "https://www.iee.jp/event/99/" }], iee.url, lookup);
    expect(r.created).toBe(1);

    const pub = await call("/v1/events?q=電気材料技術シンポジウム&from=2099-01-01");
    expect(pub.items).toHaveLength(0);
    const only = await call("/v1/events?q=電気材料技術シンポジウム&from=2099-01-01&pending=only");
    expect(only.items).toHaveLength(1);
    expect(only.items[0].pref_code).toBeNull();
    const sources = await call("/v1/sources");
    expect(sources.summary.pending_events).toBeGreaterThanOrEqual(1);
  });

  it("会場側で同じイベントが見つかったら府県が入り、公開に回る", async () => {
    const kobe = await src("s-kobe-cc-calendar");
    const lookup = await loadLookup(env.DB);
    const r = await storeEvents(env.DB, kobe, [{ name: "第99回 電気材料技術シンポジウム", start: "2099-03-10", end: "2099-03-11", venueName: "神戸国際展示場", extractor: "html:table" }], kobe.url, lookup);
    expect(r.updated + r.created).toBe(1);
    expect(r.created).toBe(0);
    const pub = await call("/v1/events?q=電気材料技術シンポジウム&from=2099-01-01");
    expect(pub.items).toHaveLength(1);
    expect(pub.items[0].pref_code).toBe("28");
    // 主催者と会場という別々のサイトで確認できた
    expect(pub.items[0].confidence).toBeGreaterThanOrEqual(0.9);
    const ch = await env.DB.prepare("SELECT fields FROM event_changes WHERE change_type = 'updated' ORDER BY changed_at DESC LIMIT 1").first<string>("fields");
    expect(JSON.parse(ch!)).toContain("pref_code");
  });

  it("オンライン開催は府県が無くても通常どおり出る", async () => {
    const iee = await src("s-iee");
    const lookup = await loadLookup(env.DB);
    await storeEvents(env.DB, iee, [{ name: "電気学会 オンライン講習会2099", start: "2099-04-01", end: "2099-04-01", attendanceMode: "online", extractor: "html:selectors" }], iee.url, lookup);
    const pub = await call("/v1/events?q=オンライン講習会2099&from=2099-01-01");
    expect(pub.items).toHaveLength(1);
  });

  it("pending の値が不正なら 400", async () => {
    const res = await worker.fetch(new Request("http://test.local/v1/events?pending=maybe"), env);
    expect(res.status).toBe(400);
  });
});

describe("申込プラットフォーム", () => {
  it("connpass・Doorkeeper は platform に分類する", async () => {
    expect(sourceCategory(await src("s-connpass-kansai"))).toBe("platform");
    expect(sourceCategory(await src("s-doorkeeper-kansai"))).toBe("platform");
    const s = await call("/v1/sources");
    expect(s.by_category.platform.total).toBeGreaterThanOrEqual(2);
  });

  it("プラットフォームだけで見つかったものは照合度に上限を付ける", async () => {
    const lookup = { venues: [], organizers: [] } as any;
    const ev = normalizeEvent(
      { name: "Osaka.js #99", start: "2099-01-20", startTime: "19:00", address: "大阪府大阪市北区", url: "https://x.doorkeeper.jp/events/1", extractor: "doorkeeper" },
      { venue_id: null, config: "{}", kind: "doorkeeper" },
      lookup,
      "2026-12-15",
    );
    expect(ev!.confidence).toBeLessThanOrEqual(PLATFORM_ONLY_CONFIDENCE_CAP);
  });

  it("主催者の一覧とプラットフォームは独立した確認に数えない（会場とは数える）", async () => {
    const connpass = await src("s-connpass-kansai");
    const iee = await src("s-iee");
    const kobe = await src("s-kobe-cc-calendar");
    expect(isIndependent(connpass, iee)).toBe(false);
    expect(isIndependent(iee, connpass)).toBe(false);
    expect(isIndependent(connpass, kobe)).toBe(true);
    expect(isIndependent(iee, kobe)).toBe(true);
  });
});

describe("日付が項目の外にある一覧（dateScope）", () => {
  it("dt の会期を、同じ dl の dd それぞれに付け、年は月の見出しから読む", async () => {
    const { extractCalendar } = await import("../src/ingest/extract/calendar");
    const html = `<main>
      <div class="panel"><h2>2027年6月スケジュール</h2><li><em>展示会</em><dl><dt>6月23日（水）・24日（木）</dt>
        <dd><a href="https://a.example/khs/">九州ホーム & ビルディングショー 2027</a></dd>
        <dd><a href="https://a.example/mente/">九州 建設開発総合展 2027</a></dd></dl></li></div>
      <div class="panel"><h2>2027年9月スケジュール</h2><ul><li><dl><dt>9月15日（水）〜17日（金）</dt>
        <dd><a href="https://inchem.example/">INCHEM TOKYO 2027</a></dd></dl></li></ul></div></main>`;
    const cfg = { mode: "selectors" as const, itemSelector: "div.panel dl dd", nameSelector: "a", linkSelector: "a", dateSelector: "dt", dateScope: "dl", yearSelector: "h2" };
    const ev = extractCalendar(html, cfg, { url: "https://www.jma.or.jp/schedule/", refDate: "2026-12-15" });
    expect(ev.map((e) => [e.name, e.start, e.end])).toEqual([
      ["九州ホーム & ビルディングショー 2027", "2027-06-23", "2027-06-24"],
      ["九州 建設開発総合展 2027", "2027-06-23", "2027-06-24"],
      ["INCHEM TOKYO 2027", "2027-09-15", "2027-09-17"],
    ]);
  });
});

describe("URL を共有する同時開催の展示会", () => {
  it("一覧の中で同じ URL が付いた別々の展示会を 1 つにまとめない", async () => {
    const jma = await src("s-jma-schedule");
    const lookup = await loadLookup(env.DB);
    const url = "https://toshiken.example/hkd/index.php";
    const r = await storeEvents(
      env.DB,
      jma,
      [
        { name: "第8回 北海道 建設開発総合展", start: "2099-10-06", end: "2099-10-07", url, extractor: "html:selectors" },
        { name: "第1回 クマ・害獣リスク対策展", start: "2099-10-06", end: "2099-10-07", url, extractor: "html:selectors" },
      ],
      jma.url,
      lookup,
    );
    expect(r.created).toBe(2);
  });
});
