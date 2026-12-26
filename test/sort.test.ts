// 並び順（sort=start / ending）。
// 外部利用者フィードバック（2026-12-26、西さん・大橋さん）: 既定の開始日順では
// 開始日の古い長期開催・連続講座が上位に居座り、「これから始まるもの」も
// 「もうすぐ終わるもの」も探しにくい。終了日が近い順（ending）を選べるようにした。
// 既定は互換のため開始日順のまま変えない。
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

const ordered = async (p: Record<string, string>) =>
  (await searchEvents(db, { attendance_mode: "all", ...p })).items.map((e) => e.name);

describe("sort（並び順）", () => {
  it("既定は開始日順（長期展示会が先頭に来る）", async () => {
    expect(await ordered({})).toEqual(["長期展示会", "2月の展示会", "4月の展示会"]);
    expect(await ordered({ sort: "start" })).toEqual(["長期展示会", "2月の展示会", "4月の展示会"]);
  });

  it("sort=ending は終了日が近い順になり、長期展示会が沈む", async () => {
    expect(await ordered({ sort: "ending" })).toEqual(["2月の展示会", "長期展示会", "4月の展示会"]);
  });

  it("sort=ending でも cursor で次ページへ進める", async () => {
    const page1 = await searchEvents(db, { attendance_mode: "all", sort: "ending", limit: "2" });
    expect(page1.items.map((e) => e.name)).toEqual(["2月の展示会", "長期展示会"]);
    expect(page1.next_cursor).toBeTruthy();
    const page2 = await searchEvents(db, { attendance_mode: "all", sort: "ending", limit: "2", cursor: page1.next_cursor! });
    expect(page2.items.map((e) => e.name)).toEqual(["4月の展示会"]);
    expect(page2.next_cursor).toBeNull();
  });

  it("並び順の違う cursor は invalid cursor として弾く", async () => {
    const page1 = await searchEvents(db, { attendance_mode: "all", limit: "2" });
    await expect(searchEvents(db, { attendance_mode: "all", sort: "ending", cursor: page1.next_cursor! })).rejects.toBeInstanceOf(BadRequest);
  });

  it("不正な sort は BadRequest", async () => {
    await expect(searchEvents(db, { sort: "popular" })).rejects.toBeInstanceOf(BadRequest);
  });
});

describe("一覧画面の並び替え", () => {
  it("並びの選択が出て、選んだ値が残る", async () => {
    const html = await (await worker.fetch(new Request("http://test.local/?sort=ending"), env)).text();
    expect(html).toContain('id="f-sort"');
    expect(html).toContain("終了が近い順");
    expect(html).toContain('value="ending" selected');
  });
});

describe("一覧画面の見出し（終了が近い順）", () => {
  it("sort=ending では終了月でまとめ、終了日順の並びを開始月で組み直さない", async () => {
    const html = await (await worker.fetch(new Request("http://test.local/?sort=ending"), env)).text();
    // 2月の展示会（2/12 終了）→ 長期展示会（3/31 終了）→ 4月の展示会 の順に、終了月の見出しの下に並ぶ
    const pos = (s: string) => html.indexOf(s);
    expect(pos("2099年2月に終了")).toBeGreaterThan(-1);
    expect(pos("2099年3月に終了")).toBeGreaterThan(pos("2099年2月に終了"));
    expect(pos("2099年4月に終了")).toBeGreaterThan(pos("2099年3月に終了"));
    expect(pos("2月の展示会")).toBeLessThan(pos("長期展示会"));
    expect(pos("長期展示会")).toBeLessThan(pos("4月の展示会"));
    expect(html).not.toContain("2099年1月");
  });

  it("sort=start では今までどおり開始月でまとめる", async () => {
    const html = await (await worker.fetch(new Request("http://test.local/?sort=start"), env)).text();
    expect(html).toContain("<h2>2099年1月</h2>");
    expect(html).not.toContain("月に終了</h2>");
    expect(html).toContain('value="start" selected');
  });

  it("一覧の既定（?sort なし）は終了が近い順", async () => {
    const html = await (await worker.fetch(new Request("http://test.local/"), env)).text();
    expect(html).toContain('value="ending" selected');
    expect(html).toContain("2099年2月に終了");
    expect(html.indexOf("2月の展示会")).toBeLessThan(html.indexOf("長期展示会"));
  });

  it("API の既定は開始日順のまま", async () => {
    const r = await (await worker.fetch(new Request("http://test.local/v1/events?attendance_mode=all"), env)).json<any>();
    expect(r.items.map((e: any) => e.name)).toEqual(["長期展示会", "2月の展示会", "4月の展示会"]);
  });

  it("埋め込みの「すべて見る」は開始日順を引き継ぐ", async () => {
    const html = await (await worker.fetch(new Request("http://test.local/embed/?limit=1"), env)).text();
    expect(html).toMatch(/すべて見る/);
    expect(html).toContain("sort=start");
  });
});
