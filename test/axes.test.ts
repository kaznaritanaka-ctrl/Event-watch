// アクセスサッポロの月別ページ埋め込みデータ（this.events[N]）の読み取り
import { describe, it, expect } from "vitest";
import { mapAxesCalendar } from "../src/ingest/extract/apis";

function page(year: number, month: number, rows: [string, string, string][]) {
  const lines = rows
    .map(([id, day, title], i) => `this.events[${i}] = {};\nthis.events[${i}].id = '${id}';\nthis.events[${i}].day = '${day}';\nthis.events[${i}].title = '${title}';`)
    .join("\n");
  return `<script>\nthis.year = '${year}';\nthis.month = '${month}';\n${lines}\n</script>`;
}

describe("mapAxesCalendar", () => {
  it("同じ id の日ごとのエントリを開始日〜終了日にまとめる", () => {
    const jan = page(2027, 1, [
      ["455", "2", "中古車ビッグバザール"],
      ["455", "3", "中古車ビッグバザール"],
      ["453", "30", "新築そっくりさん 住まいの大リフォーム博"],
      ["453", "31", "新築そっくりさん 住まいの大リフォーム博"],
    ]);
    const out = mapAxesCalendar([jan]);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ name: "中古車ビッグバザール", start: "2027-01-02", end: "2027-01-03", externalId: "axes:455", extractor: "axes" });
    expect(out[0].url).toContain("event_detail.php?input[event_id]=455");
    expect(out[1]).toMatchObject({ start: "2027-01-30", end: "2027-01-31" });
  });
  it("月をまたぐ会期は前後月のページを合わせて復元する", () => {
    const jan = page(2027, 1, [["900", "31", "月またぎ展示会"]]);
    const feb = page(2027, 2, [
      ["900", "1", "月またぎ展示会"],
      ["900", "2", "月またぎ展示会"],
    ]);
    const out = mapAxesCalendar([jan, feb]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ start: "2027-01-31", end: "2027-02-02" });
  });
  it("年月が読めないページや壊れた行は読み飛ばす", () => {
    expect(mapAxesCalendar(["<html>no data</html>"])).toEqual([]);
    expect(mapAxesCalendar([page(2027, 1, [["1", "40", "不正な日"]])])).toEqual([]);
  });
});
