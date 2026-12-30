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

it("離れた開催日をつなげず、平年の2月29日は除外する", () => {
  const rows = [1, 8, 29].map(d => `<tr><td class="date">${d}</td><td class="einfo"><a href="/a">講座</a></td></tr>`);
  const events = extractCalendar(`<p class="thismonth">2027年2月</p><table>${rows.join("")}</table>`, { mode: "monthtable" }, { url: "https://example.org/", refDate: "2026-12-01" });
  expect(events.map(e => [e.start, e.end])).toEqual([["2027-02-01", "2027-02-01"], ["2027-02-08", "2027-02-08"]]);
});
