import { buildIcal } from "../src/api/ical";
import { crawlSource } from "../src/ingest/crawl";
import type { Env } from "../src/env";
import { createTestDb } from "../scripts/sqlite-d1";
import { loadLookup, storeEvents } from "../src/ingest/store";
import { searchEvents } from "../src/api/search";
import type { SourceRow } from "../src/db";
import { describe, expect, it } from "vitest";
import { mapAtcEvents } from "../src/ingest/extract/apis";

// 2026-12-28 に実応答で確認した形（フィールド名・形式はそのまま、値は一部短縮）
const RESPONSE = {
  events: [
    {
      id: 28097,
      title: "沖縄物産展　美ら島市場",
      url: "https://www.atc-co.com/event/%e6%b2%96%e7%b8%84%e7%89%a9%e7%94%a3%e5%b1%95/",
      thumbnail: "https://www.atc-co.com/atcdir/wp-content/uploads/2026/12/poster.jpg",
      date_ymd: "2027-01-28",
      end_ymd: "2027-02-03",
      all_dates: null,
      date_text: "2027.01.28(木)～02.03(水)",
      time_text: "11:00～19:00 （最終日は16：00まで）",
      location: "その他ATC施設内、□会場　2階　ハーバーアトリウム",
      fee: "",
      official_url: "",
      site_name: "",
      status: "開催予定",
    },
    {
      id: 27023,
      title: "プラレール博 in OSAKA",
      url: "https://www.atc-co.com/event/pla/",
      thumbnail: "",
      date_ymd: "2027-01-01",
      end_ymd: "2027-01-11",
      all_dates: ["2027-01-01", "2027-01-02", "2027-01-03", "2027-01-04", "2027-01-09", "2027-01-10", "2027-01-11"],
      date_text: "2027.01.01(金・祝)～01.04(月)、01.09(土)～01.11(月・祝)",
      time_text: "09:30～16:00 ※最終入場 15:30",
      location: "ATCホール",
      fee: "【前売券】 大人(中学生以上) 1,200円(税込)",
      official_url: "https://www.mbs.jp/plarail/",
      site_name: "プラレール博 in OSAKA",
      status: "開催予定",
    },
    {
      id: 25794,
      title: "【住之江区・咲洲】歩いて健康、歩いて発見　咲洲まちづくりチャレンジウォーク",
      url: "https://www.atc-co.com/event/suminoe_walk/",
      thumbnail: "",
      date_ymd: "2026-04-01",
      end_ymd: "2027-03-31",
      all_dates: null,
      date_text: "2026.04.01(水)～2027.03.31(水)",
      time_text: "10:00～17:00 ※チェックポイントは施設営業時間等により異なります",
      location: "チェックポイント（全5か所） ①スーパーナショナル／ポートタウン西駅　②ATCエイジレスセンター　③西尾レントオール N-Lounge　④森ノ宮医療大学　あおいポート（葵ダイニング）",
      fee: "無料",
      official_url: "",
      site_name: "",
      status: "開催中",
    },
    // 題名が無い行と日付が壊れた行は落とす
    { id: 1, date_ymd: "2027-01-01" },
    { id: 2, title: "日付なし", date_ymd: "2027/01/01" },
  ],
  count: 5,
  total: 5,
  page: 1,
  has_more: false,
};

describe("mapAtcEvents", () => {
  it("公式 API の応答を RawEvent に変換する", () => {
    const ev = mapAtcEvents(RESPONSE);
    expect(ev).toHaveLength(5);
    const okinawa = ev[0];
    expect(okinawa.name).toBe("沖縄物産展 美ら島市場");
    expect(okinawa.start).toBe("2027-01-28");
    expect(okinawa.end).toBe("2027-02-02");
    expect(ev[1]).toMatchObject({ start: "2027-02-03", end: "2027-02-03", endTime: "16:00" });
    expect(okinawa.startTime).toBe("11:00");
    expect(okinawa.endTime).toBe("19:00");
    expect(okinawa.hall).toContain("ハーバーアトリウム");
    expect(okinawa.admission).toBe("unknown");
    expect(okinawa.externalId).toBe("atc:28097");
    expect(okinawa.extractor).toBe("atc-api");
    expect(okinawa.sourceUrl).toBe(RESPONSE.events[0].url);
    expect(okinawa.attendanceMode).toBe("offline");
  });

  it("休催日をまたがずに分割する", () => {
    const pla = mapAtcEvents(RESPONSE)[2];
    expect(pla.start).toBe("2027-01-01");
    expect(pla.end).toBe("2027-01-04");
    expect(mapAtcEvents(RESPONSE)[3]).toMatchObject({ start: "2027-01-09", end: "2027-01-11" });
    expect(pla.admission).toBe("paid");
    expect(pla.hall).toBe("ATCホール");
  });

  it("無料は free、長い location は hall に入れない", () => {
    const walk = mapAtcEvents(RESPONSE)[4];
    expect(walk.admission).toBe("free");
    expect(walk.hall).toBeUndefined();
  });

  it("素の配列や壊れた入力でも落ちない", () => {
    expect(mapAtcEvents(RESPONSE.events)).toHaveLength(5);
    expect(mapAtcEvents(null)).toEqual([]);
    expect(mapAtcEvents({})).toEqual([]);
    expect(mapAtcEvents("x")).toEqual([]);
  });
});

