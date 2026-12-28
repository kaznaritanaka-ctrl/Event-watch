import { expect, it } from "vitest";
import { createTestDb } from "../scripts/sqlite-d1";
import type { SourceRow } from "../src/db";
import { extractCalendar } from "../src/ingest/extract/calendar";
import { loadLookup, storeEvents } from "../src/ingest/store";

it("日祝限定や除外日付きの行事を連日開催にせず、通常の会期は残す", async () => {
  const db = createTestDb();
  const source = (await db.prepare("SELECT * FROM sources WHERE id='s-narashikanko'").first<SourceRow>())!;
  const html = [
    ["冬の鹿寄せ", "2027/1/10（日）～2/28（日）の日祝日10:00開始 ※2027/1/24を除く"],
    ["日祝行事", "2027/1/10（日）～2/28（日）の日祝日"],
    ["除外日あり", "2027/1/10（日）～2/28（日）※2027/1/24を除く"],
    ["特別公開", "2027/1/10（日）～2/28（日）"],
  ].map(([name, date]) => `<section><h3>${name}</h3><div><p></p><p>${date}</p></div></section>`).join("");
  const events = extractCalendar(html, JSON.parse(source.config).calendar, {url: source.url, refDate: "2026-12-28"});
  expect(events).toHaveLength(4);
  const result = await storeEvents(db, source, events, source.url, await loadLookup(db));
  expect(result).toMatchObject({created: 1, skipped: 3});
  expect(await db.prepare("SELECT name FROM events WHERE name='特別公開'").first()).toBeTruthy();
});
