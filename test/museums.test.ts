// Issue 47 Phase 1: 美術館・博物館・科学館の特別展・企画展（常設・コレクション展は除く）
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { extractCalendar } from "../src/ingest/extract/calendar";

const sources = JSON.parse(readFileSync(new URL("../data/sources.json", import.meta.url), "utf8")).sources as any[];
const venues = JSON.parse(readFileSync(new URL("../data/venues.json", import.meta.url), "utf8")).venues as any[];
const src = (id: string) => sources.find((s) => s.id === id);
const ref = "2026-12-15";
const block = (href: string, name: string, date: string) => `<div class="item"><a href="${href}"><h3>${name}</h3><p>${date}</p></a></div>`;

describe("美術館・博物館・科学館", () => {
  it("京都国立博物館: 特別展・特集展示だけを取り、名品ギャラリー（平常展示）は除く", () => {
    const html = `<div>${block("/jp/exhibitions/special/2027_kano/", "特別展 大狩野派", "2027年4月20日（火）～5月30日（日）")}
      ${block("/jp/exhibitions/feature/b/2026_tea/", "特集展示 茶の湯の道具と次第", "2026年12月22日（火）～2027年3月22日（月）")}
      ${block("/jp/exhibitions/collection/2026/12/?date=22#Theme6587-22", "茶の湯釜", "2026年12月22日（火）～2027年2月7日（日）")}</div>`;
    const s = src("s-kyohaku");
    const ev = extractCalendar(html, s.config.calendar, { url: s.url, refDate: ref });
    expect(ev.map((e) => [e.name, e.start, e.end])).toEqual([
      ["特別展 大狩野派", "2027-04-20", "2027-05-30"],
      ["特集展示 茶の湯の道具と次第", "2026-12-22", "2027-03-22"],
    ]);
  });

  it("京都市京セラ美術館: コレクションルームは除く", () => {
    const html = `<div>${block("https://kyotocity-kyocera.museum/exhibition/20270526-20270829", "ギルバート&ジョージ展", "2027.5.26 - 2027.8.29")}
      ${block("https://kyotocity-kyocera.museum/exhibition/20270115-20270314", "[2026冬期]コレクションルーム 特集「時を塗る」", "2027.1.15 - 2027.3.14")}</div>`;
    const s = src("s-kyocera-museum");
    const ev = extractCalendar(html, s.config.calendar, { url: s.url, refDate: ref });
    expect(ev.map((e) => e.name)).toEqual(["ギルバート&ジョージ展"]);
  });

  it("東京都写真美術館: 展示室と会期の後ろ書きを題名から外し、映画上映は除く", () => {
    const html = `<div>${block("https://topmuseum.jp/exhibition/5421/", "デュエット――アジアン・コンテンポラリー 2F 展示室 2026.9.30(水)~ 2027.1.17(日)", "2026.9.30(水)~ 2027.1.17(日)")}
      ${block("https://topmuseum.jp/movie/13329/", "ヴィック・ムニーズ / ごみアートの奇跡 1F ホール", "12月15日(火)~12月27日(日)")}</div>`;
    const s = src("s-topmuseum");
    const ev = extractCalendar(html, s.config.calendar, { url: s.url, refDate: ref });
    expect(ev.map((e) => [e.name, e.start, e.end])).toEqual([["デュエット――アジアン・コンテンポラリー", "2026-09-30", "2027-01-17"]]);
  });

  it("会場の種別で美術館・博物館・科学館を区別できる", () => {
    const type = (id: string) => venues.find((v) => v.id === id)?.venue_type;
    expect(type("v-tobikan")).toBe("art_museum");
    expect(type("v-kyohaku")).toBe("museum");
    expect(type("v-ncsm")).toBe("science_museum");
    expect(type("v-miraikan")).toBe("science_museum");
    for (const s of sources.filter((x) => x.venue_id && x.status === "active")) expect(venues.some((v) => v.id === s.venue_id)).toBe(true);
  });
});

describe("2026-12-15 追加の会場", () => {
  it("仙台国際センター: 催しの詳細ページだけを取り、月ごとのページを読む", () => {
    const s = src("s-sendai-icc");
    const html = `<div>${block("https://aobayama.jp/event/schedule/2027/01/23-4584/", "第28回日本成人先天性心疾患学会総会・学術集会", "2027年1月22日（金）〜1月23日（土）")}
      ${block("https://www.aobayama.jp/event/schedule/2027/02/", "次の月", "2027年2月")}</div>`;
    const ev = extractCalendar(html, s.config.calendar, { url: s.url, refDate: ref });
    expect(ev.map((e) => [e.name, e.start, e.end])).toEqual([["第28回日本成人先天性心疾患学会総会・学術集会", "2027-01-22", "2027-01-23"]]);
    expect(s.config.months.template).toContain("{yyyy}/{mm}");
  });

  it("UMIN の掲載一覧: 開催日の行から会期を読む", () => {
    const s = src("s-umin-calendar");
    const html = `<div class="article"><h4><a href=https://www.pmda.go.jp/rs-std-jp/symposia/0035.html class="siteTitle-font-size">【第13回RS研究会】「バイオシミラー開発について」</a></h4>
      <p class="sub-item"> 開催日：\n 2027年1月28日\n</p><p class="sub-item">1/27 締切の事前登録が必要です</p></div><br>
      <div class="article"><h4><a href=https://jbbs42.umin.jp/ class="siteTitle-font-size">第42回日本生体磁気学会大会</a></h4>
      <p class="sub-item"> 開催日：\n 2027年6月18日 ～ 2027年6月19日\n</p></div>`;
    const ev = extractCalendar(html, s.config.calendar, { url: s.url, refDate: ref });
    expect(ev.map((e) => [e.name, e.start, e.end, e.url])).toEqual([
      ["【第13回RS研究会】「バイオシミラー開発について」", "2027-01-28", "2027-01-28", "https://www.pmda.go.jp/rs-std-jp/symposia/0035.html"],
      ["第42回日本生体磁気学会大会", "2027-06-18", "2027-06-19", "https://jbbs42.umin.jp/"],
    ]);
  });
});
