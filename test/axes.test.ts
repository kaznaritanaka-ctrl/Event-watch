import { createTestDb } from "../scripts/sqlite-d1";
import type { Env } from "../src/env";
import type { SourceRow } from "../src/db";
import { crawlSource } from "../src/ingest/crawl";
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
it("休催日と実在しない日付は掲載しない", () => {
  const rows = mapAxesCalendar([page(2027, 2, [["7","2","展示"],["7","4","展示"],["7","29","展示"]])]);
  expect(rows.map(r => [r.start, r.end])).toEqual([["2027-02-02","2027-02-02"],["2027-02-04","2027-02-04"]]);
});

it("途中の HTTP 失敗では前回の収集結果を更新しない", async () => {
  const db = createTestDb();
  const id = "s-access-sapporo";
  const read = async () => (await db.prepare("SELECT * FROM sources WHERE id=?1").bind(id).first<SourceRow>())!;
  const src = await read();
  let calls = 0;
  const result = await crawlSource({ DB: db, CONTACT_URL: "https://example.org" } as Env, src, {
    budget: { remaining: 20 }, sleep: async () => {}, allowPartial: true,
    fetchFn: async input => {
      const url = String(input);
      if (url.includes("robots.txt")) return new Response("User-agent: *\nAllow: /");
      if (++calls > 1) return new Response("", { status: 500 });
      const q = new URL(url).searchParams;
      return new Response(page(Number(q.get("input[year]")), Number(q.get("input[month]")), [["1","2","展示"]]));
    },
  });
  expect(result.httpStatus).toBe(500);
  expect(result.outcome).toBe("error");
  const saved = await read();
  expect(saved.content_hash).toBe(src.content_hash);
  expect(saved.last_count).toBe(src.last_count);
});
