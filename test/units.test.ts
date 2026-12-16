import { describe, it, expect } from "vitest";
import { classify } from "../src/ingest/classify";
import { parseRobots, isAllowed } from "../src/ingest/robots";
import { extractIcs } from "../src/ingest/extract/ics";
import { extractJsonLd } from "../src/ingest/extract/jsonld";
import { extractRss } from "../src/ingest/extract/rss";
import { mapDoorkeeper } from "../src/ingest/extract/apis";
import { httpUrl, isSameEvent, normalizeEvent, type NormalizedEvent } from "../src/ingest/store";
import { normalizeName, nameSimilarity } from "../src/lib/text";
import { buildIcal, fold } from "../src/api/ical";

const ctx = { url: "https://example.jp/events/", refDate: "2026-12-13" };

describe("ジャンル分類", () => {
  it("展示会の業界を中分類まで付ける", () => {
    const r = classify({ name: "関西ものづくりワールド2027 第29回 設計・製造ソリューション展" });
    expect(r.genres[0]).toBe("business");
    expect(r.genres).toContain("business.manufacturing");
    expect(r.audience).toBe("business");
  });
  it("「年次大会」の中の「大会」をスポーツと読まない", () => {
    const r = classify({ name: "電子情報通信学会 2027年総合大会・年次大会" });
    expect(r.genres[0]).toBe("academic");
    expect(r.genres).not.toContain("sports");
  });
  it("英字の短いキーワードは単語の境界でだけ当てる", () => {
    const r = classify({ name: "Kitchen Fair" });
    expect(r.genres).not.toContain("business.it-dx");
  });
  it("題名から分類できないときは会場の既定ジャンルにする（アーティスト名だけのコンサート）", () => {
    expect(classify({ name: "ちゃんみな", venueGenres: ["music"] })).toEqual({ genres: ["music"], primary: "music", audience: "general" });
    expect(classify({ name: "ちゃんみな" }).genres).toEqual([]);
  });
  it("題名で分類できるときは会場の既定ジャンルより題名を優先する", () => {
    expect(classify({ name: "関西ものづくりワールド2027 設計・製造ソリューション展", venueGenres: ["music"] }).genres[0]).toBe("business");
  });
  it("主催者の性格を事前情報にする", () => {
    const r = classify({ name: "第88回 秋季講演会", organizerGenres: ["academic"] });
    expect(r.genres[0]).toBe("academic");
  });
  it("技術カンファレンス", () => {
    const r = classify({ name: "Kansai Ruby Kaigi 2027" });
    expect(r.genres).toContain("tech.conference");
  });
});

describe("robots.txt", () => {
  const rules = parseRobots("User-agent: *\nDisallow: /admin/\nAllow: /admin/public/\n\nUser-agent: ExpoGraphBot\nDisallow: /search\nCrawl-delay: 5\n", "ExpoGraphBot");
  it("自分向けのグループを優先する", () => {
    expect(rules.disallow).toEqual(["/search"]);
    expect(rules.crawlDelay).toBe(5);
    expect(isAllowed(rules, "/search?q=1")).toBe(false);
    expect(isAllowed(rules, "/admin/")).toBe(true);
  });
  it("最長一致で Allow が勝つ", () => {
    const r = parseRobots("User-agent: *\nDisallow: /admin/\nAllow: /admin/public/\n", "ExpoGraphBot");
    expect(isAllowed(r, "/admin/x")).toBe(false);
    expect(isAllowed(r, "/admin/public/x")).toBe(true);
  });
});