it("入場料と混在料金を区別する", () => {
  const fees = ["入場無料", "０円", "無料（体験料500円）", "大人1,200円", "無料", "有料"];
  expect(mapAtcEvents(fees.map(fee => ({ title: "催事", date_ymd: "2027-01-01", fee }))).map(e => e.admission))
    .toEqual(["free", "free", "unknown", "paid", "free", "paid"]);
});

it("HTML→API→HTML 再取得後も休催日は検索に出ず後半は残る", async () => {
  const db = createTestDb();
  const lookup = await loadLookup(db);
  const source = async (id: string) => (await db.prepare("SELECT * FROM sources WHERE id=?1").bind(id).first<SourceRow>())!;
  const html = await source("s-atc"), api = await source("s-atc-api");
  const spans = mapAtcEvents([RESPONSE.events[1]]);
  const broad = [{ ...spans[0], end: "2027-01-11", extractor: "html:blocks" }];
  await storeEvents(db, html, broad, html.url, lookup);
  await storeEvents(db, api, spans, api.url, lookup);
  await storeEvents(db, html, broad, html.url, lookup);
  const on = async (day: string) => (await searchEvents(db, { from: day, to: day, q: "プラレール博" })).items;
  expect(await on("2027-01-06")).toHaveLength(0);
  expect(await on("2027-01-03")).toHaveLength(1);
  expect(await on("2027-01-10")).toHaveLength(1);
  const opts = { calName: "ATC", host: "example.org", base: "https://example.org" };
  const ics = buildIcal([...await on("2027-01-03"), ...await on("2027-01-10")], opts);
  expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(2);
  expect(ics).toContain("DTEND;TZID=Asia/Tokyo:20270104T160000");
  expect(ics).toContain("DTSTART;TZID=Asia/Tokyo:20270109T093000");
  await storeEvents(db, api, mapAtcEvents([RESPONSE.events[0]]), api.url, lookup);
  const finalDay = await searchEvents(db, { from: "2027-02-03", to: "2027-02-03" });
  expect(finalDay.items).toHaveLength(1);
  expect(buildIcal(finalDay.items, opts)).toContain("DTEND;TZID=Asia/Tokyo:20270203T160000");
});

it.each(["cap", "repeat", "error"])("未完の巡回を保存しない: %s", async mode => {
  const db = createTestDb();
  const source = (await db.prepare("SELECT * FROM sources WHERE id='s-atc-api'").first<SourceRow>())!;
  const result = await crawlSource({ DB: db, CONTACT_URL: "https://example.org" } as Env,
    { ...source, config: JSON.stringify({maxPages: mode === "cap" ? 1 : 3}) }, {
      budget: {remaining: 20}, sleep: async () => {}, allowPartial: true,
      fetchFn: async input => {
        const url = String(input);
        if (url.includes("robots.txt")) return new Response("User-agent: *\\nAllow: /");
        if (mode === "error" && url.includes("page=2")) return new Response("", {status: 500});
        return Response.json({...RESPONSE, has_more: true});
      },
    });
  expect(result.outcome).toBe("error");
  const saved = (await db.prepare("SELECT * FROM sources WHERE id='s-atc-api'").first<SourceRow>())!;
  expect(saved.content_hash).toBe(source.content_hash);
  expect(saved.last_count).toBe(source.last_count);
  if (mode === "cap") expect(JSON.parse(saved.health!).flags).toContain("page_capped");
  if (mode === "repeat") expect(result.message).toContain("ページが進みません");
  if (mode === "error") expect(result.httpStatus).toBe(500);
});
