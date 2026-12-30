// 自治体のイベントカレンダー（共通 CMS）と、巡回の 1 日の枠
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { extractCalendar } from "../src/ingest/extract/calendar";

const sources = JSON.parse(readFileSync(new URL("../data/sources.json", import.meta.url), "utf8")).sources as any[];

const monthTable = `<html><body><div id="calendar">
<p class="thismonth">2026年12月</p>
<table><tr><th class="day">日</th><th class="week">曜日</th><th class="einfo">イベント</th></tr>
<tr class="event"><td class="date">1</td><td class="event">火曜日</td><td class="einfo"><p><img alt=""><a href="/kurashi/a.html">マイナンバーカード出張申請サポート</a></p><p><a href="/kosodate/b.html">親子ふれあい広場</a></p></td></tr>
<tr class="event"><td class="date">2</td><td class="event">水曜日</td><td class="einfo"><p><a href="/kurashi/a.html">マイナンバーカード出張申請サポート</a></p><p><a href="/soudan/c.html">法律相談</a></p></td></tr>
<tr class="sat"><td class="date">5</td><td class="sat">土曜日</td><td class="einfo"><img alt=""></td></tr>
<tr class="sun"><td class="date">6</td><td class="sun">日曜日</td><td class="einfo"><p><a href="/miryoku/d.html">冬の星空観察会</a></p></td></tr>
</table></div></body></html>`;

describe("月ごとのイベントカレンダーの一覧表（list_calendar.html）", () => {
  it("月の見出しと日付の欄から日付を作り、続く日の同じ催しは 1 件にまとめ、除く語の催しを除く", () => {
    const ev = extractCalendar(monthTable, { mode: "monthtable", excludePattern: "相談" }, { url: "https://www.city.example.lg.jp/event/calendar/list_calendar.html", refDate: "2026-12-01" });
    expect(ev.map((e) => [e.name, e.start, e.end, e.url])).toEqual([
      ["マイナンバーカード出張申請サポート", "2026-12-01", "2026-12-02", "https://www.city.example.lg.jp/kurashi/a.html"],
      ["親子ふれあい広場", "2026-12-01", "2026-12-01", "https://www.city.example.lg.jp/kosodate/b.html"],
      ["冬の星空観察会", "2026-12-06", "2026-12-06", "https://www.city.example.lg.jp/miryoku/d.html"],
    ]);
  });

  it("月の見出しが無ければ読まない（日付を取り違えない）", () => {
    expect(extractCalendar(monthTable.replace(/<p class="thismonth">[^<]*<\/p>/, ""), { mode: "monthtable" }, { url: "https://www.city.example.lg.jp/", refDate: "2026-12-01" })).toEqual([]);
  });
});

describe("自治体のイベントカレンダーの巡回先", () => {
  it("府県が決まっていて、府県の外の地名で府県を変えない", () => {
    for (const s of sources.filter((x) => /^s-(citycal|citylist)-/.test(x.id))) {
      expect(s.config.defaultPref, s.id).toMatch(/^\d{2}$/);
      expect(s.config.pinPref, s.id).toBe(true);
      expect(s.config.months?.count, s.id).toBe(3);
    }
  });
});

describe("巡回の 1 日の枠", () => {
  it("巡回先の 1 日あたりの必要回数が、1 日に読めるソースの数（SOURCES_PER_RUN × 48 回）の 9 割を超えない", () => {
    const wrangler = readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8").replace(/^\s*\/\/.*$/gm, "");
    const perRun = Number(JSON.parse(wrangler).vars.SOURCES_PER_RUN);
    const crons = JSON.parse(wrangler).triggers.crons.length;
    const need = sources
      .filter((s) => s.status === "active" && s.tos_status !== "ng" && !s.config?.fetchVia)
      .reduce((n, s) => n + 24 / (s.frequency_hours ?? 24), 0);
    expect(need).toBeLessThanOrEqual(perRun * crons * 24 * 0.9);
  });
});
