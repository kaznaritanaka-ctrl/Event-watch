import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { extractCalendar, findNextPage, mergeDailyRepeats } from "../src/ingest/extract/calendar";
import { monthPages, templateMonthPages, keepEventsInMonth } from "../src/ingest/crawl";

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

  it("月別ページでは、head の link rel=next より月の指定を保つ本文のページ送りを選ぶ（グランキューブ大阪）", () => {
    const html = `<html><head><link rel="next" href="https://www.gco.co.jp/event/page/2/"></head><body>
      <div class="wp-pagenavi"><span class="current">1</span><a class="page larger" href="https://www.gco.co.jp/event/page/2/?date=202701">2</a>
      <a class="nextpostslink" rel="next" aria-label="次のページ" href="https://www.gco.co.jp/event/page/2/?date=202701"> </a></div></body></html>`;
    expect(findNextPage(html, "https://www.gco.co.jp/event/?date=202701")).toBe("https://www.gco.co.jp/event/page/2/?date=202701");
  });

  it("どのページ送りも月の指定を落とすなら、続きは無いとみなす（愛知県国際展示場）", () => {
    const html = `<html><body><div class="pager"><a class="next" rel="next" href="https://www.aichiskyexpo.com/ase-event/page/2/">次へ</a></div></body></html>`;
    expect(findNextPage(html, "https://www.aichiskyexpo.com/ase-event/?ym=202701")).toBeUndefined();
    expect(findNextPage(html, "https://www.aichiskyexpo.com/ase-event/")).toBe("https://www.aichiskyexpo.com/ase-event/page/2/");
  });

  it("ページ番号の引数は保たなくてよい", () => {
    const html = `<html><body><a rel="next" href="/event/index.html?all=all&page=2">次へ</a></body></html>`;
    expect(findNextPage(html, "https://www.nagoya-u.ac.jp/event/index.html?all=all")).toBe("https://www.nagoya-u.ac.jp/event/index.html?all=all&page=2");
    expect(findNextPage(html, "https://www.nagoya-u.ac.jp/event/index.html?all=all&page=1")).toBe("https://www.nagoya-u.ac.jp/event/index.html?all=all&page=2");
  });
});