describe("抽出器", () => {
  it("ICS: 終日イベントの DTEND は排他的", () => {
    const ics = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:a@x\r\nSUMMARY:テスト展示会\\, 大阪\r\nDTSTART;VALUE=DATE:20270115\r\nDTEND;VALUE=DATE:20270118\r\nLOCATION:インテックス大阪\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:b@x\r\nSUMMARY:夜の勉強会\r\nDTSTART:20270120T100000Z\r\nDTEND:20270120T120000Z\r\nSTATUS:CANCELLED\r\nEND:VEVENT\r\nEND:VCALENDAR";
    const ev = extractIcs(ics, ctx);
    expect(ev[0]).toMatchObject({ name: "テスト展示会, 大阪", start: "2027-01-15", end: "2027-01-17", venueName: "インテックス大阪" });
    expect(ev[1]).toMatchObject({ start: "2027-01-20", startTime: "19:00", endTime: "21:00", status: "cancelled" });
  });
  it("JSON-LD: @graph 内の Event を読む", () => {
    const html = `<html><head><script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"WebPage"},{"@type":"ExhibitionEvent","name":"関西 IT WEEK","startDate":"2027-05-12T10:00:00+09:00","endDate":"2027-05-14T17:00:00+09:00","location":{"@type":"Place","name":"インテックス大阪","address":{"@type":"PostalAddress","addressRegion":"大阪府","addressLocality":"大阪市住之江区"}},"organizer":{"@type":"Organization","name":"RX Japan"},"eventStatus":"https://schema.org/EventScheduled","url":"/kansai-it"}]}</script></head></html>`;
    const ev = extractJsonLd(html, ctx);
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ name: "関西 IT WEEK", start: "2027-05-12", end: "2027-05-14", startTime: "10:00", endTime: "17:00", venueName: "インテックス大阪", organizerName: "RX Japan", url: "https://example.jp/kansai-it" });
  });
  it("RSS: 日付が読めた項目だけを返す", () => {
    const xml = `<?xml version="1.0"?><rss><channel><item><title>「関西医療機器展」を2027年2月3日(水)〜5日(金)に開催します</title><link>https://example.jp/a</link><pubDate>Mon, 07 Dec 2026 01:00:00 GMT</pubDate></item><item><title>年末年始の休館について</title><link>https://example.jp/b</link></item></channel></rss>`;
    const ev = extractRss(xml, ctx);
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ start: "2027-02-03", end: "2027-02-05", url: "https://example.jp/a" });
  });
  it("Doorkeeper API の応答", () => {
    const ev = mapDoorkeeper([{ event: { id: 1, title: "Osaka.js #50", starts_at: "2027-01-20T10:00:00.000Z", ends_at: "2027-01-20T12:00:00.000Z", venue_name: "グランフロント大阪", address: "大阪府大阪市北区大深町3-1", public_url: "https://x.doorkeeper.jp/events/1", group: { name: "Osaka.js" } } }]);
    expect(ev[0]).toMatchObject({ start: "2027-01-20", startTime: "19:00", organizerName: "Osaka.js", externalId: "doorkeeper:1" });
  });
});

describe("名称の正規化と重複判定", () => {
  it("回次・年・告知文言を除く", () => {
    expect(normalizeName("【開催決定】第29回 関西 設計・製造ソリューション展 2027")).toBe(normalizeName("関西 設計・製造ソリューション展"));
  });
  const base = { url: null, venue_id: "v1", venue_name: null, organizer_id: null, normalized_name: normalizeName("関西 設計・製造ソリューション展"), start_date: "2027-10-06", end_date: "2027-10-08", start_time: null };
  const mk = (o: Partial<NormalizedEvent>): NormalizedEvent => ({ ...(base as any), name: "", summary: "", genres: [], primary_genre: null, audience: null, admission: "unknown", attendance_mode: "offline", status: "scheduled", end_time: null, hall: null, organizer_name: null, pref_code: "27", city_code: null, confidence: 0.7, ...o });
  it("同じ会場・重なる期間・似た名前は同一", () => {
    expect(isSameEvent(base, mk({ normalized_name: normalizeName("第29回 関西設計・製造ソリューション展（DMS関西）") }))).toBe(true);
  });
  it("同じ会場・同じ期間でも名前が違えば別（併催展を消さない）", () => {
    expect(isSameEvent(base, mk({ normalized_name: normalizeName("関西 機械要素技術展") }))).toBe(false);
    expect(nameSimilarity(normalizeName("関西 機械要素技術展"), base.normalized_name)).toBeLessThan(0.6);
  });
  it("期間が重ならなければ別", () => {
    expect(isSameEvent(base, mk({ start_date: "2028-10-04", end_date: "2028-10-06" }))).toBe(false);
  });
});

