import { it, expect } from "vitest";
import { createTestDb } from "../scripts/sqlite-d1";
import { allUpcoming } from "../src/api/routes";

it("これからの催事を 500 件で打ち切らない", async () => {
  const db = createTestDb();
  const now = new Date().toISOString();
  const stmts = [];
  for (let i = 0; i < 1234; i++) {
    const d = new Date(Date.now() + (i % 300 + 1) * 86400000).toISOString().slice(0, 10);
    stmts.push(
      db
        .prepare("INSERT INTO events (id, name, normalized_name, start_date, end_date, pref_code, source_url, fetched_at, created_at, updated_at) VALUES (?1, ?2, ?2, ?3, ?3, '27', 'https://example.com/', ?4, ?4, ?4)")
        .bind(`ev${String(i).padStart(5, "0")}`, `催事${i}`, d, now),
    );
  }
  await db.batch(stmts);
  const items = await allUpcoming(db);
  expect(items.length).toBe(1234);
  expect(new Set(items.map((e) => e.id)).size).toBe(1234);
});