describe("日付の部品をつなぐ", () => {
  it("datePartJoin が配列なら部品の間ごとに使う（名古屋の国際会議の表: 年・開始日・終了日）", () => {
    const html = `<html><body><table class="c-table">
      <tr><th>開催年</th><th>開始日</th><th>終了日</th><th>会議名</th><th>会場名</th><th>総参加者数</th></tr>
      <tr><td>2027</td><td>3/4</td><td>3/6</td><td><a href="https://www.ipsj.or.jp/event/taikai/89/">情報処理学会 第89回全国大会</a></td><td>名城大学 天白キャンパス</td><td>3,000</td></tr>
      <tr><td>2026</td><td>12/28</td><td>1/5</td><td><a href="https://example.jp/x">年をまたぐ会議</a></td><td>名古屋国際会議場</td><td>100</td></tr>
    </table></body></html>`;
    const ev = extractCalendar(html, {
      mode: "selectors", itemSelector: "table.c-table tr", nameSelector: "td a",
      datePartSelectors: ["td:nth-child(1)", "td:nth-child(2)", "td:nth-child(3)"], datePartJoin: ["/", "〜"], venueSelector: "td:nth-child(5)",
    }, { url: "https://www.nagoya-info.jp/convention/calender/general.html", refDate: "2026-12-28" });
    expect(ev.map((e) => [e.name, e.start, e.end, e.venueName])).toEqual([
      ["情報処理学会 第89回全国大会", "2027-03-04", "2027-03-06", "名城大学 天白キャンパス"],
      ["年をまたぐ会議", "2026-12-28", "2027-01-05", "名古屋国際会議場"],
    ]);
  });

  it("配列でつなぐとき、終了日の部品が無ければ 1 日の催しとして読む（北九州観光コンベンション協会）", () => {
    const html = `<html><body><section><div class="events">
      <article><a href="https://hello-kitakyushu.or.jp/event/a"><div class="content"><p class="event_label"><span class="event_label_place">北九州メッセ</span></p>
        <div class="event_date"><p class="event_date_start"><span class="year">2026</span><span class="md">12.31</span></p><p class="event_date_end"><span class="year">2027</span><span class="md">1.1</span></p></div><h3>年越しライブ</h3></div></a></article>
      <article><a href="https://hello-kitakyushu.or.jp/event/b"><div class="content"><p class="event_label"><span class="event_label_place">会議場</span></p>
        <div class="event_date"><p class="event_date_start"><span class="year">2027</span><span class="md">1.17</span></p></div><h3>出初式</h3></div></a></article>
    </div></section></body></html>`;
    const ev = extractCalendar(html, {
      mode: "selectors", itemSelector: "article", nameSelector: "h3",
      datePartSelectors: [".event_date_start .year", ".event_date_start .md", ".event_date_end .year", ".event_date_end .md"], datePartJoin: [".", "~", "."], venueSelector: ".event_label_place",
    }, { url: "https://hello-kitakyushu.or.jp/event/", refDate: "2026-12-28" });
    expect(ev.map((e) => [e.name, e.start, e.end, e.venueName])).toEqual([
      ["年越しライブ", "2026-12-31", "2027-01-01", "北九州メッセ"],
      ["出初式", "2027-01-17", "2027-01-17", "会議場"],
    ]);
  });

  it("会場を【会場】の後ろから取り出す（福岡観光コンベンションビューロー）", () => {
    const html = `<html><body><div class="new-tb"><table><tbody>
      <tr><th>2027年01月15日～01月16日</th><td><a href="https://www.ochisangyo.co.jp/event/">新春アイラブホームフェア2027 in福岡</a><br>【会場】：マリンメッセ福岡Ａ館<br>【主催】：越智産業株式会社</td></tr>
    </tbody></table></div></body></html>`;
    const ev = extractCalendar(html, {
      mode: "selectors", itemSelector: ".new-tb tr", nameSelector: "td a", dateSelector: "th", venueSelector: "td", venuePattern: "【会場】[:：]\\s*([^【]+?)\\s*(?:【|$)",
    }, { url: "https://www.welcome-fukuoka.or.jp/search_page/convention.php", refDate: "2026-12-28" });
    expect(ev.map((e) => [e.name, e.start, e.end, e.venueName])).toEqual([["新春アイラブホームフェア2027 in福岡", "2027-01-15", "2027-01-16", "マリンメッセ福岡A館"]]);
  });
});

