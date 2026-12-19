// 同じイベントが別 ID で増える問題（Issue 80）と、エリア検索にオンラインの催しが混ざる問題（Issue 81）
import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { createTestDb } from "../scripts/sqlite-d1";
import worker from "../src/index";
import { storeEvents, loadLookup } from "../src/ingest/store";
import { searchEvents, getEvent, BadRequest, keywordPatterns, LIKE_PATTERN_MAX_BYTES } from "../src/api/search";
import type { SourceRow } from "../src/db";
import type { Env } from "../src/env";

let db: D1Database;
const src = async (id: string) => (await db.prepare("SELECT * FROM sources WHERE id = ?1").bind(id).first<SourceRow>())!;
const count = async (like: string) => (await db.prepare("SELECT COUNT(*) AS n FROM events WHERE name LIKE ?1").bind(like).first<number>("n"))!;

/** 同じ日に会場無し・オンラインの催しを n 件入れる（以前の重複判定は候補を 200 件で打ち切っていた） */
async function noise(day: string, n: number, mode = "online") {
  for (let i = 0; i < n; i++) {
    await db
      .prepare(
        `INSERT INTO events (id, name, normalized_name, attendance_mode, start_date, end_date, source_url, fetched_at, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?5, 'https://example.jp/', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`,
      )
      .bind(`noise${i}`, `ウェビナー${i}号`, `ウェビナー${i}号`, mode, day)
      .run();
  }
}

beforeEach(() => {
  db = createTestDb();
});

