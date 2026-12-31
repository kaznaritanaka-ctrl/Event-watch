// 文化・観光の情報サイト（eventwatch.app との比較で出典に多かったもの）
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { nextNumberedPage, extractCalendar } from "../src/ingest/extract/calendar";

const sources = JSON.parse(readFileSync(new URL("../data/sources.json", import.meta.url), "utf8")).sources as any[];
const src = (id: string) => sources.find((s) => s.id === id);

describe("とわこみゅ", () => {
  it("題名の「｜」の後ろ（日付・説明・地域）を除き、会場を読む", () => {
    const html = `<div class="twkm-ea-grid"><article class="twkm-ea-card"><a class="twkm-ea-card-link" href="https://towakomyu.com/events/kabusima/"><div class="twkm-ea-card-body"><h3 class="twkm-ea-card-title">蕪嶋神社 干支花火昇運祈願祭｜12/31(木)｜年越し花火と歌謡ショーで新年の福を祈願｜青森県八戸市</h3>
      <div class="twkm-ea-card-meta"><div class="twkm-ea-card-date"><span class="twkm-ea-result-fact-label">開催日</span><time class="twkm-ea-result-fact-value"><span>12月31日（木）</span></time></div>
      <div class="twkm-ea-card-venue"><span class="twkm-ea-result-fact-label">会場</span><span class="twkm-ea-result-fact-value">蕪島休憩所前</span></div></div></div></a></article></div>`;
    const s = src("s-towakomyu");
    const ev = extractCalendar(html, s.config.calendar, { url: s.url, refDate: "2026-12-30" });
    expect(ev.map((e) => [e.name, e.start, e.venueName, e.url])).toEqual([["蕪嶋神社 干支花火昇運祈願祭", "2026-12-31", "蕪島休憩所前", "https://towakomyu.com/events/kabusima/"]]);
  });
});

describe("ブンカッキーネットひろしま", () => {
  it("催しの一覧だけを読み、特集の記事は除く", () => {
    const item = (href: string, date: string, ttl: string) =>
      `<div class="c-listpost__item"><a class="c-listpost__link" href="${href}"><div class="c-listpost__content"><span class="c-listpost__date">${date}</span><p class="c-listpost__ttl">${ttl}</p></div></a></div>`;
    const html = `<div class="c-listpost">${item("https://www.bunkacky-s.jp/events/event-4464/", "2027.01/27〜01/28", "「日本映画のスターたち」特集『小早川家の秋』")}${item("https://www.bunkacky-s.jp/features/post-4319/", "2026.12/24", "【ひろしまブンカノート #7】")}</div>`;
    const s = src("s-bunkacky");
    const ev = extractCalendar(html, s.config.calendar, { url: s.url, refDate: "2026-12-30" });
    expect(ev.map((e) => [e.name, e.start, e.end])).toEqual([["「日本映画のスターたち」特集『小早川家の秋』", "2027-01-27", "2027-01-28"]]);
  });
});

describe("追加した文化・観光サイトの設定", () => {
  it("府県が決まっている", () => {
    for (const id of ["s-towakomyu", "s-bunkacky", "s-kago-bunka", "s-i-oita", "s-event-nagano"]) {
      expect(src(id)?.config.defaultPref, id).toMatch(/^\d{2}$/);
      expect(src(id).config.pinPref, id).toBe(true);
    }
  });
});

it("数字リンクで同じ一覧だけを追い、欠番を検出する", () => {
  for (const id of ["s-kago-bunka", "s-i-oita"]) {
    const { url, config } = src(id);
    expect(config.numberedPages).toBe(true);
    expect(config.maxPagesPerMonth).toBeGreaterThanOrEqual(19);
    expect(config.extraPages).toBeUndefined();
    const link = (n: number) => `<a href="/event/page/${n}/">${n}</a>`;
    expect(nextNumberedPage(link(2), url)).toBe(url + "page/2/");
    expect(nextNumberedPage(link(4) + link(9) + link(6), url + "page/5/")).toBe(url + "page/6/");
    expect(nextNumberedPage(link(8) + '<a href="https://example.org/event/page/10/">10</a>', url + "page/9/")).toBeUndefined();
    expect(() => nextNumberedPage(link(9), url)).toThrow(/欠番/);
  }
});

it("5サイトで限定開催の除外を有効にする", () => {
  for (const id of ["s-towakomyu", "s-bunkacky", "s-kago-bunka", "s-i-oita", "s-event-nagano"])
    expect(src(id).config.skipRestrictedSchedule).toBe(true);
});
