import { transitUrl } from "../src/api/format";
// 会場のアクセス情報と、駅名・徒歩分数での検索（#163）
import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { createTestDb } from "../scripts/sqlite-d1";
import { normStation as seedNorm } from "../scripts/gen-seed";
import { normStation } from "../src/lib/station";
import { handleApi } from "../src/api/routes";
import worker from "../src/index";
import type { Env } from "../src/env";

const access = JSON.parse(readFileSync(new URL("../data/venue-access.json", import.meta.url), "utf8")).venues as any[];
const venueIds = new Set((JSON.parse(readFileSync(new URL("../data/venues.json", import.meta.url), "utf8")).venues as any[]).map((v) => v.id));

describe("アクセス情報のデータ（data/venue-access.json）", () => {
  it("会場が会場マスタにあり、出典が https で、確認日がある", () => {
    for (const a of access) {
      expect(venueIds.has(a.venue_id), a.venue_id).toBe(true);
      expect(a.access_url).toMatch(/^https:\/\//);
      expect(a.checked_at).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      for (const r of a.routes) {
        expect(r.source_url, `${a.venue_id} ${r.station}`).toMatch(/^https:\/\//);
        // 徒歩分数は公式の数字か、未確認（null）。推定値を入れない
        expect(r.walk_minutes === undefined || r.walk_minutes === null || Number.isInteger(r.walk_minutes)).toBe(true);
        if (Number.isInteger(r.walk_minutes)) expect(r.walk_text, `${a.venue_id} ${r.station}`).toBeTruthy();
        for (const k of ["direct", "covered", "step_free"]) expect([undefined, null, 0, 1]).toContain(r[k]);
      }
      for (const u of a.facilities?.source_urls ?? []) expect(u).toMatch(/^https:\/\//);
    }
  });

  it("駅名の正規化は種データの作成と検索で同じ", () => {
    for (const n of ["中之島（大阪国際会議場）駅", "桜木町駅", "国際展示場", "東京 ビッグサイト"]) expect(seedNorm(n)).toBe(normStation(n));
    expect(normStation("中之島（大阪国際会議場）駅")).toBe("中之島");
    expect(normStation("桜木町駅")).toBe("桜木町");
  });
});

describe("駅名・徒歩分数で探す", () => {
  let env: Env;
  const now = "2026-12-29T00:00:00Z";
  async function addEvent(id: string, venue: string, pref: string) {
    await env.DB.prepare(
      `INSERT INTO events (id, name, normalized_name, venue_id, pref_code, start_date, end_date, source_url, fetched_at, confidence, created_at, updated_at)
       VALUES (?1, ?2, ?2, ?3, ?4, '2027-05-10', '2027-05-12', 'https://example.org/', ?5, 0.8, ?5, ?5)`,
    )
      .bind(id, `${id}の展示会`, venue, pref, now)
      .run();
  }
  const search = async (qs: string) => {
    const res = await handleApi(new Request(`https://expograph.example/v1/events?from=2027-01-01&${qs}`), env);
    return { status: res!.status, body: (await res!.json()) as any };
  };
  const ids = (b: any) => b.items.map((e: any) => e.id).sort();

  beforeEach(async () => {
    env = { DB: createTestDb(), PUBLIC_BASE_URL: "https://expograph.example", CONTACT_URL: "https://expograph.example/about" } as Env;
    await addEvent("ev-pacifico", "v-pacifico-yokohama", "14");
    await addEvent("ev-bigsight", "v-tokyo-bigsight", "13");
    await addEvent("ev-gco", "v-gco", "27");
    await addEvent("ev-icc", "v-icc-kyoto", "26");
    await addEvent("ev-aichi", "v-aichi-sky-expo", "23");
  });

  it("複数の駅がある会場は、指定した駅からの分数で判定する（桜木町12分・みなとみらい5分は「桜木町から10分以内」に出ない）", async () => {
    expect(ids((await search("station=桜木町&max_walk_minutes=10")).body)).toEqual([]);
    const r = await search("station=桜木町駅&max_walk_minutes=12");
    expect(ids(r.body)).toEqual(["ev-pacifico"]);
    expect(r.body.items[0].access_match).toMatchObject({ station: "桜木町", walk_minutes: 12, covered: true, lines: ["JR京浜東北線", "横浜市営地下鉄"] });
    expect(r.body.query).toMatchObject({ station: "桜木町", max_walk_minutes: 12 });
  });

  it("駅を指定しなければ、どれかの駅から上限以内の会場が出て、いちばん近い経路を返す", async () => {
    const r = await search("max_walk_minutes=5");
    expect(ids(r.body)).toEqual(["ev-bigsight", "ev-icc", "ev-pacifico"]);
    const p = r.body.items.find((e: any) => e.id === "ev-pacifico");
    expect(p.access_match).toMatchObject({ station: "みなとみらい", walk_minutes: 5 });
    // 「すぐ」は上限検索から除き、駅指定時に原文を返す
    expect((await search("station=中之島")).body.items[0].access_match).toMatchObject({ station: "中之島（大阪国際会議場）", walk_minutes: null, walk_text: "すぐ" });
  });

  it("徒歩分数が公式に無い経路は、上限の指定では出さない（駅名だけなら出す）", async () => {
    const byStation = await search("station=中部国際空港");
    expect(ids(byStation.body)).toEqual(["ev-aichi"]);
    expect(byStation.body.items[0].access_match.walk_minutes).toBeNull();
    expect(ids((await search("station=中部国際空港&max_walk_minutes=120")).body)).toEqual([]);
  });

  it("同名の駅は路線で区別でき、経路が複数当てはまってもイベントは 1 回だけ出る", async () => {
    const all = await search("station=福島");
    expect(ids(all.body)).toEqual(["ev-gco"]);
    expect(all.body.items[0].access_match).toMatchObject({ lines: ["阪神本線"], walk_minutes: 10 });
    expect(all.body.query.station_matches.map((m: any) => m.lines[0]).sort()).toEqual(["JR大阪環状線", "阪神本線"]);
    const jr = await search("station=福島&line=JR&max_walk_minutes=15");
    expect(jr.body.items[0].access_match).toMatchObject({ lines: ["JR大阪環状線"], walk_minutes: 15 });
    expect(ids((await search("station=福島&line=JR&max_walk_minutes=14")).body)).toEqual([]);
  });

  it("屋根の下で行ける経路がある会場だけに絞れる", async () => {
    expect(ids((await search("covered=true")).body)).toEqual(["ev-icc", "ev-pacifico"]);
    expect(ids((await search("covered=true&max_walk_minutes=5")).body)).toEqual(["ev-icc"]);
  });

  it("不正な値は 400、条件を付けなければ access_match は出さない", async () => {
    expect((await search("max_walk_minutes=abc")).status).toBe(400);
    expect((await search("max_walk_minutes=-1")).status).toBe(400);
    expect((await search("covered=maybe")).status).toBe(400);
    const plain = await search("");
    expect(plain.body.items.length).toBe(5);
    expect(plain.body.items.every((e: any) => !("access_match" in e))).toBe(true);
  });

  it("経路リンクは出発地を持たず、住所中の記号を保つ", async () => {
    const u = new URL(transitUrl("A&B", "東京都 #1", null, null)!);
    expect(u.searchParams.get("destination")).toContain("A&B");
    expect(u.searchParams.has("origin")).toBe(false);
    expect(u.searchParams.get("travelmode")).toBe("transit");
    expect(transitUrl(null, null, 100, 135)).toBeNull();
    expect(new URL(transitUrl(null, null, 35, 135)!).searchParams.get("destination")).toBe("35,135");
    const venue = async () => {
      const { body } = await search("venue_id=v-pacifico-yokohama&attendance_mode=all");
      expect(ids(body)).toEqual(["ev-pacifico"]);
      return body.items[0].venue;
    };
    expect((await venue()).transit_url).toContain("travelmode=transit");
    await env.DB.prepare("UPDATE events SET attendance_mode='online' WHERE id='ev-pacifico'").run();
    // 駅指定の既定検索ではオンライン開催は対象外。
    expect(ids((await search("station=桜木町")).body)).toEqual([]);
    expect((await venue()).transit_url).toBeNull();
  });

  it("iCal でも同じ条件で絞れる", async () => {
    const res = await handleApi(new Request("https://expograph.example/v1/events.ics?from=2027-01-01&station=国際展示場&max_walk_minutes=7"), env);
    const ics = await res!.text();
    expect(ics.match(/BEGIN:VEVENT/g)?.length).toBe(1);
    expect(ics).toContain("ev-bigsight");
  });

  it("会場一覧に公式のアクセス案内・経路・設備を出す", async () => {
    const res = await handleApi(new Request("https://expograph.example/v1/venues?q=グランキューブ"), env);
    const v = ((await res!.json()) as any).items[0];
    expect(v.access_url).toBe("https://www.gco.co.jp/visitor/access/");
    // 「すぐ」は徒歩分数を持たないが、いちばん近い経路として先頭に並べる（会場検索の一覧は先頭 3 本だけを出すため）
    expect(v.access[0]).toMatchObject({ station: "中之島（大阪国際会議場）", exit: "2番出口", walk_minutes: null, walk_text: "すぐ" });
    expect(v.access).toHaveLength(5);
    expect(v.facilities).toMatchObject({ elevator: true, wheelchair_rental: true, parking_capacity: 304, accessible_parking_spaces: null });
  });

  it("MCP の search_events で駅と徒歩分数を指定でき、該当した駅・徒歩分数を返す", async () => {
    const req = new Request("http://test.local/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "search_events", arguments: { station: "桜木町", max_walk_minutes: 12, from: "2027-01-01" } } }),
    });
    const res = await worker.fetch(req, env);
    const body = (await res.json()) as any;
    expect(body.result.content[0].text).toContain("桜木町駅（JR京浜東北線・横浜市営地下鉄） 徒歩12分");
    const dest = body.result.structuredContent.items[0].destination;
    expect(dest.venue_id).toBe("v-pacifico-yokohama");
    const lookup = await worker.fetch(new Request("http://test.local/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "find_venues", arguments: { venue_id: dest.venue_id } } }),
    }), env);
    const venues = (await lookup.json() as any).result.structuredContent.items;
    expect(venues).toHaveLength(1);
    expect(venues[0]).toMatchObject({ id: dest.venue_id, transit_url: dest.transit_url });
    expect(body.result.structuredContent.items[0].access_match.walk_minutes).toBe(12);
  });
});