describe("題名の末尾の会期", () => {
  const html = `<html><body><div id="calendar-list"><ul>
    <li><div class="event-date">2027年08月05日(木)<br><span class="event-category">協賛・後援</span></div>
      <div class="event-title"><a href="https://www.jsac.or.jp/~orgmicro/">第44回 合同シンポジウム（2027年8月5日(木)～6日(金)）</a><br>日本大学 理工学部</div></li>
    <li><div class="event-date">2027年06月04日(金)<br><span class="event-category">協賛・後援</span></div>
      <div class="event-title"><a href="https://www.ssocj.jp/event/">第92回有機合成化学協会関東支部シンポジウム（千葉シンポジウム）</a></div></li>
  </ul></div></body></html>`;
  const cfg = { mode: "selectors" as const, itemSelector: "#calendar-list li", nameSelector: ".event-title a", dateSelector: ".event-date", categorySelector: ".event-category", rangeFromName: true };

  it("rangeFromName なら題名のかっこから終了日を取り、かっこを題名から除く（日本薬学会）", () => {
    const ev = extractCalendar(html, cfg, { url: "https://www.pharm.or.jp/events/", refDate: "2026-12-28" });
    expect(ev.map((e) => [e.name, e.start, e.end])).toEqual([
      ["第44回 合同シンポジウム", "2027-08-05", "2027-08-06"],
      ["第92回有機合成化学協会関東支部シンポジウム(千葉シンポジウム)", "2027-06-04", "2027-06-04"],
    ]);
  });

  it("rangeFromName が無ければ題名はそのまま", () => {
    const ev = extractCalendar(html, { ...cfg, rangeFromName: undefined }, { url: "https://www.pharm.or.jp/events/", refDate: "2026-12-28" });
    expect(ev[0].end).toBe("2027-08-05");
    expect(ev[0].name).toContain("2027年8月5日");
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

describe("会場ごとの設定（selectors）", () => {
  const ctx = (url: string) => ({ url, refDate: "2026-12-01" });

  it("題名と「開催日」の表を読む（国立京都国際会館型）", () => {
    const html = `<div class="kicc-EventArchive__List"><div class="kicc-EventArchive__Item">
      <div class="kicc-EventArchive__ItemTitle">第56回日本皮膚免疫アレルギー学会学術大会</div>
      <div class="kicc-EventArchive__ItemData"><table><tbody>
        <tr><th>開催日</th><td>2026年12月18日（金）～20日（日）</td></tr>
        <tr><th>連絡先</th><td>運営事務局 E-mail：info@example.jp</td></tr>
        <tr><th>URL</th><td><a href="https://jscia56.example.jp/">https://jscia56.example.jp/</a></td></tr>
      </tbody></table></div></div></div>`;
    const ev = extractCalendar(html, { mode: "selectors", itemSelector: "div.kicc-EventArchive__Item", nameSelector: ".kicc-EventArchive__ItemTitle" }, ctx("https://www.icckyoto.or.jp/?post_type=event&ondate=2026-12"));
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ name: "第56回日本皮膚免疫アレルギー学会学術大会", start: "2026-12-18", end: "2026-12-20", url: "https://jscia56.example.jp/" });
  });

  it("定義リストの「開催日」を読む（奈良県コンベンションセンター型）", () => {
    const html = `<div class="event_data"><h4><a href="https://ipb.example.jp/">第42回国際生物学賞受賞記念講演会・シンポジウム</a></h4>
      <dl><dt>開催日</dt><dd>2026年12月19日（土）～ 12月20日（日）</dd><dt>問合せ</dt><dd>奈良先端科学技術大学院大学</dd></dl></div>`;
    const ev = extractCalendar(html, { mode: "selectors", itemSelector: "div.event_data", nameSelector: "h4" }, ctx("https://nara-cc.jp/"));
    expect(ev[0]).toMatchObject({ name: "第42回国際生物学賞受賞記念講演会・シンポジウム", start: "2026-12-19", end: "2026-12-20", url: "https://ipb.example.jp/" });
  });

  it("題名の要素に入った日付と分類の文字列を題名から除く（マイドームおおさか型）", () => {
    const html = `<ul><li class="splide__slide"><a href="https://tomica.example.jp/"><p class="-txt"> TOMICA OWNERS MEETING <time>2026.12.25 〜12.27</time><br><span class="c-txt-ctg">イベント</span></p></a></li></ul>`;
    const ev = extractCalendar(html, { mode: "selectors", itemSelector: "li.splide__slide", nameSelector: "p.-txt", dateSelector: "time", categorySelector: "span.c-txt-ctg" }, ctx("https://www.mydome.jp/"));
    expect(ev[0]).toMatchObject({ name: "TOMICA OWNERS MEETING", start: "2026-12-25", end: "2026-12-27", url: "https://tomica.example.jp/", hints: ["イベント"] });
  });

  it("複合施設の一覧から会場内の場所で絞る（ナレッジキャピタル型）", () => {
    const card = (place: string, title: string, href: string) =>
      `<a class="card-list-block" href="${href}"><p class="card-list-block__name">${place}</p><p class="card-list-block__ttl">${title}</p><p class="card-list-block__period"><time>2026.12.12</time><time>2026.12.13</time></p></a>`;
    const html = card("無印良品", "チョコレート試食会", "/event/1/") + card("ナレッジキャピタルコングレコンベンションセンター", "あましん Green Tech 2026", "/event/2/");
    const ev = extractCalendar(
      html,
      { mode: "selectors", itemSelector: "a.card-list-block", nameSelector: ".card-list-block__ttl", dateSelector: ".card-list-block__period", hallSelector: ".card-list-block__name", hallPattern: "ナレッジ|コングレ" },
      ctx("https://kc-i.jp/Calendar/index.html"),
    );
    expect(ev.map((e) => [e.name, e.start, e.end, e.url])).toEqual([["あましん Green Tech 2026", "2026-12-12", "2026-12-13", "https://kc-i.jp/event/2/"]]);
  });

  it("京都リサーチパーク: カード全体がリンクで、開始日と終了日が別の要素", () => {
    const html = `<ul><li><a class="sw-CardNavA" href="detail/5778.html"><span class="sw-CardNavA_Label">イベント</span>
      <div class="sw-CardNavA_Date"><div class="sw-CardNavA_DataStart">12/18 <span>(金)</span></div><div class="sw-CardNavA_To"></div><div class="sw-CardNavA_DateEnd">12/19 <span>(土)</span></div></div>
      <div class="sw-CardNavA_Text"> IMPACT FLOW KYOTO ファイナルピッチ</div></a></li></ul>`;
    const ev = extractCalendar(
      html,
      { mode: "selectors", itemSelector: "a.sw-CardNavA", nameSelector: ".sw-CardNavA_Text", dateSelector: ".sw-CardNavA_Date", categorySelector: ".sw-CardNavA_Label" },
      { url: "https://www.krp.co.jp/events/", refDate: "2026-12-14" },
    );
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ name: "IMPACT FLOW KYOTO ファイナルピッチ", start: "2026-12-18", end: "2026-12-19", url: "https://www.krp.co.jp/events/detail/5778.html", hints: ["イベント"] });
  });

  it("京都大学: 開催地がキャンパスのものだけを残す", () => {
    const item = (title: string, date: string, venue: string) => `<article class="node-list"><a class="node-list__link" href="/ja/event/x"><div class="field--name-field-category"><div class="field__item">研究</div></div>
      <h2 class="node-list__title"><span>${title}</span></h2><div class="field--name-field-event-date"><div class="field__items"><div class="field__item">${date}</div></div></div>
      <div class="field--name-field-venue"><div class="field__item">${venue}</div></div></a></article>`;
    const html = item("量子科学とAIの最先端", "2026年12月16日 〜 2026年12月17日", "吉田キャンパス") + item("東京での講演会", "2026年12月20日", "その他の地域");
    const ev = extractCalendar(
      html,
      { mode: "selectors", itemSelector: "article.node-list", nameSelector: ".node-list__title", dateSelector: ".field--name-field-event-date .field__items", linkSelector: "a.node-list__link", hallSelector: ".field--name-field-venue .field__item", categorySelector: ".field--name-field-category .field__item", hallPattern: "キャンパス" },
      { url: "https://www.kyoto-u.ac.jp/ja/event", refDate: "2026-12-14" },
    );
    expect(ev.map((e) => [e.name, e.start, e.end, e.hall])).toEqual([["量子科学とAIの最先端", "2026-12-16", "2026-12-17", "吉田キャンパス"]]);
  });

  it("幕張メッセ型（li.eventInr）を項目の部品で読む", () => {
    const html = `<ul><li class="eventInr"><a href="/event/detail/8933"><div class="rightCont"><p class="category">学会・会議</p><p class="date">2026.12.17(木) 〜 2026.12.20(日)</p><p class="eventTit">第73回日本臨床検査医学会学術集会</p><p class="target">一般</p></div></a></li></ul>`;
    const ev = extractCalendar(html, { mode: "selectors", itemSelector: "li.eventInr", nameSelector: ".eventTit", dateSelector: ".date", categorySelector: ".category" }, ctx("https://www.m-messe.co.jp/event/"));
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ name: "第73回日本臨床検査医学会学術集会", start: "2026-12-17", end: "2026-12-20", url: "https://www.m-messe.co.jp/event/detail/8933" });
  });

  it("題名で除く（貸切の PRIVATE など）", () => {
    const html = `<ul><li><span>2026年12月18日</span><a href="/d/1">BUCK∞TICK</a></li><li><span>2026年12月16日</span><a href="/d/2">PRIVATE</a></li></ul>`;
    const ev = extractCalendar(html, { mode: "blocks", excludePattern: "^PRIVATE$" }, ctx("https://www.kih.co.jp/kokusaihall/event/index"));
    expect(ev.map((e) => e.name)).toEqual(["BUCK∞TICK"]);
  });

  it("リンク先で絞る（トップページのお知らせを除く）", () => {
    const html = `<ul><li><span>2026年12月19日〜20日</span><a href="https://www.atc-co.com/event/bazaar/">アート&てづくりバザール</a></li>
      <li><span>2026年12月11日</span><a href="https://www.atc-co.com/blog/xmas/">クリスマスの過ごし方</a></li></ul>`;
    const ev = extractCalendar(html, { mode: "blocks", linkPattern: "atc-co\\.com/event/" }, ctx("https://www.atc-co.com/"));
    expect(ev.map((e) => e.name)).toEqual(["アート&てづくりバザール"]);
  });
});

