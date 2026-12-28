import { describe, it, expect } from "vitest";
import { parseDateRange, contextFromUrl } from "../src/ingest/dates";

const ctx = { refDate: "2026-12-13" };
const r = (t: string, c: any = ctx) => {
  const x = parseDateRange(t, c);
  return x ? [x.start, x.end, x.startTime, x.endTime] : null;
};

describe("parseDateRange", () => {
  it("和文の範囲（日だけの後半）", () => {
    expect(r("2027年1月15日(金)〜17日(日)")).toEqual(["2027-01-15", "2027-01-17", null, null]);
  });
  it("角括弧の曜日（アーティゾン・千葉市美術館）", () => {
    expect(r("2026年10月24日[土] - 2027年1月31日[日]")).toEqual(["2026-10-24", "2027-01-31", null, null]);
    expect(r("2026年12月9日［水］ – 2027年2月11日［木・祝］")).toEqual(["2026-12-09", "2027-02-11", null, null]);
  });
  it("年をまたぐ年付きの範囲", () => {
    expect(r("2026年12月28日（月）～2027年1月5日（火）")).toEqual(["2026-12-28", "2027-01-05", null, null]);
  });
  it("年なしで月をまたぐ", () => {
    expect(r("1月30日～2月1日")).toEqual(["2027-01-30", "2027-02-01", null, null]);
  });
  it("年なしで年をまたぐ", () => {
    expect(r("12/28〜1/5")).toEqual(["2026-12-28", "2027-01-05", null, null]);
  });
  it("スラッシュ表記と日だけの後半", () => {
    expect(r("1/15〜17")).toEqual(["2027-01-15", "2027-01-17", null, null]);
  });
  it("ドット表記と英語曜日", () => {
    expect(r("2027.1.15(Fri) - 1.17(Sun)")).toEqual(["2027-01-15", "2027-01-17", null, null]);
  });
  it("神戸コンベンションセンターの表記", () => {
    expect(r("2026.12.03（木） - 2026.12.05（土）")).toEqual(["2026-12-03", "2026-12-05", null, null]);
  });
  it("グランキューブ大阪の表記（年なし、英語曜日）", () => {
    expect(r("12/01 TUE")).toEqual(["2026-12-01", "2026-12-01", null, null]);
  });
  it("和暦", () => {
    expect(r("令和9年2月3日（水）")).toEqual(["2027-02-03", "2027-02-03", null, null]);
    expect(r("令和元年5月1日")).toEqual(["2019-05-01", "2019-05-01", null, null]);
  });
  it("時刻付き", () => {
    expect(r("2027年3月4日(木) 10:00〜17:00")).toEqual(["2027-03-04", "2027-03-04", "10:00", "17:00"]);
    expect(r("2027/3/4〜6 10時〜17時")).toEqual(["2027-03-04", "2027-03-06", "10:00", "17:00"]);
  });
  it("全角数字", () => {
    expect(r("２０２７年４月１０日～１２日")).toEqual(["2027-04-10", "2027-04-12", null, null]);
  });
  it("中点で並べた日付", () => {
    expect(r("2027年5月20日(木)・21日(金)")).toEqual(["2027-05-20", "2027-05-21", null, null]);
  });
  it("ISO 形式", () => {
    expect(r("2027-06-01 ~ 2027-06-03")).toEqual(["2027-06-01", "2027-06-03", null, null]);
  });
  it("英語の月名", () => {
    expect(r("June 10-12, 2027")).toEqual(["2027-06-10", "2027-06-12", null, null]);
    expect(r("10 Jun 2027")).toEqual(["2027-06-10", "2027-06-10", null, null]);
  });
  it("月名に似た単語や電話番号を日付と読まない", () => {
    expect(r("Jewelry Marche 2026 in Osaka")).toBeNull();
    expect(r("06-6357-4400")).toBeNull();
  });
  it("年の文脈（月別ページ）", () => {
    expect(r("01/15 FRI", { refDate: "2026-12-13", defaultYear: 2027 })).toEqual(["2027-01-15", "2027-01-15", null, null]);
  });
  it("基準日より大きく前の年なし日付は翌年", () => {
    expect(r("3月10日", { refDate: "2026-12-13" })).toEqual(["2027-03-10", "2027-03-10", null, null]);
    expect(r("11月20日", { refDate: "2026-12-13" })).toEqual(["2026-11-20", "2026-11-20", null, null]);
  });
  it("存在しない日付は読まない", () => {
    expect(r("2027年2月30日")).toBeNull();
  });
});

