// data/sources.json の設定の検証。書き間違えたキーは黙って無視され、そのソースが 1 ページしか読まないなどの取りこぼしになるので、テストで止める。
// 新しい設定を足したら、ここの一覧にも足す（src/ingest/crawl.ts の SourceConfig、extract/calendar.ts の CalendarConfig、extract/jsonlist.ts の JsonListConfig）
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { buildSeedSql } from "../scripts/gen-seed";

const read = (p: string) => JSON.parse(readFileSync(new URL(`../data/${p}`, import.meta.url), "utf8"));
const sources = read("sources.json").sources as { id: string; kind: string; status: string; url: string; venue_id?: string; organizer_id?: string; config?: Record<string, any> }[];

const TOP = new Set([
  "jsonList", "calendar", "months", "maxPagesPerMonth", "venueFromHall", "prefectures", "pinPref", "skipRestrictedSchedule", "officialApi", "maxPages", "keywordsOr", "minIntervalSec",
  "monthsAhead", "retainDaysAfterEnd", "numberedPages", "render", "renderWaitFor", "listRequest", "extraPages", "fetchVia", "sitemap", "defaultPref", "organizer", "category", "locality", "studio", "gcal",
]);
const CALENDAR = new Set([
  "mode", "itemSelector", "nameSelector", "dateSelector", "linkSelector", "organizerSelector", "hallSelector", "categorySelector", "stripFromName", "linkPattern",
  "excludeLinkPattern", "hallPattern", "categoryPattern", "excludePattern", "dateAttribute", "venueSelector", "venuePattern", "yearSelector", "dateScope", "urlParam",
  "dateInItem", "datePartSelectors", "datePartJoin", "datePrevSibling", "rangeFromName",
]);
const JSON_LIST = new Set(["itemsPath", "itemsByDate", "name", "start", "end", "dateText", "startParts", "endParts", "url", "venue", "venueStrip", "organizer", "id", "urlTemplate", "embedded", "excludePattern"]);
const SITEMAP = new Set(["include", "maxPagesPerRun", "refetchAfterDays"]);
const NESTED: Record<string, Set<string>> = { calendar: CALENDAR, jsonList: JSON_LIST, sitemap: SITEMAP, months: new Set(["template", "count", "currentFromTemplate"]), listRequest: new Set(["url", "form"]), studio: new Set(["projectId", "schemaKey", "facilityUids"]), gcal: new Set(["pageUrl"]) };
const PATTERNS = ["stripFromName", "linkPattern", "excludeLinkPattern", "hallPattern", "categoryPattern", "excludePattern", "venuePattern"];

describe("ソースの設定", () => {
  it("知らない設定のキーが無い（書き間違いで設定が効かなくなるのを防ぐ）", () => {
    const unknown: string[] = [];
    for (const s of sources) {
      const c = s.config ?? {};
      for (const k of Object.keys(c)) if (!TOP.has(k)) unknown.push(`${s.id}: ${k}`);
      for (const [k, allowed] of Object.entries(NESTED)) for (const kk of Object.keys(c[k] ?? {})) if (!allowed.has(kk)) unknown.push(`${s.id}: ${k}.${kk}`);
    }
    expect(unknown).toEqual([]);
  });

  it("正規表現の設定がすべて読める", () => {
    const bad: string[] = [];
    for (const s of sources) {
      const c = s.config ?? {};
      const values = [...PATTERNS.map((k) => [`calendar.${k}`, c.calendar?.[k]]), ["jsonList.venueStrip", c.jsonList?.venueStrip], ["jsonList.excludePattern", c.jsonList?.excludePattern]];
      for (const [k, v] of values) {
        if (v === undefined) continue;
        try {
          new RegExp(v);
        } catch {
          bad.push(`${s.id}: ${k}`);
        }
      }
    }
    expect(bad).toEqual([]);
  });

  it("月別ページのテンプレートに年月の置き場所があり、月数とページ数が 1 以上", () => {
    const bad: string[] = [];
    for (const s of sources) {
      const c = s.config ?? {};
      if (c.months && (!/\{(yyyy|mm|m)\}/.test(c.months.template) || !(c.months.count >= 1))) bad.push(`${s.id}: months`);
      if (c.maxPagesPerMonth !== undefined && !(c.maxPagesPerMonth >= 1)) bad.push(`${s.id}: maxPagesPerMonth`);
    }
    expect(bad).toEqual([]);
  });

  it("ID が重ならず、会場と主催者の ID が会場マスタ・主催者マスタにある", () => {
    const ids = sources.map((s) => s.id);
    expect(ids.length).toBe(new Set(ids).size);
    const venues = new Set(read("venues.json").venues.map((v: { id: string }) => v.id));
    const organizers = new Set(read("organizers.json").organizers.map((o: { id: string }) => o.id));
    expect(sources.filter((s) => s.venue_id && !venues.has(s.venue_id)).map((s) => s.id)).toEqual([]);
    expect(sources.filter((s) => s.organizer_id && !organizers.has(s.organizer_id)).map((s) => s.id)).toEqual([]);
  });

  it("URL がすべて http(s)", () => {
    const urls = sources.flatMap((s) => [s.url, ...(s.config?.extraPages ?? []), ...(s.config?.listRequest ? [s.config.listRequest.url] : [])]);
    expect(urls.filter((u) => !/^https?:\/\//.test(u))).toEqual([]);
  });
});

describe("種データ（seed/seed.sql）", () => {
  it("data/*.json から作り直したものと同じ（設定だけを変えて npm run seed:gen を忘れると、デプロイに古い設定が流れる）", () => {
    expect(readFileSync(new URL("../seed/seed.sql", import.meta.url), "utf8")).toBe(buildSeedSql());
  });
});
