import { it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { SITEMAP_CRON } from "../src/ingest/crawl";
import { extractDayList } from "../src/ingest/extract/daylist";

function read(period: string, time = "") {
  return extractDayList(`<h2>2026年12月</h2><div class="t_day">7日</div>
    <div class="cal_event_box"><div class="article_title"><a href="/a">講座</a></div>
    <dl><dt>開催期間</dt><dd>${period}</dd></dl>
    <dl><dt>開催時間</dt><dd>${time}</dd></dl></div>`,
    { url: "https://example.org/calendar/", refDate: "2026-12-01" });
}

it("開催期間・時間欄の曜日限定を連日として配信しない", () => {
  const period = "2026年11月30日から2027年1月4日";
  expect(read(period + "毎週月曜")).toEqual([]);
  expect(read(period, "毎週火曜日")).toEqual([]);
  expect(read(period)).toMatchObject([{ start: "2026-11-30", end: "2027-01-04" }]);
  expect(read("", "毎週月曜")).toMatchObject([{ start: "2026-12-07", end: "2026-12-07" }]);
});

it("通常・サイトマップそれぞれの巡回需要が各枠の9割以内", () => {
  const { vars, triggers } = JSON.parse(readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8").replace(/^\s*\/\/.*$/gm, ""));
  const { sources } = JSON.parse(readFileSync(new URL("../data/sources.json", import.meta.url), "utf8"));
  for (const sitemap of [false, true]) {
    const runs = triggers.crons.filter((c: string) => /^\d+ \* \* \* \*$/.test(c) && (c === SITEMAP_CRON) === sitemap);
    let need = 0;
    for (const s of sources) {
      if ((s.kind === "sitemap") === sitemap && s.status === "active" && s.tos_status !== "ng" && !s.config?.fetchVia)
        need += 24 / (s.frequency_hours ?? 24);
    }
    expect(need).toBeLessThanOrEqual(Number(vars.SOURCES_PER_RUN) * runs.length * 24 * 0.9);
  }
});

it("同名・同日の別会場の催しを残し、同一掲載だけをまとめる", () => {
  const card = (id: string) => `<div class="cal_event_box"><div class="article_title"><a href="/${id}">講座</a></div><dl><dt>開催場所</dt><dd>${id}館</dd></dl></div>`;
  const html = '<h2>2027年1月</h2><div class="t_day">3日</div>' + ["A", "A", "B"].map(card).join("");
  expect(extractDayList(html, { url: "https://example.org/", refDate: "2026-12-31" }).map(e => e.venueName)).toEqual(["A館", "B館"]);
});