describe("重複の判定（Issue 80）", () => {
  it("同じ日に会場無しの催しが数百件あっても、同じソースの再巡回で別 ID を作らない", async () => {
    await noise("2099-12-23", 300);
    const dk = await src("s-doorkeeper-kansai");
    const raw = { name: "AIエージェントは、なぜ期待ほど普及していないのか?", start: "2099-12-23", end: "2099-12-23", attendanceMode: "online" as const, url: "https://majisemi-technology.doorkeeper.jp/events/200807", extractor: "doorkeeper" };
    for (let i = 0; i < 3; i++) await storeEvents(db, dk, [raw], dk.url, await loadLookup(db));
    expect(await count("AIエージェントは%")).toBe(1);
  });

  it("会場と学会の一覧で名前の書き方が違っても 1 件にまとまり、別のサイトの確認で照合度が上がる", async () => {
    await noise("2099-01-12", 300, "offline");
    const gco = await src("s-gco-calendar");
    const jsap = await src("s-jsap-calendar");
    await storeEvents(db, gco, [{ name: "第65回セラミックス基礎科学討論会(日本セラミックス協会)", start: "2099-01-12", end: "2099-01-13", url: "https://award-con.com/kiso65/", extractor: "html:blocks" }], gco.url, await loadLookup(db));
    await storeEvents(db, jsap, [{ name: "第65回セラミックス基礎科学討論会", start: "2099-01-12", end: "2099-01-13", venueName: "グランキューブ大阪", url: "https://basic-science-symposium.award-con.com/congress/6/", extractor: "html:selectors" }], jsap.url, await loadLookup(db));
    await storeEvents(db, gco, [{ name: "第65回セラミックス基礎科学討論会(日本セラミックス協会)", start: "2099-01-12", end: "2099-01-13", url: "https://award-con.com/kiso65/", extractor: "html:blocks" }], gco.url, await loadLookup(db));
    expect(await count("%セラミックス基礎科学討論会%")).toBe(1);
    const e = await db.prepare("SELECT confidence FROM events WHERE name LIKE '%セラミックス%'").first<number>("confidence");
    expect(e).toBeGreaterThanOrEqual(0.9);
  });

  it("既にできた重複はマイグレーションでまとめ、古い ID でも引ける", async () => {
    const ins = (id: string, name: string, nn: string, venue: string | null, created: string, conf: number) =>
      db
        .prepare(
          `INSERT INTO events (id, name, normalized_name, venue_id, pref_code, start_date, end_date, url, source_url, fetched_at, confidence, created_at, updated_at)
           VALUES (?1, ?2, ?3, ?4, '27', '2099-01-12', '2099-01-13', NULL, 'https://example.jp/', ?5, ?6, ?5, ?5)`,
        )
        .bind(id, name, nn, venue, created, conf)
        .run();
    await ins("keep", "第65回セラミックス基礎科学討論会", "セラミックス基礎科学討論会", "v-gco", "2026-12-14T00:00:00Z", 0.83);
    await ins("dup1", "第65回セラミックス基礎科学討論会", "セラミックス基礎科学討論会", "v-gco", "2026-12-16T00:00:00Z", 0.83);
    await ins("dup2", "第65回セラミックス基礎科学討論会(日本セラミックス協会)", "セラミックス基礎科学討論会日本セラミックス協会", "v-gco", "2026-12-17T00:00:00Z", 0.95);
    // 同じ日・同じ名前でも別の会場の催しはまとめない
    await ins("other", "第65回セラミックス基礎科学討論会", "セラミックス基礎科学討論会", "v-intex-osaka", "2026-12-15T00:00:00Z", 0.7);
    for (const [id, s] of [["keep", "s-jsap-calendar"], ["dup1", "s-jsap-calendar"], ["dup2", "s-gco-calendar"]]) {
      await db
        .prepare("INSERT INTO observations (id, source_id, event_id, source_url, extractor, extracted, fetched_at) VALUES (?1, ?2, ?3, 'https://example.jp/', 'x', '{}', '2026-12-18T00:00:00Z')")
        .bind(`ob-${id}`, s, id)
        .run();
    }
    await db.exec(readFileSync(new URL("../migrations/0014_merge_duplicate_events.sql", import.meta.url), "utf8"));
    const ids = (await db.prepare("SELECT id FROM events WHERE name LIKE '%セラミックス%' ORDER BY id").all<{ id: string }>()).results.map((r) => r.id);
    expect(ids).toEqual(["keep", "other"]);
    const obs = (await db.prepare("SELECT source_id FROM observations WHERE event_id = 'keep' ORDER BY source_id").all<{ source_id: string }>()).results.map((r) => r.source_id);
    expect(obs).toEqual(["s-gco-calendar", "s-jsap-calendar"]);
    expect((await getEvent(db, "dup2"))?.id).toBe("keep");
    expect((await getEvent(db, "keep"))?.confidence).toBe(0.95);
  });
});