describe("1 日ずつ並ぶ表示をまとめる", () => {
  it("名前と URL が同じで日付が続くものを 1 件にする", () => {
    const d = (start: string) => ({ name: "JSBC SNOWTOWN", url: "https://x.example/", start, end: start, extractor: "html:blocks" });
    const out = mergeDailyRepeats([d("2026-12-01"), d("2026-12-02"), d("2026-12-03"), d("2026-12-10"), d("2026-12-10")]);
    expect(out.map((e) => [e.start, e.end])).toEqual([
      ["2026-12-01", "2026-12-03"],
      ["2026-12-10", "2026-12-10"],
    ]);
  });
});

describe("インテックス大阪の催事カード", () => {
  it("年と月日が別の要素に分かれた会期と、号館の一覧を読む", () => {
    const html = readFileSync(new URL("./fixtures/intex-osaka.html", import.meta.url), "utf8");
    const ev = extractCalendar(
      html,
      { mode: "selectors", itemSelector: ".event-banner-box", nameSelector: ".event-ttl", dateSelector: ".held-period", hallSelector: ".event-place-list", categorySelector: ".event-tag", organizerSelector: ".event-info-name dd", linkSelector: ".detail-set-txt a[href^=http]" },
      { url: "https://www.intex-osaka.com/jp/event/", refDate: "2026-12-15" },
    );
    expect(ev.map((e) => [e.name, e.start, e.end])).toEqual([
      ["AI World 2026 冬 大阪", "2026-12-16", "2026-12-18"],
      ["~ガーデニング愛の祭典~花友フェスタ", "2026-12-19", "2026-12-19"],
      ["年越し見本市", "2026-12-30", "2027-01-02"],
    ]);
    expect(ev[0].hall).toBe("1号館 2号館");
    expect(ev[0].organizerName).toBe("AI World 実行委員会");
    expect(ev[0].url).toBe("https://www.bizcrew.jp/expo/ai-osaka");
    expect(ev[1].hints).toEqual(["イベント・コンサート"]);
  });
});

