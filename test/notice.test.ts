// 申請前のテスト（2027-01-02）で、休廊の告知・クラウドファンディング・P.S.FA の出店が製造業の展示会として出た件
import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { createTestDb } from "../scripts/sqlite-d1";
import { isNotice } from "../src/ingest/notice";
import { classify } from "../src/ingest/classify";
import { storeEvents, loadLookup } from "../src/ingest/store";
import type { SourceRow } from "../src/db";

const genres = (name: string, hints?: string[]) => classify({ name, hints }).genres;

describe("催しではない告知", () => {
  it("休館・休廊・工事のための休止と、クラウドファンディングの呼びかけを告知と読む", () => {
    for (const n of [
      "設備点検のため休廊 日時 2027年2月16日(火)~2月23日(火祝) 詳しくはこちらから",
      "福知山市の文化財保護・保全のためクラウドファンディングを実施します!",
      "【臨時休館】",
      "休館日",
      "年末年始休館のお知らせ",
      "改修工事のため休館します",
      "臨時休館日のお知らせ",
    ])
      expect(isNotice(n), n).toBe(true);
  });
  it("休館や寄附の語を含む催しは告知にしない", () => {
    for (const n of ["閉館記念コンサート", "休館日特別公開 バックヤードツアー", "クラウドファンディング活用セミナー", "ふるさと納税・寄附の使い道を考えるワークショップ", "関西ものづくりワールド2027"])
      expect(isNotice(n), n).toBe(false);
  });
  it("告知は保存しない", async () => {
    const db = createTestDb();
    const s = (await db.prepare("SELECT * FROM sources WHERE id = 's-citycal-higashimatsuyama'").first<SourceRow>())!;
    const day = new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10);
    await storeEvents(db, s, [
      { name: "設備点検のため休館", start: day, end: day, extractor: "html:daylist" },
      { name: "平林寺 除夜の鐘", start: day, end: day, venueName: "平林寺", extractor: "html:daylist" },
    ], s.url, await loadLookup(db));
    const names = (await db.prepare("SELECT name FROM events").all<{ name: string }>()).results.map((r) => r.name);
    expect(names).toEqual(["平林寺 除夜の鐘"]);
  });
});

describe("一般的な語だけでは製造業にしない", () => {
  it("設備・保全・FA・設計が 1 語当たっただけでは展示会にしない", () => {
    expect(genres("P.S.FA(Perfect Suit FActory OUTLET)期間限定オープン")).toEqual([]);
    expect(genres("特定非常災害の被害者の権利利益の保全等を図るための特別措置について")).not.toContain("business.manufacturing");
    expect(genres("おおきくなったかな(身体計測)")).toEqual([]);
    expect(genres("初期設計が、AI活用の広がりを決める|IVRyカスタマーサクセス座談会")).not.toContain("business.manufacturing");
    expect(genres("今だからこそ学び直すDB設計[論理設計編]~第1回 データベース論理設計の全体像~")).not.toContain("business.manufacturing");
    // connpass の副題（catch）に「実験設計」とあるだけのデータサイエンスの勉強会
    expect(genres("AIが作る「そのひと押し」、本当に効く?ECと寄付の実験から", ["勉強会", "行動経済学の実験設計とデータ分析"])).not.toContain("business.manufacturing");
  });
  it("製造業の催しは今までどおり製造業", () => {
    for (const n of [
      "関西ものづくりワールド2027 第29回 設計・製造ソリューション展",
      "切削加工の基礎知識(旋盤編)",
      "パイプ加工技術展-15の専門技術が交差する、唯一無二のパイプ技術特化展-",
      "第152回温度計測部会 温度計測基礎講座",
      "第2回[九州]次世代物流展",
      "【機械加工工場向け】部門ごとの工具情報管理が、作業時間のムダを生んでいませんか?",
    ])
      expect(genres(n), n).toContain("business.manufacturing");
  });
});

describe("マイグレーション 0025", () => {
  let db: D1Database;
  beforeEach(() => {
    db = createTestDb();
  });
  it("既にある告知を観測・変更履歴ごと消し、催しは残す", async () => {
    const ev = (id: string, name: string) =>
      db
        .prepare(
          `INSERT INTO events (id, name, normalized_name, venue_id, start_date, end_date, source_url, fetched_at, created_at, updated_at)
           VALUES (?1, ?2, ?2, NULL, '2027-02-16', '2027-02-23', 'https://example.jp/', 'x', 'x', 'x')`,
        )
        .bind(id, name)
        .run();
    await ev("n1", "設備点検のため休廊 日時 2027年2月16日(火)~2月23日(火祝) 詳しくはこちらから");
    await ev("n2", "福知山市の文化財保護・保全のためクラウドファンディングを実施します!");
    await ev("keep", "クラウドファンディング活用セミナー");
    await db.prepare("INSERT INTO observations (id, source_id, event_id, source_url, extractor, extracted, fetched_at) VALUES ('o1', 's-citycal-higashimatsuyama', 'n1', 'https://example.jp/', 'x', '{}', 'x')").run();
    await db.prepare("INSERT INTO event_changes (id, event_id, change_type, changed_at) VALUES ('c1', 'n1', 'created', 'x')").run();
    await db.exec(readFileSync(new URL("../migrations/0025_drop_notice_events.sql", import.meta.url), "utf8"));
    const ids = (await db.prepare("SELECT id FROM events ORDER BY id").all<{ id: string }>()).results.map((r) => r.id);
    expect(ids).toEqual(["keep"]);
    expect(await db.prepare("SELECT COUNT(*) AS n FROM observations WHERE event_id = 'n1'").first<number>("n")).toBe(0);
    expect(await db.prepare("SELECT COUNT(*) AS n FROM event_changes WHERE event_id = 'n1'").first<number>("n")).toBe(0);
  });
});
