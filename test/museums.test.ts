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

describe("2026-12-16 見直した巡回先", () => {
  it("日本表面真空学会: 「日付：名前」の行から開始日を読み、（学会主催外）を題名から外す", () => {
    const s = src("s-jvss");
    const html = `<ul><li><a href="/ja/">ホーム</a></li>
      <li>2027-06-14：<a href="https://conference.wdc-jp.com/microscopy/conf2027/" target="_blank">日本顕微鏡学会第83回学術講演会（学会主催外）</a></li>
      <li>2027-01-19：<a href="/ja/events/detail/01205.html">次世代真空エレクトロニクス技術部会（FVE部会）第7回定例研究会</a></li></ul>`;
    const ev = extractCalendar(html, s.config.calendar, { url: s.url, refDate: ref });
    expect(ev.map((e) => [e.name, e.start, e.url])).toEqual([
      ["日本顕微鏡学会第83回学術講演会", "2027-06-14", "https://conference.wdc-jp.com/microscopy/conf2027/"],
      ["次世代真空エレクトロニクス技術部会(FVE部会)第7回定例研究会", "2027-01-19", "https://www.jvss.jp/ja/events/detail/01205.html"],
    ]);
  });

  it("大阪市立美術館: 展覧会カードの題名と会期を読み、中止は除く", () => {
    const s = src("s-osaka-art-museum");
    const card = (href: string, name: string, date: string) => `<a class="exhibit-content" href="${href}"><div class="content"><div class="title__exhibit fw-bold">${name}</div><div class="date">${date}</div></div></a>`;
    const html = `<div>${card("/special_exhibition/10344", "円山応挙　リアルの先へ 空間革命", "2027.02.06～04.04")}${card("/special_exhibition/8310", "【中止】第67回全関西美術展", "2022.02.05～02.15")}</div>`;
    const ev = extractCalendar(html, s.config.calendar, { url: s.url, refDate: ref });
    expect(ev.map((e) => [e.name, e.start, e.end])).toEqual([["円山応挙 リアルの先へ 空間革命", "2027-02-06", "2027-04-04"]]);
  });
});

describe("2026-12-16 音楽・芸術の拡充", () => {
  it("Zepp: 公演の詳細ページだけを取り、貸切と中止・延期は除く", () => {
    const s = src("s-zepp-namba");
    const html = `<div>${block("https://www.zepp.co.jp/hall/namba/schedule/single/?rid=162086", "森山直太朗", "2026 12.4 FRI")}
      ${block("https://www.zepp.co.jp/hall/namba/schedule/single/?rid=161186", "【公演中止】AKASAKI", "2026 12.27 SUN")}
      ${block("https://www.zepp.co.jp/hall/namba/schedule/single/?rid=168363", "Private", "2026 12.3 THU")}
      ${block("https://www.zepp.co.jp/hall/namba/news/", "年末年始の営業について", "2026 12.10")}</div>`;
    const ev = extractCalendar(html, s.config.calendar, { url: s.url, refDate: ref });
    expect(ev.map((e) => [e.name, e.start])).toEqual([["森山直太朗", "2026-12-04"]]);
  });

  it("Zepp の 9 館はどれも音楽の会場として登録する", () => {
    const zepp = sources.filter((x) => x.id.startsWith("s-zepp-"));
    expect(zepp.length).toBe(9);
    for (const s of zepp) {
      expect(s.status).toBe("active");
      expect(venues.find((v) => v.id === s.venue_id)?.default_genres).toEqual(["music"]);
    }
  });

  it("びわ湖ホール: トップの公演欄から詳細ページのあるものだけを取る", () => {
    const s = src("s-biwako-hall");
    const html = `<div>${block("https://www.biwako-hall.or.jp/performance/bve86", "びわ湖ホール声楽アンサンブル 第86回定期公演", "2027年3月27日（土）")}
      ${block("https://www.biwako-hall.or.jp/news/lineup2027", "2027年度びわ湖ホール自主事業ラインアップ発表！", "2026年12月9日")}</div>`;
    const ev = extractCalendar(html, s.config.calendar, { url: s.url, refDate: ref });
    expect(ev.map((e) => [e.name, e.start])).toEqual([["びわ湖ホール声楽アンサンブル 第86回定期公演", "2027-03-27"]]);
  });

  it("東京都庭園美術館: 題名の後ろの「開催中」「開催予定」を外す", () => {
    const s = src("s-teien-art");
    const html = `<div>${block("https://www.teien-art-museum.ne.jp/exhibition/20270116-0328_lithuania/", "愛を紡ぎ、祈りを刻む―リトアニアの手仕事― 開催予定", "2027.1.16 - 2027.3.28")}</div>`;
    const ev = extractCalendar(html, s.config.calendar, { url: s.url, refDate: ref });
    expect(ev.map((e) => [e.name, e.start, e.end])).toEqual([["愛を紡ぎ、祈りを刻む―リトアニアの手仕事―", "2027-01-16", "2027-03-28"]]);
  });

  it("aham.jp はあべのハルカス美術館として登録する", () => {
    const s = src("s-aham");
    expect(s.name).toContain("あべのハルカス美術館");
    expect(venues.find((v) => v.id === s.venue_id)?.pref_code).toBe("27");
  });
});