describe("開催形態の絞り込み（Issue 81）", () => {
  async function seed() {
    const dk = await src("s-doorkeeper-kansai");
    const gco = await src("s-gco-calendar");
    await storeEvents(db, dk, [{ name: "関西からも見られるウェビナー", start: "2099-05-01", end: "2099-05-01", attendanceMode: "online", url: "https://example.doorkeeper.jp/events/1", extractor: "doorkeeper" }], dk.url, await loadLookup(db));
    await storeEvents(db, gco, [{ name: "大阪で開く国際会議", start: "2099-05-01", end: "2099-05-02", extractor: "html:blocks" }], gco.url, await loadLookup(db));
    await storeEvents(db, gco, [{ name: "現地とオンライン併用の講演会", start: "2099-05-01", end: "2099-05-01", attendanceMode: "mixed", extractor: "html:blocks" }], gco.url, await loadLookup(db));
  }
  const names = async (p: Record<string, string>) => (await searchEvents(db, { from: "2099-01-01", ...p })).items.map((e) => e.name).sort();

  it("エリアを指定したときの既定は現地開催（ハイブリッドを含む）だけ", async () => {
    await seed();
    expect(await names({ area: "関西" })).toEqual(["大阪で開く国際会議", "現地とオンライン併用の講演会"]);
    expect(await names({ pref: "27" })).toEqual(["大阪で開く国際会議", "現地とオンライン併用の講演会"]);
  });

  it("attendance_mode でオンラインも選べる。エリアを指定しなければ従来どおり全部", async () => {
    await seed();
    expect(await names({ area: "関西", attendance_mode: "all" })).toHaveLength(3);
    expect(await names({ area: "関西", attendance_mode: "online" })).toEqual(["関西からも見られるウェビナー"]);
    expect(await names({ area: "関西", attendance_mode: "offline" })).toEqual(["大阪で開く国際会議"]);
    expect(await names({ attendance_mode: "in_person" })).toHaveLength(2);
    expect(await names({})).toHaveLength(3);
    await expect(searchEvents(db, { attendance_mode: "virtual" })).rejects.toBeInstanceOf(BadRequest);
  });

  it("REST API でも使える", async () => {
    await seed();
    const env = { DB: db, PUBLIC_BASE_URL: "https://expograph.example", CONTACT_URL: "https://expograph.example/about" } as Env;
    const r = (await (await worker.fetch(new Request("http://test.local/v1/events?area=jp-kansai&from=2099-01-01"), env)).json()) as any;
    expect(r.items.map((e: any) => e.attendance_mode).sort()).toEqual(["mixed", "offline"]);
  });

  it("人向けの一覧: 「オンライン開催を含む」は既定でオフ、?online=1 でオンラインも出る", async () => {
    await seed();
    const env = { DB: db, PUBLIC_BASE_URL: "https://expograph.example", CONTACT_URL: "https://expograph.example/about" } as Env;
    const page = async (qs: string) => (await worker.fetch(new Request("http://test.local/" + qs), env)).text();
    const off = await page("?from=2099-01-01");
    expect(off).toContain('id="f-online"');
    expect(off).not.toMatch(/id="f-online"[^>]*checked/);
    expect(off).toContain("大阪で開く国際会議");
    expect(off).not.toContain("関西からも見られるウェビナー");
    const on = await page("?from=2099-01-01&online=1");
    expect(on).toMatch(/id="f-online"[^>]*checked/);
    expect(on).toContain("関西からも見られるウェビナー");
    expect(on).toContain('data-mode="online"');
  });
});