describe("contextFromUrl", () => {
  it("?date=YYYYMM", () => expect(contextFromUrl("https://www.gco.co.jp/event/?date=202701")).toEqual({ year: 2027, month: 1 }));
  it("?ey=&em=", () => expect(contextFromUrl("https://kobe-cc.jp/ja/visitors/upcoming-events/?ey=2027&em=01")).toEqual({ year: 2027, month: 1 }));
  it("?eventYear=&eventMonth=", () => expect(contextFromUrl("https://www.oki-conven.jp/eventprint/?eventYear=2027&eventMonth=1")).toEqual({ year: 2027, month: 1 }));
});

describe("括弧なしの曜日", () => {
  it("空白なしで続く曜日", () => {
    expect(parseDateRange("12/08火 ～ 12/10木", { refDate: "2026-11-20" })).toMatchObject({ start: "2026-12-08", end: "2026-12-10" });
  });
  it("「1月」の「月」を曜日と取り違えない", () => {
    expect(parseDateRange("2027年1月 15日", { refDate: "2026-11-20" })).toMatchObject({ start: "2027-01-15" });
  });
});

describe("曜日の数字", () => {
  it("「2026.12.034」の末尾の曜日番号を無視する", () => {
    expect(parseDateRange("2026.12.034 - 2026.12.056", { refDate: "2026-12-01" })).toMatchObject({ start: "2026-12-03", end: "2026-12-05" });
  });
});

describe("日だけの日付（月別ページ）", () => {
  const ctx = { refDate: "2026-12-28", defaultYear: 2027, defaultMonth: 1 };
  it("月が分かれば「9日(土)」を読む", () => {
    expect(parseDateRange("9日(土)", ctx)).toMatchObject({ start: "2027-01-09", end: "2027-01-09" });
  });
  it("「9日(土)~10日(日)」の範囲も読む", () => {
    expect(parseDateRange("9日(土)~10日(日)", ctx)).toMatchObject({ start: "2027-01-09", end: "2027-01-10" });
  });
  it("月日があればそちらを優先する", () => {
    expect(parseDateRange("2月3日", ctx)).toMatchObject({ start: "2027-02-03" });
  });
  it("月が分からなければ日だけは読まない", () => {
    expect(parseDateRange("9日(土)", { refDate: "2026-12-28" })).toBeNull();
  });
  it("期間や残日数を日付にしない", () => {
    for (const s of ["2日間", "開催まであと9日", "9日前"]) expect(parseDateRange(s, ctx)).toBeNull();
  });
  it("日だけの開始日から月末・年末をまたぐ", () => {
    expect(parseDateRange("31日～2月2日", ctx)).toMatchObject({ start: "2027-01-31", end: "2027-02-02" });
    expect(parseDateRange("31日～1月2日", { ...ctx, defaultMonth: 12 })).toMatchObject({ start: "2027-12-31", end: "2028-01-02" });
  });
});

describe("英語の会期", () => {
  it("「December 26, 2026 (Saturday) to March 7, 2027 (Sunday)」", () => {
    expect(parseDateRange("December 26, 2026 (Saturday) to March 7, 2027 (Sunday)", { refDate: "2026-12-28" })).toMatchObject({ start: "2026-12-26", end: "2027-03-07" });
  });
  it("「(Monday, holiday)」の曜日も読み飛ばす", () => {
    expect(parseDateRange("May 22, 2027 (Saturday) to July 19, 2027 (Monday, holiday)", { refDate: "2026-12-28" })).toMatchObject({ start: "2027-05-22", end: "2027-07-19" });
  });
});
