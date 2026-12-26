// 全国網羅率測定（2026-12-25）で見つかった取り込みの不具合
import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { createTestDb } from "../scripts/sqlite-d1";
import { loadLookup, normalizeEvent } from "../src/ingest/store";
import { extractJsonList } from "../src/ingest/extract/jsonlist";
import { templateMonthPages } from "../src/ingest/crawl";

let db: D1Database;

beforeEach(() => {
  db = createTestDb();
});

const sources = JSON.parse(readFileSync(new URL("../data/sources.json", import.meta.url), "utf8")).sources as any[];
const src = (id: string) => sources.find((s) => s.id === id);

describe("会場の決め方", () => {
  it("場所の名前がどの会場にも当たらなければ、座標が近くても会場に寄せない（西日本総合展示場の近くの専門学校）", async () => {
    const lookup = await loadLookup(db);
    const ev = normalizeEvent(
      {
        name: "北九州Techカンファレンス2026",
        start: "2027-02-06",
        startTime: "13:00",
        venueName: "麻生情報ビジネス専門学校 北九州校",
        address: "福岡県北九州市小倉北区浅野",
        lat: 33.8885,
        lng: 130.8835,
        url: "https://kitaqtechcon.connpass.com/event/406016/",
        extractor: "connpass",
      },
      { venue_id: null, config: "{}", kind: "connpass" },
      lookup,
      "2026-12-26",
    );
    expect(ev!.venue_id).toBeNull();
    expect(ev!.venue_name).toBe("麻生情報ビジネス専門学校 北九州校");
    expect(ev!.pref_code).toBe("40");
  });

  it("場所の名前が無ければ、これまでどおり座標の近い会場に寄せる", async () => {
    const lookup = await loadLookup(db);
    const ev = normalizeEvent(
      { name: "もくもく会", start: "2027-02-06", lat: 33.889, lng: 130.8853, extractor: "connpass" },
      { venue_id: null, config: "{}", kind: "connpass" },
      lookup,
      "2026-12-26",
    );
    expect(ev!.venue_id).toBe("v-west-japan-expo");
  });

  it("会場のカレンダーの「会場」が館の名前なら、そのソースの会場の中の場所として読む（ポートメッセなごや）", async () => {
    const lookup = await loadLookup(db);
    const ev = normalizeEvent(
      { name: "NiziU Live with U 2026-2027", start: "2026-12-04", end: "2026-12-06", venueName: "第1展示館", url: "https://portmesse.com/events?mc_id=997", extractor: "jsonld" },
      { venue_id: "v-port-messe-nagoya", config: "{}", kind: "html" },
      lookup,
      "2026-11-30",
    );
    expect(ev!.venue_id).toBe("v-port-messe-nagoya");
    expect(ev!.hall).toBe("第1展示館");
    expect(ev!.pref_code).toBe("23");
  });

  it("会場のカレンダーでも、場所の名前が別の会場に当たればその会場にする", async () => {
    const lookup = await loadLookup(db);
    const ev = normalizeEvent(
      { name: "合同展示会", start: "2027-02-10", venueName: "名古屋国際会議場", extractor: "jsonld" },
      { venue_id: "v-port-messe-nagoya", config: "{}", kind: "html" },
      lookup,
      "2026-12-26",
    );
    expect(ev!.venue_id).toBe("v-nagoya-congress");
  });
});

describe("日付ごとの配列で返す一覧（My Calendar の REST API）", () => {
  const cfg = src("s-port-messe-nagoya").config.jsonList;
  const body = JSON.stringify({
    "2027-01-27": [
      { event_id: "850", event_title: "AI・DX総合展2027 冬 名古屋", event_begin: "2027-01-27", event_end: "2027-01-29", event_link: "https://example.jp/aidx/" },
      { event_id: "851", event_title: "PrintDoors2027", event_begin: "2027-01-27", event_end: "2027-01-28", event_link: "" },
    ],
    "2027-01-28": [
      { event_id: "850", event_title: "AI・DX総合展2027 冬 名古屋", event_begin: "2027-01-27", event_end: "2027-01-29", event_link: "https://example.jp/aidx/" },
      { event_id: "851", event_title: "PrintDoors2027", event_begin: "2027-01-27", event_end: "2027-01-28", event_link: "" },
    ],
    "2027-02-27": [{ event_id: "870", event_title: "第22回総合展示会", event_begin: "2027-02-27", event_end: "2027-02-27", event_link: "" }],
  });

  it("日ごとに出る同じ催しを 1 件にまとめ、会期を読む", () => {
    const ev = extractJsonList(body, cfg, { url: src("s-port-messe-nagoya").url, refDate: "2026-12-26" });
    expect(ev.map((e) => [e.name, e.start, e.end])).toEqual([
      ["AI・DX総合展2027 冬 名古屋", "2027-01-27", "2027-01-29"],
      ["PrintDoors2027", "2027-01-27", "2027-01-28"],
      ["第22回総合展示会", "2027-02-27", "2027-02-27"],
    ]);
    expect(ev[0].url).toBe("https://example.jp/aidx/");
    expect(ev[1].url).toBeUndefined();
  });

  it("月ごとの問い合わせ URL を作る", () => {
    const pages = [...templateMonthPages(src("s-port-messe-nagoya").config, "2026-12-26").keys()];
    expect(pages).toEqual([
      "https://portmesse.com/wp-json/my-calendar/v1/events?from=2027-01-01&to=2027-01-31",
      "https://portmesse.com/wp-json/my-calendar/v1/events?from=2027-02-01&to=2027-02-31",
      "https://portmesse.com/wp-json/my-calendar/v1/events?from=2027-03-01&to=2027-03-31",
    ]);
  });
});

