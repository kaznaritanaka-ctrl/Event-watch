// 会期が 1 年を超えるイベントは保留し、別のサイトで確認できたら公開する（第32回平野文化祭の記載誤り）
import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb } from "../scripts/sqlite-d1";
import { storeEvents, loadLookup, isLongPeriod } from "../src/ingest/store";
import { searchEvents } from "../src/api/search";
import type { SourceRow } from "../src/db";
import type { RawEvent } from "../src/ingest/types";

let db: D1Database;
const src = async (id: string) => (await db.prepare("SELECT * FROM sources WHERE id = ?1").bind(id).first<SourceRow>())!;
const day = (n: number) => new Date(Date.now() + 9 * 3600_000 + n * 86400_000).toISOString().slice(0, 10);
const raw = (start: string, end: string, extractor = "html:daylist"): RawEvent => ({ name: "第32回平野文化祭", start, end, venueName: "平野市民活動センター", extractor });
const find = async (pending?: string) => (await searchEvents(db, { q: "平野文化祭", from: day(-400), ...(pending ? { pending } : {}) })).items;

beforeEach(() => {
  db = createTestDb();
});

describe("会期 1 年超の保留", () => {
  it("1 年を超えるかの判定", () => {
    expect(isLongPeriod("2026-02-06", "2027-02-07")).toBe(true);
    expect(isLongPeriod("2026-01-23", "2027-01-23")).toBe(true);
    expect(isLongPeriod("2026-04-01", "2027-03-31")).toBe(false);
  });

  it("1 つのサイトだけなら公開せずに保留し、別のサイトの 1 年以内の会期で確認できたらそれを採って公開する", async () => {
    const a = await src("s-citycal-higashimatsuyama");
    await storeEvents(db, a, [raw(day(-300), day(80))], a.url, await loadLookup(db));
    expect(await find()).toHaveLength(0);
    const held = await find("only");
    expect(held).toHaveLength(1);
    expect((held[0] as any).hold_reason).toBe("long_period");

    // 別のサイト（集約サイト）で 2 日間の催しとして確認できた
    const b = await src("s-infomotion-nara");
    await storeEvents(db, b, [{ ...raw(day(79), day(80), "aggregator:jsonld"), address: "埼玉県東松山市" }], "https://event.nsa.pref.nara.jp/events/X", await loadLookup(db));
    const pub = await find();
    expect(pub).toHaveLength(1);
    expect(pub[0]).toMatchObject({ start_date: day(79), end_date: day(80) });
    expect((pub[0] as any).hold_reason).toBeNull();
  });

  it("同じサイトの再観測で会期が直れば公開する", async () => {
    const a = await src("s-citycal-higashimatsuyama");
    await storeEvents(db, a, [raw(day(-300), day(80))], a.url, await loadLookup(db));
    await storeEvents(db, a, [raw(day(79), day(80))], a.url, await loadLookup(db));
    const pub = await find();
    expect(pub).toHaveLength(1);
    expect(pub[0]).toMatchObject({ start_date: day(79), end_date: day(80) });
  });
});