describe("京都パルスプラザの月別の表", () => {
  const url = "https://www.pulseplaza.jp/event/index.php?y=2027&m=1";
  const opts = { url, refDate: "2026-12-25" };

  it("閉じタグの無い <colgroup> があっても表として読み、催事名にリンクの無い行も取る", () => {
    const ev = extractCalendar(fx("pulseplaza-2027-01.html"), { mode: "table" }, opts);
    expect(ev.map((e) => e.name)).toEqual([
      "ウィッグユキ展示会",
      "府民リフォーム祭",
      "第27回20歳と新年を祝う集い",
      "第110回 大原ビックフェスティバル 記念大会",
      "鳥フェス京都2027",
      "INTERIOR FESTA 2027 in Kyoto",
    ]);
    const interior = ev.find((e) => e.name.startsWith("INTERIOR"))!;
    expect(interior).toMatchObject({ start: "2027-01-29", end: "2027-01-30", hall: "第2展示場", organizerName: "(株)ツカサ" });
    expect(interior.url).toBeUndefined();
    expect(ev.find((e) => e.name.startsWith("府民"))).toMatchObject({ start: "2027-01-09", end: "2027-01-11" });
  });

  it("会場の列は画像の alt を読み、主催の列から電話番号を除く", () => {
    const ev = extractCalendar(fx("pulseplaza-2027-01.html"), { mode: "table" }, opts);
    const ohara = ev.find((e) => e.name.includes("大原"))!;
    expect(ohara.hall).toBe("大展示場、第1展示場、第2展示場");
    expect(ohara.organizerName).toBe("大原種苗(株)");
    expect(ohara.url).toBe("http://www.m-ohara.co.jp/");
    for (const e of ev) expect(e.organizerName ?? "").not.toMatch(/TEL/);
  });
});