describe("月別ページ・ページ送りの設定", () => {
  it("今月分しか出ない一覧は、先の月のページも読む", () => {
    expect([...templateMonthPages(src("s-tokyo-intl-forum").config, "2026-12-26").keys()][0]).toBe("https://www.t-i-forum.co.jp/visitors/event/?year=2027&month=1");
    expect([...templateMonthPages(src("s-yume-messe").config, "2026-12-26").keys()][0]).toBe("https://www.yumemesse.or.jp/event?target-date=2027-01");
  });

  it("札幌ドームは会期の分かるイベントリストを読む", () => {
    expect(src("s-sapporo-dome").url).toBe("https://www.sapporo-dome.co.jp/eventlist/");
  });
});

async function ev(id: string, venue: string) {
  await db
    .prepare(
      `INSERT INTO events (id, name, normalized_name, venue_id, pref_code, start_date, end_date, source_url, fetched_at, created_at, updated_at)
       VALUES (?1, ?1, ?1, ?2, '40', '2027-02-06', '2027-02-06', 'https://example.jp/', 'x', 'x', 'x')`,
    )
    .bind(id, venue)
    .run();
}
async function ob(id: string, event: string, extractor: string, extracted: object, at = "2026-12-25T00:00:00Z") {
  await db
    .prepare("INSERT INTO observations (id, source_id, event_id, source_url, extractor, extracted, fetched_at) VALUES (?1, ?2, ?3, 'https://example.jp/', ?4, ?5, ?6)")
    .bind(id, extractor === "connpass" ? "s-connpass-kansai" : "s-gco-calendar", event, extractor, JSON.stringify(extracted), at)
    .run();
}

describe("マイグレーション 0018", () => {
  it("connpass の場所の名前が会場に当たらないものだけ会場を外し、場所の名前を残す", async () => {
    await ev("school", "v-west-japan-expo");
    await ob("o1", "school", "connpass", { venueName: "麻生情報ビジネス専門学校 北九州校" });
    // 場所の名前が会場の別名を含むものは残す
    await ev("hall", "v-west-japan-expo");
    await ob("o2", "hall", "connpass", { venueName: "西日本総合展示場新館 3F" });
    // 会場のカレンダーでも観測したものは触らない
    await ev("both", "v-west-japan-expo");
    await ob("o3", "both", "connpass", { venueName: "別の建物" });
    await ob("o4", "both", "html:blocks", {});
    // 場所の名前が無いもの（座標だけ）は触らない
    await ev("coords", "v-west-japan-expo");
    await ob("o5", "coords", "connpass", { lat: 33.889 });
    await db.exec(readFileSync(new URL("../migrations/0018_detach_geo_matched_platform_events.sql", import.meta.url), "utf8"));
    const rows = (await db.prepare("SELECT id, venue_id, venue_name, pref_code FROM events ORDER BY id").all<{ id: string; venue_id: string | null; venue_name: string | null; pref_code: string }>()).results;
    expect(rows).toEqual([
      { id: "both", venue_id: "v-west-japan-expo", venue_name: null, pref_code: "40" },
      { id: "coords", venue_id: "v-west-japan-expo", venue_name: null, pref_code: "40" },
      { id: "hall", venue_id: "v-west-japan-expo", venue_name: null, pref_code: "40" },
      { id: "school", venue_id: null, venue_name: "麻生情報ビジネス専門学校 北九州校", pref_code: "40" },
    ]);
  });
});
