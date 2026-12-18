import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { extractCalendar } from "../src/ingest/extract/calendar";
import { extractJsonList } from "../src/ingest/extract/jsonlist";

// 2026-12-18 VENUE LINK の会場一覧から加えた会場。実ページの構造を縮めた HTML で、設定どおりに読めるかを確かめる
const sources = JSON.parse(readFileSync(new URL("../data/sources.json", import.meta.url), "utf8")).sources as any[];
const src = (id: string) => sources.find((s) => s.id === id);
const ref = "2026-12-18";

describe("日付が別々の要素に分かれた一覧（datePartSelectors）", () => {
  it("東京ガーデンシアター: 月と日の div をつなぎ、題名の無い貸切は除く", () => {
    const html = `<ul class="list_schedule">
      <li class="event_all"><a href="/tokyo_garden_theater/schedule/4518/"><div class="ymd"><div class="m">12</div><div class="d">18</div><div class="dow">Fri.</div></div><div class="tag">コンサート・ショー</div><div class="player">CLAN QUEEN</div><div class="title">CLAN QUEEN ONEMAN LIVE 2026</div></a></li>
      <li class="event_all"><a href="/tokyo_garden_theater/schedule/6295/"><div class="ymd"><div class="m">12</div><div class="d">19</div></div><div class="player">Private</div><div class="title"></div></a></li>
    </ul>`;
    const ev = extractCalendar(html, src("s-tokyo-garden-theater").config.calendar, { url: "https://www.shopping-sumitomo-rd.com/tokyo_garden_theater/schedule/", refDate: ref });
    expect(ev.map((e) => [e.name, e.start, e.url])).toEqual([["CLAN QUEEN ONEMAN LIVE 2026", "2026-12-18", "https://www.shopping-sumitomo-rd.com/tokyo_garden_theater/schedule/4518/"]]);
  });

  it("横浜ランドマークホール: 「2026.12」と「20」を「.」でつなぎ、Reserved は除く", () => {
    const html = `<div><dl id="post1"><a href="https://landmarkhall.jp/schedule/2026/12/1/"></a><dt><div class="month">2026.12</div><span class="date">19</span></dt><dd><div class="tt">Reserved</div></dd></dl>
      <dl id="post2"><a href="https://landmarkhall.jp/schedule/2027/01/2/"></a><dt><div class="month">2027.1</div><span class="date">2</span></dt><dd><div class="tt">大新年会</div><div class="cat">エンターテインメント</div></dd></dl></div>`;
    const ev = extractCalendar(html, src("s-landmarkhall").config.calendar, { url: "https://landmarkhall.jp/schedule/", refDate: ref });
    expect(ev.map((e) => [e.name, e.start, e.url])).toEqual([["大新年会", "2027-01-02", "https://landmarkhall.jp/schedule/2027/01/2/"]]);
  });
});

describe("日付が直前の dt にある一覧（datePrevSibling）", () => {
  it("ヒューリックホール東京: dd の催しに直前の dt の月日を付ける", () => {
    const html = `<dl id="scheduleline">
      <dt><div class="weekday"><span class="month">12</span><span class="day">02</span><span class="week">Wed</span></div></dt>
      <dd><div><h4>COSMIC CIRCUS Vol.6</h4><ul class="schedule"><li class="open">Open17:30｜Start18:30</li></ul></div></dd>
      <dt><div class="weekday"><span class="month">12</span><span class="day">03</span></div></dt>
      <dd><div><h4>LIVE HOLIC vol.47</h4></div></dd>
    </dl>`;
    const ev = extractCalendar(html, src("s-hulic-hall-tokyo").config.calendar, { url: "https://hulic-theater.com/entertainment/schedules/", refDate: "2026-11-20" });
    expect(ev.map((e) => [e.name, e.start])).toEqual([
      ["COSMIC CIRCUS Vol.6", "2026-12-02"],
      ["LIVE HOLIC vol.47", "2026-12-03"],
    ]);
  });
});

describe("年・月・日が別々のキーの JSON（startParts / endParts）", () => {
  it("東京ミッドタウン日比谷 ホール: eventData.json を読む", () => {
    const body = JSON.stringify([{ year: 2027, month: 1, day: 9, endYear: 2027, endMonth: 2, endDay: 14, title: "冬の展覧会", href: "/jp/hall-conference/event/2027/0109.html" }, { year: "", month: 1, day: 1, title: "日付なし" }]);
    const cfg = src("s-hibiya-midtown-hall");
    const ev = extractJsonList(body, cfg.config.jsonList, { url: cfg.url, refDate: ref });
    expect(ev.map((e) => [e.name, e.start, e.end, e.url])).toEqual([["冬の展覧会", "2027-01-09", "2027-02-14", "https://www.hibiya.tokyo-midtown.com/jp/hall-conference/event/2027/0109.html"]]);
  });
});
