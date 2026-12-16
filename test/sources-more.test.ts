// 2026-12-15 に追加した巡回先の読み取り（年の見出し・お知らせ記事の除外・会期と会場が 1 つの文にあるもの）
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { extractCalendar } from "../src/ingest/extract/calendar";
import { extractJsonList } from "../src/ingest/extract/jsonlist";
import { sourceCategory } from "../src/api/routes";

const sources = JSON.parse(readFileSync(new URL("../data/sources.json", import.meta.url), "utf8")).sources as any[];
const src = (id: string) => sources.find((s) => s.id === id);
const ref = "2026-12-15";

describe("追加した巡回先", () => {
  it("大阪観光局 MICE カレンダー: 見出しの年を月日だけの会期に使い、過去開催の表は読まない", () => {
    const html = `<div class="news_bpx">
      <section class="js-calendar-current">
        <div class="p-event-calendar"><h2>2026年</h2><table class="p-event-calendar-list"><thead><tr><th>会期</th><th>イベント名</th></tr></thead><tbody>
          <tr class="news_item"><td class="news_date">12/28 〜 01/05</td><td class="news_ttl"><a href="https://example.jp/a">年末年始フェア</a></td></tr>
        </tbody></table></div>
        <div class="p-event-calendar"><h2>2027年</h2><table class="p-event-calendar-list"><thead><tr><th>会期</th><th>イベント名</th></tr></thead><tbody>
          <tr class="news_item"><td class="news_date">01/28 〜 01/30</td><td class="news_ttl"><a href="https://p-forest.co.jp/jscrt60/index.html">第60回日本臨床腎移植学会</a></td></tr>
          <tr class="news_item"><td class="news_date">05/21 〜 05/23</td><td class="news_ttl">日本ロービジョン学会学術総会</td></tr>
        </tbody></table></div>
      </section>
      <section class="js-calendar-archive">
        <div class="p-event-calendar"><h2>2022年 過去開催情報</h2><table class="p-event-calendar-list"><tbody>
          <tr class="news_item"><td class="news_date">04/20 〜 04/23</td><td class="news_ttl"><a href="https://www.intermold.jp/top/">金属プレス加工技術展2022</a></td></tr>
        </tbody></table></div>
      </section></div>`;
    const ev = extractCalendar(html, src("s-osaka-mice").config.calendar, { url: src("s-osaka-mice").url, refDate: ref });
    expect(ev.map((e) => [e.name, e.start, e.end])).toEqual([
      ["年末年始フェア", "2026-12-28", "2027-01-05"],
      ["第60回日本臨床腎移植学会", "2027-01-28", "2027-01-30"],
      ["日本ロービジョン学会学術総会", "2027-05-21", "2027-05-23"],
    ]);
    expect(ev[1].url).toBe("https://p-forest.co.jp/jscrt60/index.html");
    expect(sourceCategory(src("s-osaka-mice"))).toBe("aggregator");
  });

  it("札幌ドーム: 同じ一覧に並ぶお知らせ記事（/information/）は除く", () => {
    const html = `<ul>
      <li><p class="date">2027.01.10</p><p class="ttl">Bruno Mars – The Romantic Tour in Japan</p></li>
      <li><a href="https://www.sapporo-dome.co.jp/information/2026/12/11/28065/"><p class="date">2026/12/11</p><p>『ぴあPresents さっぽろ冬まつり in プレミストドーム』を初開催!</p></a></li>
    </ul>`;
    const ev = extractCalendar(html, { mode: "blocks", excludeLinkPattern: "/information/" }, { url: "https://www.sapporo-dome.co.jp/", refDate: ref });
    expect(ev.map((e) => e.name)).toEqual(["Bruno Mars – The Romantic Tour in Japan"]);
  });

  it("日本セラミックス協会: バナーの「会期：… 会場：…」から会期と会場を読む", () => {
    const html = `<div id="mainimage"><ul class="slides">
      <li><a href="https://nenkai2027.ceramic.or.jp/"><span class="news-text"><span class="news-title">2027年年会</span><span class="news-content">会期：2027年3月8日（月）～10日（水）<br>会場：京都大学 吉田キャンパス　<br>研究発表申込：2026/11/10（火）14:00～2026/12/08（火）14:00 </span></span></a></li>
      <li><a href="https://www.ceramic.or.jp/ceramics/contest.html"><span class="news-text"><span class="news-title">「こんなところに!<br> セラミックス」</span><span class="news-content">静止画・動画コンテスト</span></span></a></li>
      <li><a href="https://fall40.ceramic.or.jp/"><span class="news-text"><span class="news-title">第40回秋季シンポジウム</span><span class="news-content">会期: 2027年9月8日（水）～10日（金）  <br>会場：長崎大学(文教キャンパス) </span></span></a></li>
    </ul></div>`;
    const ev = extractCalendar(html, src("s-ceramic").config.calendar, { url: "https://www.ceramic.or.jp/", refDate: ref });
    expect(ev.map((e) => [e.name, e.start, e.end, e.venueName])).toEqual([
      ["2027年年会", "2027-03-08", "2027-03-10", "京都大学 吉田キャンパス"],
      ["第40回秋季シンポジウム", "2027-09-08", "2027-09-10", "長崎大学(文教キャンパス)"],
    ]);
  });

  it("情報処理学会（NAS 経由）: トップの「イベント」欄の 1 文から題名・会期・会場を分ける", () => {
    const html = `<section class="eventTopicsSect"><h2 class="sectHdg">イベント</h2><ul class="eventTopicsList">
      <li class="-new"><a href="https://www.ipsj.or.jp/aisymposium/"><article><div class="thumbnail"></div><div class="body"><p>AIシンポジウム 会期：2027年1月15日（金） 会場：一橋大学 一橋講堂<br><br></p></div></article></a></li>
    </ul></section>
    <section class="eventTopicsSect"><h2 class="sectHdg">ピックアップ［会員の声］</h2><ul class="eventTopicsList"><li><a href="pickup/a.html"><article><div class="body"><p>学会とは同好の士がワクワクしながら活躍できるように作ったコミュニティ</p></div></article></a></li></ul></section>`;
    const ev = extractCalendar(html, src("s-ipsj").config.calendar, { url: "https://www.ipsj.or.jp/", refDate: ref });
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ name: "AIシンポジウム", start: "2027-01-15", end: "2027-01-15", venueName: "一橋大学 一橋講堂", url: "https://www.ipsj.or.jp/aisymposium/" });
  });

  it("会場・主催者・大学・まとめサイトの区別", () => {
    expect(sourceCategory(src("s-tokyo-dome"))).toBe("venue");
    expect(sourceCategory(src("s-ceramic"))).toBe("organizer");
    expect(sourceCategory(src("s-kyushu-u"))).toBe("institution");
    expect(sourceCategory(src("s-evesul"))).toBe("aggregator");
  });

  it("電子情報通信学会（NAS 経由）: イベント日程一覧の表から期日・名称・開催地・主催を読む", () => {
    const row = (type: string, date: string, name: string, href: string, venue: string, sponsor: string) =>
      `<tr><td class="column-type"><div class="event-list-data type09">${type}</div></td><td class="column-date"><div class="event-list-data">${date}<br></div></td><td class="column-name"><div class="event-list-data"><a href="${href}">${name}</a></div></td><td class="column-venue"><div class="event-list-data">${venue}</div></td><td class="column-sponsor"><div class="event-list-data">${sponsor}</div></td></tr>`;
    const html = `<table class="event-list-table"><thead class="event-list-header"><tr><th class="column-type"><div class="event-list-header-name">種別</div></th><th class="column-date"><div class="event-list-header-name">期日</div></th><th class="column-name"><div class="event-list-header-name">名称</div></th><th class="column-venue"><div class="event-list-header-name">開催地</div></th><th class="column-sponsor"><div class="event-list-header-name">主催</div></th></tr></thead><tbody class="event-list-body">
      ${row("他学会等イベント", "2026-12-14 ~ 2026-12-15", "The 3rd International Symposium on Photonic Computing【協賛】（※）", "https://www.photoniccomputing.jp/en/activities/2026_12_14_symposium.php", "早稲田大学国際会議場 井深大記念ホール（東京都新宿区西早稲田1-20-14） 現地開催とオンライン聴講", "光コンピューティング研究会")}
      ${row("他学会等イベント", "2026-12-15", "研究会", "https://example.jp/b", "オンライン開催", "一般社団法人日本機械学会")}
    </tbody></table>`;
    const ev = extractCalendar(html, src("s-ieice").config.calendar, { url: src("s-ieice").url, refDate: ref });
    expect(ev).toHaveLength(2);
    expect(ev[0]).toMatchObject({ name: "The 3rd International Symposium on Photonic Computing", start: "2026-12-14", end: "2026-12-15", organizerName: "光コンピューティング研究会" });
    expect(ev[0].venueName).toContain("東京都新宿区");
    expect(ev[1]).toMatchObject({ start: "2026-12-15", attendanceMode: "online" });
    expect(sourceCategory(src("s-ieice"))).toBe("aggregator");
  });

  it("日本化学会（NAS 経由）: カレンダーの events.json から題名・会期・会場・URL を読む", () => {
    const body = JSON.stringify({ status: 1, lastmodified: "2026-12-14T08:37:45+09:00", data: [
      { id: "45881", title: "第38回高分子ゲル研究討論会", url: "/event/calendar/2026/11/post2701-09.html", duration_str: "2027年01月18日(月)", genres: ["102", "0"], open: "2027-01-18T00:00:01+09:00", close: "2027-01-18T23:59:59+09:00", place: "東京大学武田ホール", dates: "1月18日(月)", eof: "1" },
      { id: "45884", title: "2026年度「膜学実験法　―人工膜編」講習会", url: "/event/calendar/2026/11/post2701-12.html", duration_str: "2027年01月27日(水)", open: "2027-01-27T00:00:01+09:00", close: "2027-01-28T23:59:59+09:00", place: "神戸大学瀧川記念学術交流会館2階大会議室〔アクセス〕https://www.kobe-u.ac.jp/guid/access/rokko/rokkodai-dai2.html" },
      { id: "1", title: "", open: "2027-02-01T00:00:01+09:00" },
    ] });
    const cfg = src("s-csj").config;
    const ev = extractJsonList(body, cfg.jsonList, { url: src("s-csj").url, refDate: ref });
    expect(ev).toHaveLength(2);
    expect(ev[0]).toMatchObject({ name: "第38回高分子ゲル研究討論会", start: "2027-01-18", end: "2027-01-18", venueName: "東京大学武田ホール", url: "https://www.chemistry.or.jp/event/calendar/2026/11/post2701-09.html", externalId: "45881", extractor: "json:list" });
    expect(ev[1]).toMatchObject({ start: "2027-01-27", end: "2027-01-28", venueName: "神戸大学瀧川記念学術交流会館2階大会議室" });
    expect(extractJsonList("<html></html>", cfg.jsonList, { url: src("s-csj").url, refDate: ref })).toEqual([]);
  });
});

describe("種データ（seed/seed.sql）", () => {
  it("data/sources.json のソースがすべて seed.sql に入っている（npm run seed:gen のし忘れを防ぐ）", () => {
    const seed = readFileSync(new URL("../seed/seed.sql", import.meta.url), "utf8");
    const missing = sources.filter((s) => !seed.includes(`'${s.id}'`)).map((s) => s.id);
    expect(missing).toEqual([]);
  });
});
