// 京都パルスプラザの 1 年先の架空の催事を片付けるマイグレーション（0017）
import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { createTestDb } from "../scripts/sqlite-d1";

let db: D1Database;

beforeEach(() => {
  db = createTestDb();
});

async function ev(id: string, name: string, start: string) {
  await db
    .prepare(
      `INSERT INTO events (id, name, normalized_name, venue_id, start_date, end_date, source_url, fetched_at, created_at, updated_at)
       VALUES (?1, ?2, ?2, 'v-pulse-plaza', ?3, ?3, 'https://www.pulseplaza.jp/event/index.php', 'x', 'x', 'x')`,
    )
    .bind(id, name, start)
    .run();
}
async function ob(id: string, source: string, event: string) {
  await db
    .prepare("INSERT INTO observations (id, source_id, event_id, source_url, extractor, extracted, fetched_at) VALUES (?1, ?2, ?3, 'https://example.jp/', 'x', '{}', 'x')")
    .bind(id, source, event)
    .run();
}

describe("マイグレーション 0017", () => {
  it("京都パルスプラザだけが観測した 2027 年 12 月の催事を消し、ほかは残す", async () => {
    await ev("phantom", "ラジルマバーゲン", "2027-12-04");
    await ob("o1", "s-pulse-plaza", "phantom");
    await ev("real", "INTERIOR FESTA 2027 in Kyoto", "2027-01-29");
    await ob("o2", "s-pulse-plaza", "real");
    // 別の情報源にも載っている 2027 年 12 月の催しは、本体を残す（京都パルスプラザの観測だけ消す）
    await ev("shared", "別の一覧にもある催し", "2027-12-10");
    await ob("o3", "s-pulse-plaza", "shared");
    await ob("o4", "s-gco-calendar", "shared");
    await db.prepare("INSERT INTO event_changes (id, event_id, change_type, changed_at) VALUES ('c1', 'phantom', 'created', 'x')").run();
    await db.exec(readFileSync(new URL("../migrations/0017_drop_pulse_plaza_phantom_events.sql", import.meta.url), "utf8"));
    const ids = (await db.prepare("SELECT id FROM events WHERE venue_id = 'v-pulse-plaza' ORDER BY id").all<{ id: string }>()).results.map((r) => r.id);
    expect(ids).toEqual(["real", "shared"]);
    const obs = (await db.prepare("SELECT id FROM observations ORDER BY id").all<{ id: string }>()).results.map((r) => r.id);
    expect(obs).toEqual(["o2", "o4"]);
    expect(await db.prepare("SELECT COUNT(*) AS n FROM event_changes WHERE event_id = 'phantom'").first<number>("n")).toBe(0);
  });
});
