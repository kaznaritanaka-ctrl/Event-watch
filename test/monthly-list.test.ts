// 月別一覧（/events/{region}/{YYYY-MM}.txt）の件数上限。
// 上限 2,000 件は安全弁として置いた自前の値で、収録の厚い関西・関東では
// 当月・翌月が 2,000 件を超えて 503 になっていた（2026-12-26、大橋さんの試行で発覚）。
// 上限を 2^16 = 65,536 件に広げ、1 ページ 1,000 件で読む形にした回帰テスト。
import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb } from "../scripts/sqlite-d1";
import worker from "../src/index";
import type { Env } from "../src/env";

let db: D1Database;
let env: Env;

beforeEach(async () => {
  db = createTestDb();
  env = { DB: db, PUBLIC_BASE_URL: "https://expograph.example", CONTACT_URL: "https://expograph.example/about" } as Env;
  // 旧上限（2,000）を超える 2,100 件を大阪（関西）に置く
  const rows: string[] = [];
  const binds: string[] = [];
  for (let i = 0; i < 2100; i++) {
    rows.push(`(?${i * 2 + 1}, ?${i * 2 + 2}, ?${i * 2 + 2}, 'offline', '27', '2099-05-10', '2099-05-11', 'https://example.jp/', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`);
    binds.push(`ev${i}`, `月別一覧テスト ${i}`);
  }
  await db
    .prepare(
      `INSERT INTO events (id, name, normalized_name, attendance_mode, pref_code, start_date, end_date, source_url, fetched_at, created_at, updated_at) VALUES ${rows.join(",")}`,
    )
    .bind(...binds)
    .run();
});

describe("月別一覧の上限", () => {
  it("2,000 件を超えても 503 にならず、全件が返る", async () => {
    const res = await worker.fetch(new Request("http://test.local/events/kansai/2099-05.txt"), env);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain("掲載件数: 2100");
    expect(body).toContain("月別一覧テスト 2099");
  });

  it("CSV でも同じく返る", async () => {
    const res = await worker.fetch(new Request("http://test.local/events/kansai/2099-05.csv"), env);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body.split("\r\n").length).toBeGreaterThan(2100);
  });
});
