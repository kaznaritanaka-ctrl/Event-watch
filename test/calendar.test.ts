import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { extractCalendar, findNextPage } from "../src/ingest/extract/calendar";

const fx = (n: string) => readFileSync(new URL(`./fixtures/${n}`, import.meta.url), "utf8");

describe("会場カレンダーの抽出", () => {
  it("表（神戸コンベンションセンター型）を列の見出しで読む", () => {
    const ev = extractCalendar(fx("kobe-cc.html"), {}, { url: "https://kobe-cc.jp/ja/visitors/upcoming-events/", refDate: "2026-12-13" });
    expect(ev).toHaveLength(3);
    expect(ev[1]).toMatchObject({
      name: "第35回ポリマー材料フォーラム",
      start: "2026-12-09",
      end: "2026-12-10",
      organizerName: "公益社団法人高分子学会",
      hall: "神戸国際展示場",
      url: "https://www.spsj.or.jp/pmf/",
      extractor: "html:table",
    });
  });

  it("塊（グランキューブ大阪型）を日付と題名リンクから読む", () => {
    const ev = extractCalendar(fx("gco.html"), {}, { url: "https://www.gco.co.jp/event/", refDate: "2026-11-20" });
    expect(ev.map((e) => [e.name, e.start, e.end])).toEqual([
      ["松山千春 コンサート・ツアー2026 秋", "2026-12-01", "2026-12-01"],
      ["関西ものづくりAI・IoT展 2026", "2026-12-02", "2026-12-02"],
      ["第50回日本データベース学会年次大会", "2026-12-08", "2026-12-10"],
    ]);
    expect(ev[1].hints).toEqual(["展示会"]);
    expect(ev[1].url).toBe("https://example.jp/expo.pdf");
  });

  it("月別ページの URL から年を補う", () => {
    const html = fx("gco.html").replaceAll("12/0", "01/0");
    const ev = extractCalendar(html, {}, { url: "https://www.gco.co.jp/event/?date=202701", refDate: "2026-12-13" });
    expect(ev[0].start).toBe("2027-01-01");
  });

  it("ページ送りを見つける", () => {
    expect(findNextPage(fx("gco.html"), "https://www.gco.co.jp/event/")).toBe("https://www.gco.co.jp/event/page/2/");
  });
});

describe("月の切り替え", () => {
  it("月のラベルだけのリンクは催事として拾わない", () => {
    const html = `<html><body><main><ul>
      <li><span>2026年12月20日</span><a href="https://www.gco.co.jp/event/?date=202612">12月</a></li>
      <li><span>2026年12月1日</span><a href="https://example.jp/a">関西ものづくりAI・IoT展</a></li>
      <li><span>2026年12月2日</span><a href="https://example.jp/b">第50回日本データベース学会年次大会</a></li>
    </ul></main></body></html>`;
    const ev = extractCalendar(html, { mode: "blocks" }, { url: "https://www.gco.co.jp/event/", refDate: "2026-12-01" });
    expect(ev.map((e) => e.name)).toEqual(["関西ものづくりAI・IoT展", "第50回日本データベース学会年次大会"]);
  });
});

describe("月の切り替えスライダー", () => {
  it("「開催月」の切り替え部分を催事として拾わない", () => {
    const html = `<html><body><main><section class="event"><div class="event__nav"><p class="title"><span>開催月</span></p>
      <div class="swiper"><div class="swiper-slide"><a href="https://www.gco.co.jp/event/">12月</a></div>
      <div class="swiper-slide"><span class="year">2027年</span><a href="https://www.gco.co.jp/event/?date=202701">1月</a></div></div></div>
      <div class="event__list"><div class="event-item"><div class="head"><a class="icon" href="https://example.jp/a"><span class="cat">展示会</span><div class="title"><div class="title-inner">関西ものづくりAI・IoT展</div></div></a></div>
      <table class="list"><tr><th>開催日</th><td class="date"><div class="content">12/02<span class="day">WED</span></div></td></tr></table></div></div>
      </section></main></body></html>`;
    const ev = extractCalendar(html, { mode: "blocks" }, { url: "https://www.gco.co.jp/event/", refDate: "2026-12-01" });
    expect(ev.map((e) => [e.name, e.start])).toEqual([["関西ものづくりAI・IoT展", "2026-12-02"]]);
  });
});