describe("みやこめっせの一覧（POST の窓口が返す HTML）", () => {
  it("開催予定の全件を読み、休館のお知らせは除く", () => {
    const ev = extractCalendar(fx("miyakomesse-list.html"), { mode: "blocks", excludePattern: "休館" }, { url: "https://www.miyakomesse.jp/event/js/apiRequest.php", refDate: "2026-12-25" });
    const names = ev.map((e) => e.name);
    expect(names).toContain("第7回「掌の会」展");
    expect(names).toContain("dancyu祭2027 in 京都");
    expect(names.some((n) => n.includes("休館"))).toBe(false);
    expect(ev).toHaveLength(7);
    expect(ev.find((e) => e.name.includes("TRADITION for TOMORROW"))).toMatchObject({ start: "2027-01-23", end: "2027-03-22", url: "https://www.miyakomesse.jp/event/2027/03/005938.html" });
  });
});

describe("月別ページの月", () => {
  const cfg = { months: { template: "https://www.pulseplaza.jp/event/index.php?y={yyyy}&m={m}", count: 4 } };

  it("年をまたぐ月別ページの URL と月を作る", () => {
    expect([...templateMonthPages(cfg, "2026-12-25")]).toEqual([
      ["https://www.pulseplaza.jp/event/index.php?y=2027&m=1", "2027-01"],
      ["https://www.pulseplaza.jp/event/index.php?y=2027&m=2", "2027-02"],
      ["https://www.pulseplaza.jp/event/index.php?y=2027&m=3", "2027-03"],
    ]);
    expect(monthPages(cfg, "https://www.pulseplaza.jp/event/index.php", "2026-12-25")).toHaveLength(4);
  });

  it("催事の無い先の月を開くと別の月の一覧が返るサイトでは、その月にかからない催事を除く", () => {
    // ?y=2027&m=3 を開いたのに 1 月の一覧が返った場合（年の無い日付は URL の年で読まれる）
    const ev = extractCalendar(fx("pulseplaza-2027-01.html"), { mode: "table" }, { url: "https://www.pulseplaza.jp/event/index.php?y=2027&m=3", refDate: "2026-12-25" });
    expect(ev.length).toBe(6);
    expect(keepEventsInMonth(ev, "2027-03")).toEqual([]);
    expect(keepEventsInMonth(ev, "2027-01")).toHaveLength(6);
  });

  it("月をまたぐ会期は、その月にかかれば残す", () => {
    const ev = [
      { name: "a", start: "2027-01-23", end: "2027-03-22" },
      { name: "b", start: "2027-03-01", end: "2027-03-01" },
      { name: "c", start: "2027-04-01", end: "2027-04-02" },
    ] as any;
    expect(keepEventsInMonth(ev, "2027-02").map((e) => e.name)).toEqual(["a"]);
    expect(keepEventsInMonth(ev, "2027-03").map((e) => e.name)).toEqual(["a", "b"]);
  });
});