describe("取り残された重複（Issue 84）", () => {
  const title = "第455回講習会「ものづくり×フィジカルAIの基礎・産業応用・展望 ~ オートメーションから知能化,そしてフィジカルAIへ ~ 」";
  const url = "https://www.jspe.or.jp/custom-event/event-17731/";
  /** 以前の判定漏れでできた 2 件。正規化名は当時の名前のままで食い違っている */
  async function leftovers() {
    const ins = (id: string, nn: string, org: string | null, created: string, conf: number) =>
      db
        .prepare(
          `INSERT INTO events (id, name, normalized_name, attendance_mode, organizer_name, start_date, end_date, url, source_url, fetched_at, confidence, created_at, updated_at)
           VALUES (?1, ?2, ?3, 'online', ?4, '2099-12-08', '2099-12-25', ?5, 'https://www.jsap.or.jp/meetings', ?6, ?7, ?6, ?6)`,
        )
        .bind(id, title, nn, org, url, created, conf)
        .run();
    await ins("r4p9v9wjgqn3ct9t", "講習会ものづくりフィジカルaiの基礎産業応用展望", "公益社団法人精密工学会", "2026-12-10T00:00:00Z", 0.97);
    await ins("01M9ZTE3CSDYS5TE5XTPVZKJ3W", "講習会ものづくりフィジカルaiの基礎産業応用展望オートメーションから知能化そしてフィジカルaiへ", null, "2026-12-16T00:00:00Z", 0.78);
    await db
      .prepare("INSERT INTO observations (id, source_id, event_id, source_url, extractor, extracted, fetched_at) VALUES ('ob-x', 's-jsap-calendar', '01M9ZTE3CSDYS5TE5XTPVZKJ3W', 'https://www.jsap.or.jp/meetings', 'x', '{}', '2026-12-16T00:00:00Z')")
      .run();
  }
  const ids = async () => (await db.prepare("SELECT id FROM events WHERE name LIKE '%フィジカルAI%' ORDER BY id").all<{ id: string }>()).results.map((r) => r.id);

  it("次の巡回で候補に並んだら、取り残された方を先にできた方へまとめる", async () => {
    await leftovers();
    const jsap = await src("s-jsap-calendar");
    await storeEvents(db, jsap, [{ name: title, start: "2099-12-08", end: "2099-12-25", attendanceMode: "online", url, extractor: "html:selectors" }], jsap.url, await loadLookup(db));
    expect(await ids()).toEqual(["r4p9v9wjgqn3ct9t"]);
    expect((await getEvent(db, "01M9ZTE3CSDYS5TE5XTPVZKJ3W"))?.id).toBe("r4p9v9wjgqn3ct9t");
    const obs = await db.prepare("SELECT COUNT(*) AS n FROM observations WHERE event_id = 'r4p9v9wjgqn3ct9t' AND source_id = 's-jsap-calendar'").first<number>("n");
    expect(obs).toBe(1);
  });

  it("既にあるものはマイグレーション 0015 でまとめる。別の府県の同名の催しはまとめない", async () => {
    await leftovers();
    await db
      .prepare(
        `INSERT INTO events (id, name, normalized_name, pref_code, start_date, end_date, source_url, fetched_at, created_at, updated_at)
         VALUES ('a', 'クリスマスコンサート', 'クリスマスコンサート', '27', '2099-12-24', '2099-12-24', 'x', 'x', '2026-12-01', 'x'),
                ('b', 'クリスマスコンサート', 'くりすますこんさーと', '13', '2099-12-24', '2099-12-24', 'x', 'x', '2026-12-02', 'x')`,
      )
      .run();
    await db.exec(readFileSync(new URL("../migrations/0015_merge_remaining_duplicates.sql", import.meta.url), "utf8"));
    expect(await ids()).toEqual(["r4p9v9wjgqn3ct9t"]);
    expect((await getEvent(db, "01M9ZTE3CSDYS5TE5XTPVZKJ3W"))?.id).toBe("r4p9v9wjgqn3ct9t");
    expect((await db.prepare("SELECT COUNT(*) AS n FROM events WHERE id IN ('a', 'b')").first<number>("n"))).toBe(2);
  });
});

describe("長いキーワード（Issue 85）", () => {
  it("LIKE のパターンは D1 の上限（50 バイト）を超えないよう分ける", () => {
    const pats = keywordPatterns("AIエージェントは、なぜ期待ほど普及していないのか？");
    expect(pats.length).toBeGreaterThan(1);
    for (const p of pats) expect(new TextEncoder().encode(p).length).toBeLessThanOrEqual(LIKE_PATTERN_MAX_BYTES);
    expect(pats.map((p) => p.slice(1, -1)).join("")).toBe("AIエージェントは、なぜ期待ほど普及していないのか?");
    expect(keywordPatterns("大阪 展示会")).toEqual(["%大阪%", "%展示会%"]);
  });

  it("イベント名をそのまま検索語にしても見つかる", async () => {
    const dk = await src("s-doorkeeper-kansai");
    const name = "AIエージェントは、なぜ期待ほど普及していないのか? 〜導入の実態と普及を阻む壁、業務自動化の次の一手〜";
    await storeEvents(db, dk, [{ name, start: "2099-12-23", end: "2099-12-23", attendanceMode: "online", url: "https://example.doorkeeper.jp/events/1", extractor: "doorkeeper" }], dk.url, await loadLookup(db));
    const r = await searchEvents(db, { from: "2099-01-01", q: "AIエージェントは、なぜ期待ほど普及していないのか？", attendance_mode: "all" });
    expect(r.items.map((e) => e.name)).toEqual([name]);
  });
});