describe("iCal の折り返し", () => {
  it("UTF-8 の文字を途中で切らない", () => {
    const line = "SUMMARY:" + "展示会".repeat(30);
    const out = fold(line);
    for (const l of out.split("\r\n")) expect(new TextEncoder().encode(l).length).toBeLessThanOrEqual(75);
    expect(out.replace(/\r\n /g, "")).toBe(line);
  });
});

describe("分類の誤りの修正", () => {
  it("高校の軽音楽部の全国大会は学会にしない", () => {
    const r = classify({ name: "全国高校軽音楽部大会 関西エリア 全国大会" });
    expect(r.genres).not.toContain("academic");
    expect(r.genres).toContain("music");
  });
  it("討論会は学会として扱う", () => {
    const r = classify({ name: "第65回セラミックス基礎科学討論会(日本セラミックス協会)" });
    expect(r.genres[0]).toBe("academic");
    expect(r.audience).toBe("academic");
  });
});

describe("イベント ID", () => {
  it("同じ内容からは同じ ID になる（DB を作り直しても固定 URL が変わらない）", async () => {
    const { stableEventId } = await import("../src/lib/ids");
    const a = await stableEventId("v-icc-kyoto|日本皮膚免疫アレルギー学会学術大会|2026-12-18");
    expect(a).toMatch(/^[0-9a-z]{16}$/);
    expect(await stableEventId("v-icc-kyoto|日本皮膚免疫アレルギー学会学術大会|2026-12-18")).toBe(a);
    expect(await stableEventId("v-icc-kyoto|日本皮膚免疫アレルギー学会学術大会|2026-12-19")).not.toBe(a);
  });
});

describe("会場を持たない情報源（大学・支援機関）", () => {
  const lookup = { venues: [], organizers: [] } as any;
  const source = { venue_id: null, config: JSON.stringify({ defaultPref: "28", organizer: "神戸医療産業都市推進機構" }) };
  const raw = (name: string) => ({ name, start: "2027-01-21", end: "2027-01-21", extractor: "html:blocks" });

  it("機関の府県と主催者を補う", () => {
    const ev = normalizeEvent(raw("第20回 神戸先端研セミナー"), source, lookup, "2026-12-14");
    expect(ev).toMatchObject({ pref_code: "28", organizer_name: "神戸医療産業都市推進機構", venue_id: null });
  });

  it("題名に地名があればその府県にする（機関の府県で上書きしない）", () => {
    expect(normalizeEvent(raw("再生医療産業化フォーラム2027 in 日本橋"), source, lookup, "2026-12-14")?.pref_code).toBe("13");
    expect(normalizeEvent(raw("福岡県での交流会"), source, lookup, "2026-12-14")?.pref_code).toBe("40");
    // 人名かもしれない短い地名（千葉・石川など）は題名からは拾わない
    expect(normalizeEvent(raw("千葉教授 特別講演"), source, lookup, "2026-12-14")?.pref_code).toBe("28");
  });
});

describe("府県の推定", async () => {
  const { prefFromText } = await import("../src/lib/prefs");
  it("住所や会場名からは短い府県名も読む。東京都の中の「京都」は京都府にしない", () => {
    expect(prefFromText("東京都江東区有明3-11-1", true)).toBe("13");
    expect(prefFromText("京都市左京区", true)).toBe("26");
    expect(prefFromText("千葉市美浜区中瀬2-1", true)).toBe("12");
    expect(prefFromText("幕張メッセ", true)).toBe("12");
    expect(prefFromText("ポートメッセなごや", true)).toBe(null);
    expect(prefFromText("名古屋市港区", true)).toBe("23");
  });
});