it("2ページ目が失敗した場合は収集済みの件数とハッシュを維持する", async () => {
  const { createTestDb } = await import("../scripts/sqlite-d1");
  const { crawlSource } = await import("../src/ingest/crawl");
  const db = createTestDb();
  const read = () => db.prepare("SELECT * FROM sources WHERE id='s-gco-calendar'").first<import("../src/db").SourceRow>();
  const src = (await read())!;
  const result = await crawlSource({ DB: db, CONTACT_URL: "https://example.org" } as import("../src/env").Env,
    { ...src, url: "https://example.org/events", config: '{"maxPagesPerMonth":2}' }, {
      budget: { remaining: 12 }, sleep: async () => {}, allowPartial: true,
      fetchFn: async input => {
        const url = String(input);
        if (url.includes("robots.txt")) return new Response("User-agent: *\\nAllow: /");
        if (url.includes("page=2")) return new Response("", { status: 500 });
        return new Response('<html><body><a rel="next" href="?page=2">次へ</a></body></html>');
      },
    });
  expect(result.httpStatus).toBe(500);
  expect(result.outcome).toBe("error");
  expect((await read())!.content_hash).toBe(src.content_hash);
  expect((await read())!.last_count).toBe(src.last_count);
});

it("薬学会の会場を保存して通常の東京検索で返す", async () => {
  const { createTestDb } = await import("../scripts/sqlite-d1");
  const { loadLookup, storeEvents } = await import("../src/ingest/store");
  const { searchEvents } = await import("../src/api/search");
  const db = createTestDb();
  const src = (await db.prepare("SELECT * FROM sources WHERE id='s-pharm'").first<import("../src/db").SourceRow>())!;
  const raw = extractCalendar('<div id="calendar-list"><ul><li><div class="event-date">2027年03月25日(木)</div><div class="event-title"><a href="/ev">日本薬学会第147年会（東京）（2027年3月25日(木)～28日(日)）</a><br>東京都八王子市</div></li></ul></div>',
    JSON.parse(src.config!).calendar, { url:src.url, refDate:"2026-12-28" });
  expect(raw[0].venueName).toBe("東京都八王子市");
  await storeEvents(db, src, raw, src.url, await loadLookup(db));
  const found = await searchEvents(db, {pref:"13", from:"2027-03-28", to:"2027-03-28"});
  expect(found.items).toHaveLength(1);
});
it("計測自動制御学会の会場と終了日を補う", async () => {
  const { applySocietyDetail } = await import("../src/ingest/extract/calendar");
  const ev = { name:"学会", start:"2027-01-07", extractor:"html:table" };
  applySocietyDetail(ev, '<div class="post-content"><h3>会 場</h3><p>東京都およびZoom</p><h3>期 日</h3><p>2027年1月7日～8日</p></div>', "2026-12-28");
  expect(ev).toMatchObject({end:"2027-01-08", venueName:"東京都およびZoom", attendanceMode:"mixed"});
});

describe("沖縄コンベンションセンターの印刷用ページ（期日は日だけ）", () => {
  it("URL の年月で日付を補う", () => {
    const ev = extractCalendar(fx("okinawa-eventprint-2027-01.html"), { mode: "table" }, { url: "https://www.oki-conven.jp/eventprint/?eventYear=2027&eventMonth=1", refDate: "2026-12-28" });
    expect(ev.map((e) => e.start)).toEqual(["2027-01-09", "2027-01-11", "2027-01-24"]);
    expect(ev[0].name).toBe("屋根・外壁塗り替え勉強会");
    expect(ev[2].name).toContain("医療DXセミナー");
  });
});

