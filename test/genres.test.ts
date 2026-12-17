// ジャンルの大分類・小分類（2026-12-17 見直し）
import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb } from "../scripts/sqlite-d1";
import { classify, GENRES, GENRE_VERSION } from "../src/ingest/classify";
import { resolveGenres } from "../src/api/search";
import { storeEvents, loadLookup } from "../src/ingest/store";
import { reclassifyStale } from "../src/ingest/reclassify";
import type { SourceRow } from "../src/db";

const tops = (name: string, extra: Parameters<typeof classify>[0] = { name }) => classify({ ...extra, name }).genres;

describe("分類体系", () => {
  it("大分類 10・小分類 42 で、小分類の親はすべて大分類", () => {
    const top = GENRES.filter((g) => !g.parent_id);
    const sub = GENRES.filter((g) => g.parent_id);
    expect(top.map((g) => g.id)).toEqual(["business", "academic", "tech", "art", "music", "popculture", "sports", "festival", "food", "lifestyle"]);
    expect(sub).toHaveLength(42);
    for (const g of sub) expect(top.some((t) => t.id === g.parent_id)).toBe(true);
  });

  it("旧名・別名でも検索できる（API の互換）", () => {
    expect(resolveGenres("ビジネス・展示会")).toContain("business.it-dx");
    expect(resolveGenres("アート・展覧会")).toContain("art.science");
    expect(resolveGenres("Pop Culture")).toContain("popculture.transport");
    expect(resolveGenres("祭り・季節行事")).toEqual(["festival", "festival.matsuri", "festival.shrine", "festival.seasonal"]);
  });
});

describe("新しい小分類", () => {
  it("寺社行事・季節行事・祭り", () => {
    expect(tops("伏見稲荷大社 初詣")).toEqual(["festival", "festival.shrine"]);
    expect(tops("知立ドリームイルミネーション2026")).toEqual(["festival", "festival.seasonal"]);
    expect(tops("新春!青梅だるま市")).toEqual(["festival", "festival.matsuri"]);
  });
  it("音楽・舞台の小分類", () => {
    expect(tops("米津玄師 2026 TOUR / GHOST")).toEqual(["music", "music.live"]);
    expect(tops("関西大学応援団吹奏楽部 第65回定期演奏会")).toEqual(["music", "music.classical"]);
  });
  it("暮らし・体験の小分類", () => {
    expect(tops("如是公民館 12・1月おはなし会")).toEqual(["lifestyle", "lifestyle.kids"]);
    expect(tops("クリンピア前島 冬休み短期水泳教室")).toContain("sports.participate");
  });
  it("鉄道・乗り物は趣味・ポップカルチャー", () => {
    expect(tops("鉄道フェスタ in 車両基地")).toEqual(["popculture", "popculture.transport"]);
  });
  it("業界名だけ（健康・福祉・自動車）では展示会にしない", () => {
    expect(tops("今ならおトク!環境にやさしい次世代自動車レンタカーで滋賀を旅しよう!")).not.toContain("business");
    expect(tops("障がい者福祉センター事業 手話講習会基礎コース(夜の部)")).toEqual(["lifestyle", "lifestyle.class"]);
    expect(tops("スマート工場EXPO")).toContain("business.manufacturing");
    expect(tops("国際ロボット展")).toEqual(["business", "business.robotics"]);
  });
  it("「データサイエンス」を科学館の展示にしない", () => {
    expect(tops("データサイエンススクール132")).not.toContain("art.science");
  });
  it("科学館は展覧会・ミュージアムの科学・自然史（会場の既定）", () => {
    expect(classify({ name: "冬の特別展", venueGenres: ["art", "art.science"] }).genres).toEqual(["art", "art.science"]);
    expect(classify({ name: "ナイトミュージアム", venueGenres: ["art", "art.science"] }).genres).toEqual(["art", "art.science"]);
  });
  it("集約サイトの分類できない催しは暮らし・体験", () => {
    expect(classify({ name: "心ほっこり、つながりの場 つどい", fallbackGenres: ["lifestyle"] }).genres).toEqual(["lifestyle"]);
    expect(classify({ name: "Evanescence", venueGenres: ["music"], fallbackGenres: ["lifestyle"] }).genres).toEqual(["music"]);
  });
});

describe("保存済みイベントの分類し直し", () => {
  let db: D1Database;
  beforeEach(() => {
    db = createTestDb();
  });
  it("版の違うイベントだけを新しい辞書で上書きし、終われば何もしない", async () => {
    const s = (await db.prepare("SELECT * FROM sources WHERE id = 's-citycal-higashimatsuyama'").first<SourceRow>())!;
    const day = new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10);
    await storeEvents(db, s, [{ name: "平林寺 除夜の鐘", start: day, end: day, venueName: "平林寺", extractor: "html:daylist" }], s.url, await loadLookup(db));
    const row = async () => (await db.prepare("SELECT genres, genre_version FROM events").first<{ genres: string; genre_version: string }>())!;
    expect((await row()).genre_version).toBe(GENRE_VERSION);
    // 古い版の誤分類を再現する
    await db.prepare(`UPDATE events SET genres = '["business","business.automotive"]', genre_version = 'old'`).run();
    expect(await reclassifyStale(db ? { DB: db } : (null as any), 10)).toMatchObject({ processed: 1, changed: 1, remaining: false });
    expect(JSON.parse((await row()).genres)).toEqual(["festival", "festival.shrine"]);
    expect(await reclassifyStale({ DB: db }, 10)).toMatchObject({ processed: 0 });
  });
});
