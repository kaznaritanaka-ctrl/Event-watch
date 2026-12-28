// イベントの版履歴（Issue #134 P0）
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb } from "../scripts/sqlite-d1";
import { storeEvents, loadLookup, cancelCalendarEvents } from "../src/ingest/store";
import { eventAsOf, eventsAsOf } from "../src/ingest/versions";
import type { SourceRow } from "../src/db";

let db: D1Database;
const src = async (id: string) => (await db.prepare("SELECT * FROM sources WHERE id = ?1").bind(id).first<SourceRow>())!;
const at = (iso: string) => vi.setSystemTime(new Date(iso));
const versions = async (eventId: string) =>
  (await db.prepare("SELECT version, change_type, start_date, venue_id, status FROM event_versions WHERE event_id = ?1 ORDER BY version").bind(eventId).all()).results;

beforeEach(() => {
  db = createTestDb();
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});

const URL_ = "https://example.jp/expo2027/";
const raw = (start: string, venueName: string, status?: "cancelled") => ({
  name: "第1回 サンプル産業展2027",
  start,
  end: start,
  venueName,
  url: URL_,
  extractor: "html:selectors",
  ...(status ? { status } : {}),
});

describe("版履歴", () => {
  it("1月に10/10東京、3月に10/17東京、5月に10/17幕張、6月に中止と観測したら、各月末の状態を再現できる", async () => {
    const s = await src("s-jsap-calendar");
    at("2027-01-15T00:00:00Z");
    await storeEvents(db, s, [raw("2027-10-10", "東京ビッグサイト")], s.url, await loadLookup(db));
    at("2027-03-15T00:00:00Z");
    await storeEvents(db, s, [raw("2027-10-17", "東京ビッグサイト")], s.url, await loadLookup(db));
    at("2027-05-15T00:00:00Z");
    await storeEvents(db, s, [raw("2027-10-17", "幕張メッセ")], s.url, await loadLookup(db));
    at("2027-06-15T00:00:00Z");
    await storeEvents(db, s, [raw("2027-10-17", "幕張メッセ", "cancelled")], s.url, await loadLookup(db));

    // 日付が動いても 1 件のまま追う
    const ids = (await db.prepare("SELECT id FROM events WHERE name LIKE '%サンプル産業展%'").all<{ id: string }>()).results.map((r) => r.id);
    expect(ids).toHaveLength(1);
    const id = ids[0];
    expect(await eventAsOf(db, id, "2026-12-31T23:59:59Z")).toBeNull(); // 初回の観測より前には出ない
    expect(await eventAsOf(db, id, "2027-01-31T23:59:59Z")).toMatchObject({ start_date: "2027-10-10", venue_id: "v-tokyo-bigsight", status: "scheduled" });
    expect(await eventAsOf(db, id, "2027-03-31T23:59:59Z")).toMatchObject({ start_date: "2027-10-17", venue_id: "v-tokyo-bigsight" });
    expect(await eventAsOf(db, id, "2027-05-31T23:59:59Z")).toMatchObject({ start_date: "2027-10-17", venue_id: "v-makuhari-messe", venue_name: "幕張メッセ" });
    expect(await eventAsOf(db, id, "2027-06-30T23:59:59Z")).toMatchObject({ status: "cancelled" });
    // 1 月末に 10 月を引くと、その時点の 10/10 だけが出る
    const jan = await eventsAsOf(db, "2027-01-31T23:59:59Z", "2027-10-01", "2027-10-31");
    expect(jan.map((r) => [r.event_id, r.start_date])).toEqual([[id, "2027-10-10"]]);
    // 最初に見つけた日時はどの版でも 1 月のまま
    const firsts = (await db.prepare("SELECT DISTINCT first_seen_at FROM event_versions WHERE event_id = ?1").bind(id).all<{ first_seen_at: string }>()).results;
    expect(firsts.map((r) => r.first_seen_at)).toEqual(["2027-01-15T00:00:00.000Z"]);
  });

  it("同じ内容の再巡回では版も観測の履歴も増えず、別の出典は観測の履歴だけ増える", async () => {
    const s = await src("s-jsap-calendar");
    at("2027-01-15T00:00:00Z");
    await storeEvents(db, s, [raw("2027-10-10", "東京ビッグサイト")], s.url, await loadLookup(db));
    at("2027-01-16T00:00:00Z");
    await storeEvents(db, s, [raw("2027-10-10", "東京ビッグサイト")], s.url, await loadLookup(db));
    const id = (await db.prepare("SELECT id FROM events WHERE name LIKE '%サンプル産業展%'").first<string>("id"))!;
    expect(await versions(id)).toHaveLength(1);
    const obsCount = async () => (await db.prepare("SELECT COUNT(*) AS n FROM observation_versions WHERE event_id = ?1").bind(id).first<number>("n"))!;
    expect(await obsCount()).toBe(1);
    const other = await src("s-gco-calendar");
    await storeEvents(db, other, [raw("2027-10-10", "東京ビッグサイト")], other.url, await loadLookup(db));
    expect(await obsCount()).toBe(2);
  });

  it("カレンダーからの取り下げで中止にしたら版が増える", async () => {
    const s = await src("s-jsap-calendar");
    at("2027-01-15T00:00:00Z");
    await storeEvents(db, s, [{ ...raw("2027-10-10", "東京ビッグサイト"), externalId: "ext-1" }], s.url, await loadLookup(db));
    const id = (await db.prepare("SELECT id FROM events WHERE name LIKE '%サンプル産業展%'").first<string>("id"))!;
    at("2027-02-01T00:00:00Z");
    expect(await cancelCalendarEvents(db, s.id, ["ext-1"])).toBe(1);
    expect((await versions(id)).map((v: any) => v.change_type)).toEqual(["created", "cancelled"]);
  });

  it("重複をまとめても、消した側の版と最も古い発見日時を残す", async () => {
    const ins = (id: string, created: string) =>
      db
        .prepare(
          `INSERT INTO events (id, name, normalized_name, venue_id, pref_code, start_date, end_date, source_url, fetched_at, confidence, created_at, updated_at)
           VALUES (?1, '第65回セラミックス基礎科学討論会', 'セラミックス基礎科学討論会', 'v-gco', '27', '2099-01-12', '2099-01-13', 'https://example.jp/', ?2, 0.8, ?2, ?2)`,
        )
        .bind(id, created)
        .run();
    await ins("keep", "2026-12-14T00:00:00Z");
    await ins("dup1", "2026-12-10T00:00:00Z");
    await db.prepare("INSERT INTO event_versions (id, event_id, version, change_type, recorded_at, first_seen_at, name, start_date, end_date, status) VALUES ('v-dup1', 'dup1', 1, 'created', '2026-12-10T00:00:00Z', '2026-12-10T00:00:00Z', 'x', '2099-01-12', '2099-01-13', 'scheduled')").run();
    at("2026-12-20T00:00:00Z");
    const gco = await src("s-gco-calendar");
    await storeEvents(db, gco, [{ name: "第65回セラミックス基礎科学討論会", start: "2099-01-12", end: "2099-01-13", extractor: "html:blocks" }], gco.url, await loadLookup(db));
    const left = (await db.prepare("SELECT id FROM events WHERE name LIKE '%セラミックス%'").all<{ id: string }>()).results.map((r) => r.id);
    expect(left).toHaveLength(1);
    const kept = left[0];
    const merged = await db.prepare("SELECT merged_from, first_seen_at FROM event_versions WHERE event_id = ?1 AND change_type = 'merged'").bind(kept).first<{ merged_from: string; first_seen_at: string }>();
    expect(merged?.first_seen_at).toBe("2026-12-10T00:00:00Z");
    expect(JSON.parse(merged!.merged_from)).toHaveLength(1);
    // 消した側の版も残る
    expect(await db.prepare("SELECT COUNT(*) AS n FROM event_versions WHERE event_id IN ('keep', 'dup1')").first<number>("n")).toBeGreaterThanOrEqual(1);
  });

  it("前の回が終わった後に同じ URL で出た次の回は、別の催しにする", async () => {
    const s = await src("s-jsap-calendar");
    at("2027-01-15T00:00:00Z");
    await storeEvents(db, s, [raw("2027-02-10", "東京ビッグサイト")], s.url, await loadLookup(db));
    at("2027-03-15T00:00:00Z");
    await storeEvents(db, s, [raw("2027-04-20", "東京ビッグサイト")], s.url, await loadLookup(db));
    expect(await db.prepare("SELECT COUNT(*) AS n FROM events WHERE name LIKE '%サンプル産業展%'").first<number>("n")).toBe(2);
  });
});
