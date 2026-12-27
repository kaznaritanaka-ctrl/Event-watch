import { createTestDb } from "../scripts/sqlite-d1";
import type { Env } from "../src/env";
import type { SourceRow } from "../src/db";
import { crawlSource } from "../src/ingest/crawl";
// STUDIO CMS 公開検索 API（マリンメッセ福岡・福岡国際会議場）の読み取り。
// 日付は「年の無いフリーテキスト」が本体なので、年の推定（曜日照合）まで含めて固定する
import { describe, it, expect } from "vitest";
import { mapStudioEvents, parseStudioDateText } from "../src/ingest/extract/apis";

const REF = "2026-12-28"; // 月曜
const A = "sdl2o80Z"; // マリンメッセA館
const B = "zcqrIhoh"; // マリンメッセB館
const ICC = "lIUXZkl6"; // 福岡国際会議場
const CENTER = "E_9DjhIA"; // 福岡国際センター（対象外）

const sv = (s: string) => ({ stringValue: s });
function ref(uid: string, title: string) {
  return {
    type: "referenceValue",
    document: {
      name: `doc-${uid}`,
      fields: {
        _meta: { mapValue: { fields: { uid: sv(uid) } } },
        default: { mapValue: { fields: { title: sv(title) } } },
      },
    },
  };
}
function doc(name: string, fields: Record<string, unknown>) {
  const typed: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) {
    if (Array.isArray(v)) typed[k] = { arrayValue: { values: v } };
    else if (typeof v === "string") typed[k] = sv(v);
    else typed[k] = v;
  }
  return { document: { name, fields: { default: { mapValue: { fields: typed } } } } };
}
function ev(name: string, facUid: string, facTitle: string, dateText: string, extra: Record<string, unknown> = {}) {
  return doc(name, {
    title: name,
    zu0OnEpi: [ref(facUid, facTitle)],
    VbJVI88s: [ref("monthuid", "2月")],
    tZdl9ryM: [ref("genreuid", "展示会等")],
    RIeOyB9L: dateText,
    TyvtSOey: "https://example.com/event",
    ...extra,
  });
}

describe("parseStudioDateText", () => {
  it("複数日の列挙は初日〜最終日にする（曜日で年を推定）", () => {
    // 2027-02-16 は火曜、2026-02-16 は月曜 → 曜日が合う 2027 年になる
    const d = parseStudioDateText("2.16(火) 10:00～17:00<br>2.17(水) 10:00～17:00<br>2.18(木) 10:00～17:00", REF);
    expect(d).toEqual({ start: "2027-02-16", end: "2027-02-18", startTime: "10:00", endTime: "17:00" });
  });
  it("期間表記（〜）と単日＋開始時刻", () => {
    expect(parseStudioDateText("3.27(土) ～ 3.28(日)<br>", REF)).toEqual({ start: "2027-03-27", end: "2027-03-28", startTime: null, endTime: null });
    expect(parseStudioDateText("3.27(土) 16:00～<br>", REF)).toEqual({ start: "2027-03-27", end: "2027-03-27", startTime: "16:00", endTime: null });
  });
  it("年内の日付はその年（12.30 は 2026 年）", () => {
    // 2026-12-30 は水曜で一致、2027-12-30 は木曜
    expect(parseStudioDateText("12.30(水) 17:00～<br>12.31(木) 16:00～", REF)?.start).toBe("2026-12-30");
  });
  it("ドット欠落（1022(金)）も拾い、曜日が合う年を選ぶ", () => {
    // 2026-10-22 は木曜、2027-10-22 は金曜 → 2027 年
    expect(parseStudioDateText("1022(金) 18:30～<br>", REF)).toEqual({ start: "2027-10-22", end: "2027-10-22", startTime: "18:30", endTime: null });
  });
  it("日付が読めなければ null", () => {
    expect(parseStudioDateText("未定", REF)).toBeNull();
    expect(parseStudioDateText("", REF)).toBeNull();
  });
});

describe("mapStudioEvents", () => {
  it("施設 UID で振り分け、A館・B館はホールに入る", () => {
    const json = [
      ev("AI・DX総合展 2027 冬 福岡", A, "マリンメッセA館", "2.16(火) 10:00～17:00<br>2.18(木) 10:00～17:00"),
      ev("B館の催し", B, "マリンメッセB館", "1.15(金) ～1.16(土)"),
      ev("対象外の施設", CENTER, "福岡国際センター", "1.15(金)"),
    ];
    const out = mapStudioEvents(json, { facilityUids: [A, B], refDate: REF });
    expect(out).toHaveLength(3);
    expect(out[0]).toMatchObject({ name: "AI・DX総合展 2027 冬 福岡", start: "2027-02-16", end: "2027-02-16", hall: "マリンメッセA館", url: "https://example.com/event", extractor: "studio-api", externalId: "studio:AI・DX総合展 2027 冬 福岡" });
    expect(out[0].hints).toEqual(["展示会等"]);
    expect(out[1].start).toBe("2027-02-18");
    expect(out[2].hall).toBe("マリンメッセB館");
  });
  it("単一施設のソースではホールに入れない", () => {
    const out = mapStudioEvents([ev("学会", ICC, "福岡国際会議場", "3.27(土) 16:00～")], { facilityUids: [ICC], refDate: REF });
    expect(out).toHaveLength(1);
    expect(out[0].hall).toBeUndefined();
    expect(out[0].start).toBe("2027-03-27");
  });
  it("壊れた入力は黙って読み飛ばす", () => {
    expect(mapStudioEvents(null, { facilityUids: [A], refDate: REF })).toEqual([]);
    expect(mapStudioEvents([doc("x", { zu0OnEpi: [ref(A, "マリンメッセA館")] })], { facilityUids: [A], refDate: REF })).toEqual([]);
    expect(mapStudioEvents([ev("日付なし", A, "マリンメッセA館", "未定")], { facilityUids: [A], refDate: REF })).toEqual([]);
  });
});
it("年付き・実在日・年越しを検証する", () => {
  expect(parseStudioDateText("2027.02.16(火)", REF)?.start).toBe("2027-02-16");
  expect(parseStudioDateText("2.30(火)", REF)).toBeNull();
  expect(parseStudioDateText("2027.02.29", REF)).toBeNull();
  expect(parseStudioDateText("2028.02.29", REF)?.start).toBe("2028-02-29");
  expect(parseStudioDateText("12.31(木)〜1.2(土)", REF)?.end).toBe("2027-01-02");
});

it("途中の HTTP 失敗では前回の収集結果を更新しない", async () => {
  const db = createTestDb();
  const id = "s-marinemesse-fukuoka";
  const read = async () => (await db.prepare("SELECT * FROM sources WHERE id=?1").bind(id).first<SourceRow>())!;
  const src = await read();
  let calls = 0;
  const result = await crawlSource({ DB: db, CONTACT_URL: "https://example.org" } as Env, src, {
    budget: { remaining: 20 }, sleep: async () => {}, allowPartial: true,
    fetchFn: async input => {
      const url = String(input);
      if (url.includes("robots.txt")) return new Response("User-agent: *\nAllow: /");
      if (++calls > 1) return new Response("", { status: 500 });
      return Response.json(Array.from({length:500}, (_, i) => ({document: { name: String(i) }})));
    },
  });
  expect(result.httpStatus).toBe(500);
  expect(result.outcome).toBe("error");
  const saved = await read();
  expect(saved.content_hash).toBe(src.content_hash);
  expect(saved.last_count).toBe(src.last_count);
});
