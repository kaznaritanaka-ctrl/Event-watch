// 開始日基準の絞り込み（starts_from / starts_to）と一覧画面の「始まる日」入力。
// 外部利用者フィードバック（2026-12-26）: 日付で絞れず、長期開催で既に始まっている
// イベントが上位を占めて「これから始まるもの」を探しにくい、への対応。
// 既存の from/to は期間の重なりで見るため開催中の長期イベントが残るので、
// 開始日そのもので見る条件を別に用意した（from/to の意味は互換のため変えない）。
import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb } from "../scripts/sqlite-d1";
import worker from "../src/index";
import { searchEvents, BadRequest } from "../src/api/search";
import type { Env } from "../src/env";

let db: D1Database;
let env: Env;

async function add(id: string, name: string, start: string, end: string) {
  await db
    .prepare(
      `INSERT INTO events (id, name, normalized_name, attendance_mode, pref_code, start_date, end_date, source_url, fetched_at, created_at, updated_at)
       VALUES (?1, ?2, ?2, 'offline', '27', ?3, ?4, 'https://example.jp/', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`,
    )
    .bind(id, name, start, end)
    .run();
}

beforeEach(async () => {
  db = createTestDb();
  env = { DB: db, PUBLIC_BASE_URL: "https://expograph.example", CONTACT_URL: "https://expograph.example/about" } as Env;
  await add("long1", "長期展示会", "2099-01-01", "2099-03-31");
  await add("mid1", "2月の展示会", "2099-02-10", "2099-02-12");
  await add("apr1", "4月の展示会", "2099-04-05", "2099-04-05");
});

const names = async (p: Record<string, string>) =>
  (await searchEvents(db, { attendance_mode: "all", ...p })).items.map((e) => e.name).sort();

describe("starts_from / starts_to（開始日基準）", () => {
  it("starts_from は開始日がその日以降のものだけにし、開催中の長期イベントを含まない", async () => {
    expect(await names({ starts_from: "2099-02-01" })).toEqual(["2月の展示会", "4月の展示会"]);
  });

  it("starts_to は開始日がその日以前のものだけにする", async () => {
    expect(await names({ starts_to: "2099-02-28" })).toEqual(["2月の展示会", "長期展示会"]);
  });

  it("範囲指定では範囲内に始まるものだけになる", async () => {
    expect(await names({ starts_from: "2099-02-01", starts_to: "2099-02-28" })).toEqual(["2月の展示会"]);
  });

  it("対照: from（期間の重なり）では長期展示会も残る", async () => {
    expect(await names({ from: "2099-02-01" })).toEqual(["2月の展示会", "4月の展示会", "長期展示会"]);
  });

  it("日付の形式が違うと BadRequest", async () => {
    await expect(searchEvents(db, { starts_from: "2099/02/01" })).rejects.toBeInstanceOf(BadRequest);
    await expect(searchEvents(db, { starts_to: "来月" })).rejects.toBeInstanceOf(BadRequest);
  });
});

describe("一覧画面の「始まる日」入力", () => {
  it("日付入力が出て、選んだ値がフォームに残り、絞り込みが効く", async () => {
    const html = await (await worker.fetch(new Request("http://test.local/?starts_from=2099-02-01"), env)).text();
    expect(html).toContain('id="f-starts-from"');
    expect(html).toContain('value="2099-02-01"');
    expect(html).toContain("2月の展示会");
    expect(html).not.toContain("長期展示会");
  });
});