import { shortDateRange as sdr, jaDateRange as jdr, SITE_TAGLINE } from "../src/web/common";
describe("一覧の日付表示", () => {
  it("同じ年なら西暦を省き、年をまたぐときは両端に西暦を付ける", () => {
    expect(sdr({ start_date: "2026-12-14", end_date: "2026-12-15" })).toBe("12/14(月)〜15(火)");
    expect(sdr({ start_date: "2026-11-30", end_date: "2026-12-02" })).toBe("11/30(月)〜12/2(水)");
    expect(sdr({ start_date: "2026-04-21", end_date: "2027-02-04" })).toBe("2026/4/21(火)〜2027/2/4(木)");
    expect(jdr({ start_date: "2026-12-28", end_date: "2027-01-05", start_time: null, end_time: null }, false)).toBe("2026年12月28日（月）〜2027年1月5日（火）");
  });
  it("サイト名は全国のイベントカレンダー", () => {
    expect(SITE_TAGLINE).toBe("全国のイベントカレンダー");
  });
});

import { dropLongPast } from "../src/ingest/crawl";
describe("過去の催事の扱い", () => {
  it("60 日より前に終わったものは捨て、会期中や近い過去は残す", () => {
    const ev = (start: string, end: string) => ({ name: start, start, end, extractor: "html:blocks" }) as any;
    const out = dropLongPast([ev("2024-01-10", "2024-01-10"), ev("2026-10-20", "2026-10-20"), ev("2026-11-01", "2027-01-30"), ev("2027-01-31", "2027-01-31")], "2026-12-14");
    expect(out.map((e) => e.start)).toEqual(["2026-10-20", "2026-11-01", "2027-01-31"]);
  });
});

describe("httpUrl（収集 URL のスキーム検証）", () => {
  it("http(s) と、基準 URL があれば相対 URL を通す", () => {
    expect(httpUrl("https://example.com/a")).toBe("https://example.com/a");
    expect(httpUrl("http://example.com/a")).toBe("http://example.com/a");
    expect(httpUrl("/event/1", "https://example.com/")).toBe("/event/1");
    expect(httpUrl(null)).toBeNull();
    expect(httpUrl(undefined)).toBeNull();
  });
  it("http(s) 以外のスキームは落とす", () => {
    expect(httpUrl("javascript:alert(1)")).toBeNull();
    expect(httpUrl("data:text/html;base64,AAAA")).toBeNull();
    expect(httpUrl("vbscript:msgbox(1)")).toBeNull();
  });
  it("タブや制御文字でスキーム名を偽装した文字列も落とす", () => {
    expect(httpUrl("java\tscript:alert(1)")).toBeNull();
    expect(httpUrl("java\nscript:alert(1)")).toBeNull();
    expect(httpUrl("\x01javascript:alert(1)")).toBeNull();
    expect(httpUrl("  javascript:alert(1)")).toBeNull();
  });
});

describe("iCalendar のエスケープ", () => {
  it("セミコロンがエスケープされる", () => {
    const ev: any = {
      id: "ev1", name: "テスト;カンファレンス", summary: "概要;です", source_url: "https://example.com/src",
      start_date: "2027-01-10", end_date: "2027-01-10", start_time: null, end_time: null,
      status: "scheduled", sequence: 0, updated_at: "2026-12-01T00:00:00.000Z",
      venue_name: null, v_name: null, hall: null, v_address: null, v_lat: null, v_lng: null,
      url: "https://example.com/ev", fetched_at: "2026-12-01T00:00:00.000Z",
    };
    const text = buildIcal([ev], { calName: "テスト", base: "https://example.com", host: "example.com" });
    expect(text).toContain("SUMMARY:テスト\\;カンファレンス");
    expect(text).toContain("URL:https://example.com/ev");
  });
});
