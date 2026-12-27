// Google カレンダー API（events.list）の読み取り。パシフィコ横浜の 6 本で使う（#122）
import { describe, it, expect } from "vitest";
import { mapGoogleCalendar } from "../src/ingest/extract/apis";

describe("mapGoogleCalendar", () => {
  it("終日予定の end.date（翌日・排他的）を 1 日戻す", () => {
    const out = mapGoogleCalendar({ items: [{ id: "a1", summary: "CP+ 2027", start: { date: "2027-02-25" }, end: { date: "2027-03-01" } }] }, { pageUrl: "https://www.pacifico.co.jp/eventcalendar" });
    expect(out).toEqual([
      expect.objectContaining({ name: "CP+ 2027", start: "2027-02-25", end: "2027-02-28", startTime: null, endTime: null, externalId: "gcal:a1", sourceUrl: "https://www.pacifico.co.jp/eventcalendar", extractor: "gcal-api", status: "scheduled" }),
    ]);
  });

  it("1 日だけの終日予定は開始日＝終了日", () => {
    const [e] = mapGoogleCalendar({ items: [{ id: "a2", summary: "式典", start: { date: "2027-01-10" }, end: { date: "2027-01-11" } }] });
    expect([e.start, e.end]).toEqual(["2027-01-10", "2027-01-10"]);
  });

  it("時刻付きの予定は日本時間の日付・時刻にする", () => {
    const [e] = mapGoogleCalendar({ items: [{ id: "b", summary: "学会", start: { dateTime: "2027-03-05T00:30:00Z" }, end: { dateTime: "2027-03-05T09:00:00Z" } }] });
    expect(e).toMatchObject({ start: "2027-03-05", end: "2027-03-05", startTime: "09:30", endTime: "18:00" });
  });

  it("0:00 終わりは前日の終わりとして扱う", () => {
    const [e] = mapGoogleCalendar({ items: [{ id: "c", summary: "コンサート", start: { dateTime: "2027-04-01T18:00:00+09:00" }, end: { dateTime: "2027-04-02T00:00:00+09:00" } }] });
    expect(e).toMatchObject({ start: "2027-04-01", end: "2027-04-01", startTime: "18:00", endTime: "24:00" });
  });

  it("中止は中止として残し、題名や日付の無い予定は捨てる", () => {
    const out = mapGoogleCalendar({ items: [
      { id: "d", summary: "中止の催し", status: "cancelled", start: { date: "2027-05-01" }, end: { date: "2027-05-02" } },
      { id: "e", start: { date: "2027-05-01" }, end: { date: "2027-05-02" } },
      { id: "f", summary: "日付なし" },
    ] });
    expect(out.map((e) => [e.name, e.status])).toEqual([["中止の催し", "cancelled"]]);
  });

  it("短い場所はホールとして持ち、長い説明文は落とす", () => {
    const out = mapGoogleCalendar({ items: [
      { id: "g", summary: "展示会", location: "展示ホールA・B", start: { date: "2027-06-01" }, end: { date: "2027-06-02" } },
      { id: "h", summary: "講演会", location: "神奈川県横浜市西区みなとみらい1-1-1 パシフィコ横浜 会議センター 3階 301・302・303・304 ほか", start: { date: "2027-06-01" }, end: { date: "2027-06-02" } },
    ] });
    expect(out.map((e) => e.hall)).toEqual(["展示ホールA・B", undefined]);
  });

  it("items が無ければ空", () => {
    expect(mapGoogleCalendar({})).toEqual([]);
    expect(mapGoogleCalendar(null)).toEqual([]);
  });
});

it("翌日0時の予定を正しく出力し、IDのみの削除を同一ソースに一度だけ反映する", async () => {
  const { createTestDb } = await import("../scripts/sqlite-d1");
  const { crawlSource } = await import("../src/ingest/crawl");
  const { searchEvents } = await import("../src/api/search");
  const { buildIcal } = await import("../src/api/ical");
  const db = createTestDb();
  const source = async (id: string) => (await db.prepare("SELECT * FROM sources WHERE id=?1").bind(id).first<import("../src/db").SourceRow>())!;
  const id = "s-pacifico-yokohama";
  const run = async (sid: string, items: unknown[]) => {
    const result = await crawlSource({DB: db, CONTACT_URL:"https://example.org", GOOGLE_CALENDAR_API_KEY:"test"} as import("../src/env").Env,
      await source(sid), { budget: {remaining:20}, sleep:async()=>{}, fetchFn: async input => {
        if (String(input).includes("robots.txt")) return new Response("User-agent: *\nAllow: /");
        expect(new URL(String(input)).searchParams.get("showDeleted")).toBe("true");
        return Response.json({items});
      }});
    expect(["ok","not_modified"]).toContain(result.outcome);
  };
  const original = [{id:"unique-1",summary:"深夜イベント",start:{dateTime:"2027-04-01T18:00:00+09:00"},end:{dateTime:"2027-04-02T00:00:00+09:00"}}];
  const removed = [{id:"unique-1",status:"cancelled"}];
  await run(id, original);
  await run(id+"-sales", removed);
  const page = await searchEvents(db, {from:"2027-04-01",to:"2027-04-01"});
  expect(page.items).toHaveLength(1);
  expect(buildIcal(page.items, {calName:"Test",base:"https://example.org",host:"example.org"})).toContain("DTEND;TZID=Asia/Tokyo:20270402T000000");
  await run(id, removed);
  await run(id, removed);
  const row = await db.prepare("SELECT status, sequence FROM events WHERE id=?1").bind(page.items[0].id).first();
  expect(row).toMatchObject({status:"cancelled",sequence:1});
  await run(id, original);
  expect(await db.prepare("SELECT status FROM events WHERE id=?1").bind(page.items[0].id).first()).toMatchObject({status:"scheduled"});
});
