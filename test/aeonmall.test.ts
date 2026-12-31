// イオンモール各店のイベント一覧（Nuxt の埋め込みデータ）と、市のイベントカレンダーの追加（eventwatch.app との比較から）
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { createTestDb } from "../scripts/sqlite-d1";
import { loadLookup, normalizeEvent } from "../src/ingest/store";
import { decodeNuxtData, extractJsonList } from "../src/ingest/extract/jsonlist";

const read = (p: string) => JSON.parse(readFileSync(new URL(`../data/${p}`, import.meta.url), "utf8"));
const sources = read("sources.json").sources as any[];
const venues = read("venues.json").venues as any[];
const src = (id: string) => sources.find((s) => s.id === id);

/** テスト用: 値を Nuxt の devalue 形式（平らな配列。中の値は位置の番号）にする */
function devalue(root: unknown): string {
  const arr: unknown[] = [];
  const put = (v: unknown): number => {
    const i = arr.length;
    arr.push(null);
    if (Array.isArray(v)) arr[i] = v.map(put);
    else if (v && typeof v === "object") arr[i] = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, put(x)]));
    else arr[i] = v;
    return i;
  };
  // 先頭は ShallowReactive で包む（実際のページと同じ）
  arr.push(["ShallowReactive", 1]);
  put(root);
  return JSON.stringify(arr);
}

const item = (id: string, title: string, start: string, end: string) => ({ id, title, eventCategories: [{ id: "c1", name: "催事" }], isEventDate: true, eventStartAt: start, eventEndAt: end, isRepeat: false, repeatFrequency: null });
const page = (payload: string) => `<html><body><div id="__nuxt"></div><script type="application/json" data-nuxt-data="nuxt-app" data-ssr="true" id="__NUXT_DATA__">${payload}</script></body></html>`;
const itami = page(
  devalue({
    data: {
      "event-index-1011-/event/": {
        categories: [],
        ongoingEvents: { total: 3, items: [item("82d35f95", "【年越しそば販売会】", "2026-12-30T00:00:00", "2026-12-31T23:59:00"), item("aa000001", "【年末年始】営業時間のお知らせ", "2026-12-31T00:00:00", "2027-01-03T23:59:00"), item("aa000002", "イオンモールアプリ グルメクーポン！", "2026-12-01T00:00:00", "2027-01-31T23:59:00")] },
        upcomingEvents: { total: 2, items: [item("586678ee", "イオンモールde歌舞伎＆日本文化", "2027-01-01T00:00:00", "2027-01-01T23:59:00"), item("df60dee5", "Sanrio Games 親子でたのしむゲームフェスタ", "2027-01-09T00:00:00", "2027-01-10T23:59:00")] },
      },
    },
    state: {},
  }),
);

describe("Nuxt の埋め込みデータ", () => {
  it("devalue 形式を元のオブジェクトに戻す（Reactive の包みを外す）", () => {
    const d = decodeNuxtData(itami) as any;
    expect(d.data["event-index-1011-/event/"].upcomingEvents.total).toBe(2);
    expect(decodeNuxtData("<html></html>")).toBeUndefined();
    expect(decodeNuxtData(page("not json"))).toBeUndefined();
  });

  it("イオンモールの店の一覧から、開催中とこれからの催しを読み（営業時間・クーポンのお知らせは除く）、催しのページの URL を作る", () => {
    const s = src("s-aeonmall-itami");
    const ev = extractJsonList(itami, s.config.jsonList, { url: s.url, refDate: "2026-12-30" });
    expect(ev.map((e) => [e.name, e.start, e.end])).toEqual([
      ["【年越しそば販売会】", "2026-12-30", "2026-12-31"],
      ["イオンモールde歌舞伎&日本文化", "2027-01-01", "2027-01-01"],
      ["Sanrio Games 親子でたのしむゲームフェスタ", "2027-01-09", "2027-01-10"],
    ]);
    expect(ev[1].url).toBe("https://itami.aeonmall.jp/event/586678ee");
    expect(ev[1].externalId).toBe("586678ee");
  });

  it("催しは店の会場（府県つき）に付く", async () => {
    const db = createTestDb();
    const lookup = await loadLookup(db);
    const s = src("s-aeonmall-itami");
    const raw = extractJsonList(itami, s.config.jsonList, { url: s.url, refDate: "2026-12-30" })[1];
    const e = normalizeEvent(raw, { venue_id: s.venue_id, config: JSON.stringify(s.config), kind: s.kind }, lookup, "2026-12-30");
    expect(e!.venue_id).toBe("v-aeonmall-itami");
    expect(e!.pref_code).toBe("28");
  });
});

describe("追加した巡回先の設定", () => {
  const aeon = sources.filter((s) => s.id.startsWith("s-aeonmall-"));
  it("イオンモールの各店は /event/ を読み、店ごとの会場（住所と府県）がある", () => {
    expect(aeon.length).toBeGreaterThanOrEqual(80);
    for (const s of aeon) {
      expect(s.url).toMatch(/^https:\/\/[a-z0-9-]+\.aeonmall\.jp\/event\/$/);
      const v = venues.find((x) => x.id === s.venue_id);
      expect(v, s.id).toBeTruthy();
      expect(v.address.startsWith("〒")).toBe(false);
      expect(v.pref_code).toMatch(/^\d{2}$/);
      expect(new URL(s.url).host).toBe(new URL(v.url).host);
    }
  });

  it("市のカレンダーは、読めると確かめた市だけを足す（robots.txt で /calendar/ を禁じている南魚沼市は入れない）", () => {
    for (const id of ["isahaya", "iwakuni", "shimonoseki", "sanyo-onoda", "nagasaki", "kanonji", "maniwa", "takahashi", "karatsu"]) expect(src(`s-citycal-${id}`), id).toBeTruthy();
    expect(src("s-citycal-minamiuonuma")).toBeUndefined();
  });
});

describe("イオンモールの開催日と件数", () => {
  const s = src("s-aeonmall-itami");
  const event = item("1", "展示会", "2026-12-31", "2027-01-03");
  function readGroup(upcomingEvents: unknown) {
    const data = { index: { ongoingEvents: { total: 1, items: [event] }, upcomingEvents } };
    return extractJsonList(page(devalue({ data })), s.config.jsonList, { url: s.url, refDate: "2026-12-30" });
  }
  it("繰り返し・日付なし・重複を除き、年越しは保持", () => {
    expect(readGroup({ total: 3, items: [event, { ...event, id: "2", isRepeat: true }, { ...event, id: "3", isEventDate: false }] }))
      .toMatchObject([{ externalId: "1", start: "2026-12-31", end: "2027-01-03" }]);
  });
  it("部分取得を成功扱いしない", () => {
    expect(() => readGroup({ total: 2, items: [event] })).toThrow(/Incomplete/);
    expect(() => readGroup(null)).toThrow(/Incomplete/);
    expect(readGroup({ total: 0, items: [] })).toHaveLength(1);
  });
});
