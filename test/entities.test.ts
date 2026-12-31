// 名前に HTML の文字参照（&amp; や &#8217; など）が残る問題（#92 の確認で見つけた）
import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { createTestDb } from "../scripts/sqlite-d1";
import { storeEvents, loadLookup } from "../src/ingest/store";
import { cleanText, decodeEntities } from "../src/lib/text";
import type { SourceRow } from "../src/db";

let db: D1Database;
const src = async (id: string) => (await db.prepare("SELECT * FROM sources WHERE id = ?1").bind(id).first<SourceRow>())!;
const row = (id: string) => db.prepare("SELECT name, normalized_name, sequence FROM events WHERE id = ?1").bind(id).first<{ name: string; normalized_name: string; sequence: number }>();

beforeEach(() => {
  db = createTestDb();
});

describe("文字参照を戻す", () => {
  it("名前付き・10 進・16 進の参照と、二重に符号化されたものを戻す", () => {
    expect(decodeEntities("AAA LIVE &amp; TALK")).toBe("AAA LIVE & TALK");
    expect(decodeEntities("ONE N&#8217; ONLY")).toBe("ONE N’ ONLY");
    expect(decodeEntities("KAZ &#x201C;TRIP&#x201D;")).toBe("KAZ “TRIP”");
    expect(decodeEntities("&amp;TEAM &amp;#8216;Mark on You&amp;#8217;")).toBe("&TEAM ‘Mark on You’");
  });

  it("知らない参照や範囲外の番号、参照でない & はそのまま残す", () => {
    expect(decodeEntities("Q&A と R&D")).toBe("Q&A と R&D");
    expect(decodeEntities("&foo; &#0; &#xD800;")).toBe("&foo; &#0; &#xD800;");
  });

  it("cleanText は文字参照を戻してから空白を詰める", () => {
    expect(cleanText("The Duo (Joshua Breakstone &amp; Phillip Strange)")).toBe("The Duo (Joshua Breakstone & Phillip Strange)");
    expect(cleanText("A&nbsp;&nbsp;B")).toBe("A B");
  });
});

describe("保存済みの行を直す", () => {
  async function insert(id: string, name: string, nn: string) {
    await db
      .prepare(
        `INSERT INTO events (id, name, normalized_name, venue_id, pref_code, start_date, end_date, url, source_url, fetched_at, confidence, created_at, updated_at)
         VALUES (?1, ?2, ?3, 'v-gco', '27', '2099-02-21', '2099-02-21', 'https://www.yumebanchi.jp/event/56097/', 'https://www.gco.co.jp/event/', '2026-12-20T00:00:00Z', 0.8, '2026-12-20T00:00:00Z', '2026-12-20T00:00:00Z')`,
      )
      .bind(id, name, nn)
      .run();
    await db
      .prepare("INSERT INTO observations (id, source_id, event_id, source_url, extractor, extracted, fetched_at) VALUES (?1, 's-gco-calendar', ?2, 'https://www.gco.co.jp/event/', 'html:blocks', '{}', '2026-12-20T00:00:00Z')")
      .bind(`ob-${id}`, id)
      .run();
  }
  const raw = { name: "AAA LIVE & TALK 全国ツアー2099", start: "2099-02-21", end: "2099-02-21", url: "https://www.yumebanchi.jp/event/56097/", extractor: "html:blocks" };

  it("再巡回で、文字参照の残った名前を読み直した名前に直す", async () => {
    await insert("aaa", "AAA LIVE &amp; TALK 全国ツアー2099", "aaaliveamptalk全国ツアー");
    const gco = await src("s-gco-calendar");
    await storeEvents(db, gco, [raw], gco.url, await loadLookup(db));
    const r = (await row("aaa"))!;
    expect(r.name).toBe("AAA LIVE & TALK 全国ツアー2099");
    expect(r.normalized_name).not.toContain("amp");
    expect(r.sequence).toBe(1);
    expect((await db.prepare("SELECT COUNT(*) AS n FROM events").first<number>("n"))).toBe(1);
  });

  it("マイグレーションで名前を直し、正規化名は次の巡回で合わせる", async () => {
    await insert("aaa", "AAA LIVE &amp; TALK 全国ツアー2099", "aaaliveamptalk全国ツアー");
    await insert("one", "ONE N&#8217; ONLY「Merry XmaSWAG」", "onen8217onlymerryxmaswag");
    await db.prepare("UPDATE events SET hall = 'A &amp; B' WHERE id = 'aaa'").run();
    await insert("other", "Q&A; 2099", "qa");
    const sql = readFileSync(new URL("../migrations/0024_decode_entities.sql", import.meta.url), "utf8");
    await db.exec(sql);
    await db.exec(sql);
    expect((await row("other"))!.sequence).toBe(0);
    expect(await db.prepare("SELECT COUNT(*) AS n FROM event_changes").first("n")).toBe(2);
    expect(await db.prepare("SELECT fields FROM event_changes WHERE event_id='aaa'").first("fields")).toBe('["name","hall"]');
    expect(await db.prepare("SELECT hall FROM event_versions WHERE event_id='aaa'").first("hall")).toBe("A & B");
    expect((await row("aaa"))!.name).toBe("AAA LIVE & TALK 全国ツアー2099");
    expect((await row("one"))!.name).toBe("ONE N’ ONLY「Merry XmaSWAG」");
    const gco = await src("s-gco-calendar");
    await storeEvents(db, gco, [raw], gco.url, await loadLookup(db));
    const r = (await row("aaa"))!;
    expect(r.normalized_name).not.toContain("amp");
    // 名前は変わっていないので、変更の通知（sequence）は増やさない
    expect(r.sequence).toBe(1);
  });
});
