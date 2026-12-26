// LLM 抽出の試作（指示文・出力の検証・採点）。モデルは呼ばない
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { buildMessages, parseModelJson, trimPageText, validateEvents, neuronsFor } from "../src/ingest/llm/extract";
import { scoreEvents, type GoldEvent } from "../src/ingest/llm/score";

const dir = new URL("./fixtures/llm/", import.meta.url);
const cases = JSON.parse(readFileSync(new URL("cases.json", dir), "utf8")).cases as { id: string; text: string; gold: string; refDate: string; sourceUrl: string; venueName: string }[];
const load = (c: (typeof cases)[number]) => ({
  text: readFileSync(new URL(c.text, dir), "utf8"),
  gold: JSON.parse(readFileSync(new URL(c.gold, dir), "utf8")) as (GoldEvent & { date_text: string; note?: string })[],
});

describe("ページの文字の下ごしらえ", () => {
  it("メニューと読み込みボタンを落とし、一覧の部分だけを残す", () => {
    const { text } = load(cases[0]);
    const t = trimPageText(text);
    expect(t.length).toBeLessThan(text.length);
    expect(t).not.toMatch(/交通アクセス|keyboard_backspace|^launch$/m);
    expect(t).toContain("第2回［九州］次世代物流展");
    expect(t).toContain("SUPER BEAVER");
  });

  it("指示文に基準日と曜日、会場名を入れる", () => {
    const m = buildMessages("x", { refDate: "2026-12-26", venueName: "マリンメッセ福岡A館" });
    expect(m[1].content).toContain("2026-12-26（土）");
    expect(m[1].content).toContain("マリンメッセ福岡A館");
    expect(m[0].content).toContain("終了日を落とさない");
  });
});

describe("モデルの返事の読み取り", () => {
  it("囲み・前置き・<think> を除いて JSON を取り出す", () => {
    expect(parseModelJson('はい。\n```json\n{"events":[]}\n```')).toEqual({ events: [] });
    expect(parseModelJson('<think>考える {x}</think>{"events":[{"name":"a"}]}')).toEqual({ events: [{ name: "a" }] });
    expect(parseModelJson({ events: [] })).toEqual({ events: [] });
    expect(parseModelJson("JSON ではない")).toBeNull();
  });

  it("日付の誤り・終了日の欠け・年の取り違え・重複は採らない", () => {
    const v = validateEvents(
      {
        events: [
          { name: "ビューティーワールド 福岡", start_date: "2027-02-08", end_date: "2027-02-10", date_text: "2.8〜2.10", category: "展示会等", audience: "関係者", organizer: "メッセフランクフルト ジャパン株式会社" },
          { name: "ビューティーワールド 福岡", start_date: "2027-02-08", end_date: "2027-02-10", date_text: "" },
          { name: "終了日なし", start_date: "2027-02-08", end_date: "", date_text: "" },
          { name: "逆さま", start_date: "2027-02-10", end_date: "2027-02-08", date_text: "" },
          { name: "実在しない日", start_date: "2027-02-30", end_date: "2027-02-30", date_text: "" },
          { name: "去年の年", start_date: "2025-12-12", end_date: "2025-12-12", date_text: "" },
          { name: "遠すぎる", start_date: "2030-01-01", end_date: "2030-01-01", date_text: "" },
        ],
      },
      { refDate: "2026-12-26", sourceUrl: "https://www.marinemesse.or.jp/messe/event/" },
    );
    expect(v.events).toHaveLength(1);
    expect(v.events[0]).toMatchObject({ name: "ビューティーワールド 福岡", start: "2027-02-08", end: "2027-02-10", organizerName: "メッセフランクフルト ジャパン株式会社", hints: ["展示会等", "関係者"], extractor: "llm" });
    expect(v.rejected.map((r) => r.reason)).toEqual(["重複", "終了日が無い", "終了日が開始日より前", "開始日が不正", "60 日以上前に終わっている", "2 年以上先"]);
    expect(validateEvents("x", { refDate: "2026-12-26", sourceUrl: "" }).rejected[0].reason).toBe("events の配列が無い");
  });
});

describe("正解データと採点", () => {
  it("正解の日付は、日程の原文の曜日と合う（ページの誤記は note に書いたものだけ）", () => {
    const W = "日月火水木金土";
    for (const c of cases) {
      for (const g of load(c).gold) {
        const wd = g.date_text.match(/\((.)/)?.[1];
        const actual = W[new Date(`${g.start_date}T00:00:00Z`).getUTCDay()];
        if (wd && wd !== actual) expect(g.note, `${c.id} ${g.name}`).toMatch(/曜日/);
        expect(g.end_date >= g.start_date).toBe(true);
      }
    }
  });

  it("正解をそのまま出力として採点すると満点になる（採点の流れの確認）", () => {
    for (const c of cases) {
      const { gold } = load(c);
      const v = validateEvents({ events: gold }, { refDate: c.refDate, sourceUrl: c.sourceUrl });
      const s = scoreEvents(v.events, gold);
      expect(v.rejected, c.id).toEqual([]);
      expect(s.recall).toBe(1);
      expect(s.precision).toBe(1);
      expect(s.endCorrect).toBe(gold.length);
    }
  });

  it("複数日の催しを 1 日で出したら終了日の取りこぼしとして数え、抜け・余分も出す", () => {
    const gold: GoldEvent[] = [
      { name: "ビューティーワールド 福岡", start_date: "2027-02-08", end_date: "2027-02-10" },
      { name: "COMIC CITY 福岡 65", start_date: "2027-02-28", end_date: "2027-02-28" },
    ];
    const s = scoreEvents(
      [
        { name: "ビューティーワールド福岡", start: "2027-02-08", end: "2027-02-08", extractor: "llm" },
        { name: "さらに10件を読み込む", start: "2027-03-01", end: "2027-03-01", extractor: "llm" },
      ],
      gold,
    );
    expect(s.matched).toBe(1);
    expect(s.endDropped).toBe(1);
    expect(s.missing).toEqual(["2027-02-28 COMIC CITY 福岡 65"]);
    expect(s.extra).toEqual(["2027-03-01 さらに10件を読み込む"]);
  });

  it("消費 Neurons を料金表から出す", () => {
    expect(neuronsFor("@cf/meta/llama-3.1-8b-instruct", 5000, 2500)).toBeCloseTo(315.9, 1);
    expect(neuronsFor("unknown", 1, 1)).toBeNull();
  });
});
