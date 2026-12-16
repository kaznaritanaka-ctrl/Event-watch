// 自治体 CMS の「カレンダーでさがす」（日ごとの一覧）を読む
import { describe, it, expect } from "vitest";
import { extractDayList, jpTime } from "../src/ingest/extract/daylist";
import { extractCalendar } from "../src/ingest/extract/calendar";

const box = (title: string, href: string, fields: [string, string][] = []) =>
  `<div class="cal_event_box"><span class="cal_event_icon"><span class="icon_cat_3">文化・芸術</span></span><div class="article_title"><a href="${href}">${title}</a></div>${fields
    .map(([alt, v]) => `<dl><dt><img src="/img/x.png" alt="${alt}"></dt><dd>${v}</dd></dl>`)
    .join("")}</div>`;
const day = (d: number, boxes: string) =>
  `<dl class="calendar_day week_sun weekday"><dt class="calendar_day_title"><span class="weekday_box"><span class="t_day"><span>${d}</span>日</span><span class="t_week"><span>日曜日</span></span></span></dt><dd class="calendar_day_list">${boxes}</dd></dl>`;
const page = (body: string) => `<html><body><h2>イベント検索</h2><div id="calendar_detail_list_main"><h2>2027年1月</h2>${body}</div><div id="calendar_event_end_soon">${box("展覧会「冬」", "/page/3.html", [["開催期間", "2026年12月1日（火曜日）から&nbsp;2027年1月31日（日曜日）"]])}</div></body></html>`;

describe("自治体 CMS のカレンダー（daylist）", () => {
  const html = page(
    day(10, box("シネマ＆トーク", "/page/1.html", [["開催時間", "午後2時～午後5時"], ["開催場所", "新町文化ホール"]])) +
      day(11, box("収蔵品展", "/page/2.html", [["開催期間", "2026年12月20日（日曜日）から&nbsp;2027年2月1日（月曜日）"], ["開催時間", "午前9時30分～午後4時"]]) + box("法律相談", "/page/9.html")),
  );
  const ctx = { url: "https://www.city.takasaki.gunma.jp/calendar/index.php?dsp=1&y=2027&m=1&d=1", refDate: "2026-12-17" };

  it("月は見出しから、日は日付の欄から読み、期間があればそれを会期にする", () => {
    const ev = extractDayList(html, ctx);
    expect(ev.find((e) => e.name.includes("シネマ"))).toMatchObject({ start: "2027-01-10", end: "2027-01-10", startTime: "14:00", endTime: "17:00", venueName: "新町文化ホール", url: "https://www.city.takasaki.gunma.jp/page/1.html", hints: ["文化・芸術"] });
    expect(ev.find((e) => e.name === "収蔵品展")).toMatchObject({ start: "2026-12-20", end: "2027-02-01", startTime: "09:30" });
    // 日付の欄の外（まもなく終了）の催しは開催期間から読む
    expect(ev.find((e) => e.name.includes("展覧会"))).toMatchObject({ start: "2026-12-01", end: "2027-01-31" });
  });

  it("excludePattern で相談などを除く", () => {
    const ev = extractCalendar(html, { mode: "daylist", excludePattern: "相談" }, ctx);
    expect(ev.map((e) => e.name)).not.toContain("法律相談");
    expect(ev).toHaveLength(3);
  });

  it("午前・午後の時刻を 24 時間表記にする", () => {
    expect(jpTime("午後2時30分～午後5時")).toBe("14:30~17:00");
    expect(jpTime("午前10時半から正午")).toBe("10:30から正午");
    expect(jpTime("午前12時")).toBe("0:00");
  });
});