describe("2026-12-16 NAS 中継とセレクタ", () => {
  it("御園座: 「公演期間」の行から会期を読む（チケット発売日は拾わない）", () => {
    const s = src("s-misonoza");
    const html = `<section><div class="set-lineup-box"><div class="set-lineup-textbox">
      <p class="set-lineup-day">公演期間：2027年5月8日（土）〜5月10日（月）</p>
      <h1 class="set-lineup-tit"><a href="month270508.html">『メアリ・シェリー』</a></h1>
      <div class="set-lineup-text"><p>チケット発売日 2026年12月10日（木）</p></div></div></div></section>`;
    const ev = extractCalendar(html, s.config.calendar, { url: s.url, refDate: ref });
    expect(ev.map((e) => [e.name, e.start, e.end, e.url])).toEqual([["『メアリ・シェリー』", "2027-05-08", "2027-05-10", "https://www.misonoza.co.jp/lineup/month270508.html"]]);
  });

  it("海外から読めない会場は NAS 経由（fetchVia: relay）で巡回する", () => {
    for (const id of ["s-aichi-arts-center", "s-momat", "s-mot", "s-artm-hyogo", "s-hyogo-rekihaku"]) {
      const s = src(id);
      expect(s.status).toBe("active");
      expect(s.config.fetchVia).toBe("relay");
      expect(venues.some((v) => v.id === s.venue_id)).toBe(true);
    }
  });

  it("NAS（国内）からも 403 だった会場は、回避せず unsupported にする", () => {
    for (const id of ["s-suntory-hall", "s-suntory-museum", "s-umegei", "s-narahaku"]) expect(src(id).status).toBe("unsupported");
  });
});

describe("2026-12-16 劇場・ホール・美術館（3）", () => {
  // 実ページの構造は Actions の probe で確認済み。ここでは題名から外す正規表現と除外の条件だけを確かめる
  const strip = (id: string, name: string) => name.replace(new RegExp(src(id).config.calendar.stripFromName), "").trim();
  it("いずみホール: 題名の前の日時を外し、「ホール主催」の見出しは除く", () => {
    expect(strip("s-izumihall", "2026年12月20日(日) 開演15:00 大阪コレギウム・ムジクム第134回大阪定期公演")).toBe("大阪コレギウム・ムジクム第134回大阪定期公演");
    expect(new RegExp(src("s-izumihall").config.calendar.excludePattern).test("ホール主催")).toBe(true);
  });

  it("新歌舞伎座: 題名の前の会期を外し、お知らせは除く", () => {
    expect(strip("s-shinkabukiza", "2027年5月8日(土)~5月16日(日) 『夫婦漫才』")).toBe("『夫婦漫才』");
    expect(new RegExp(src("s-shinkabukiza").config.calendar.excludePattern).test("『ステージ』オールキャスト解禁&メインヴィジュアル・公演詳細発表")).toBe(true);
  });
});