describe("学会の行事表（#36）", () => {
  it("開催年の列が年の最初の行にしか無い表は、前の行の年を引き継ぐ（日本生化学会）", () => {
    const html = `<table><thead><tr><th>開催年</th><th>開催月日</th><th>集会名称</th><th>本会の共催・協賛・後援</th></tr></thead><tbody>
      <tr><td>2027年</td><td>11月21日～11月25日</td><td><a href="/calendar_list/ips2027">第17回国際ペプチドシンポジウム</a></td><td>共催</td></tr>
      <tr><td></td><td>9月19日～9月23日</td><td><a href="/calendar_list/iubmb">The 27th IUBMB Congress 2027</a></td><td></td></tr>
      <tr><td>2026年</td><td>12月22日</td><td><a href="/calendar_list/jsps">男女共同参画推進シンポジウム</a></td><td></td></tr>
    </tbody></table>`;
    const ev = extractCalendar(html, { mode: "table" }, { url: "https://www.jbsoc.or.jp/calendar", refDate: "2026-12-28" });
    expect(ev.map((e) => [e.name, e.start, e.end])).toEqual([
      ["第17回国際ペプチドシンポジウム", "2027-11-21", "2027-11-25"],
      ["The 27th IUBMB Congress 2027", "2027-09-19", "2027-09-23"],
      ["男女共同参画推進シンポジウム", "2026-12-22", "2026-12-22"],
    ]);
  });

  it("「日程・研究会・会場」の研究会の日程表を読む（日本音響学会）", () => {
    const html = `<table><thead><tr><th>日程</th><th>研究会</th><th>会場</th></tr></thead><tbody>
      <tr><td>4月</td></tr>
      <tr><td>2027/4/22</td><td>建築音響研究会</td><td><p>オンライン開催(Zoom)</p></td></tr>
      <tr><td>2027/6/5-6/6</td><td>超音波研究会</td><td><p>日本大学（駿河台キャンパス）</p></td></tr>
    </tbody></table>`;
    const ev = extractCalendar(html, { mode: "table" }, { url: "https://acoustics.jp/events/schedule/", refDate: "2026-12-28" });
    expect(ev.map((e) => [e.name, e.start, e.end])).toEqual([
      ["建築音響研究会", "2027-04-22", "2027-04-22"],
      ["超音波研究会", "2027-06-05", "2027-06-06"],
    ]);
    expect(ev[1].hall).toContain("日本大学");
  });
});

describe("見出し付きの会期が並ぶ催し（#172 の大分の確認）", () => {
  it("「【ゆず湯】12月22日【ざぼん湯】1月1日〜3日」を見出しごとの会期に分け、間の日を開催日にしない", () => {
    const html = `<main><article class="listGroupUnit__art"><a href="https://i-oita.net/beppu/event/109156/" class="listGroupUnit__link">
      <p class="listGroupUnit__area">別府市</p>
      <p class="listGroupUnit__time">【ゆず湯】2026年12月22日(火)<br /> 【ざぼん湯】2027年1月1日(金・祝)～3日(日)</p>
      <h2 class="listGroupUnit__artTtl">別府市営温泉 冬至「ゆず湯」・正月三が日「ざぼん湯」</h2></a></article>
      <article class="listGroupUnit__art"><a href="https://i-oita.net/oita/event/1/" class="listGroupUnit__link">
      <p class="listGroupUnit__time">2027年1月1日(金・祝)～3日(日)</p>
      <h2 class="listGroupUnit__artTtl">高崎山自然動物園 じゃんけん大会</h2></a></article></main>`;
    const ev = extractCalendar(html, {}, { url: "https://i-oita.net/event/", refDate: "2026-12-20" });
    expect(ev.map((e) => [e.name, e.start, e.end])).toEqual([
      ["別府市営温泉 冬至「ゆず湯」・正月三が日「ざぼん湯」（ゆず湯）", "2026-12-22", "2026-12-22"],
      ["別府市営温泉 冬至「ゆず湯」・正月三が日「ざぼん湯」（ざぼん湯）", "2027-01-01", "2027-01-03"],
      ["高崎山自然動物園 じゃんけん大会", "2027-01-01", "2027-01-03"],
    ]);
  });
});
