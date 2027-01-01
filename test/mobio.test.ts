// MOBIO（ものづくりビジネスセンター大阪）の一覧から会場を読む（2027-01-02 申請前のテストで会場未確認だった）
import { describe, it, expect } from "vitest";
import { extractCalendar } from "../src/ingest/extract/calendar";
import { readFileSync } from "node:fs";
import { createTestDb } from "../scripts/sqlite-d1";
import { storeEvents, loadLookup } from "../src/ingest/store";
import type { SourceRow } from "../src/db";

const sources = JSON.parse(readFileSync(new URL("../data/sources.json", import.meta.url), "utf8"));
const cfg = sources.sources.find((s: any) => s.id === "s-mobio").config.calendar;
const html = `<ul class="event-list">
<li class="event-item">
  <div class="event_tags"><span class="tag category"><a href="https://www.m-osaka.com/events/tags/mobio-kikakuten/">MOBIO企画展</a></span></div>
  <a href="https://www.m-osaka.com/events/18184/"><p class="event-title">「技術と素材のオンパレード」多種多様なものづくり企業展</p></a>
  <p class="calendar_period"><span>開催期間</span>2027年2月2日(火)～2027年2月25日(木)</p>
  <p class="calendar_place"><span label>場所</span><!-- <a href="https://www.m-osaka.com/locations/x/">MOBIO常設展示場 企画展コーナー（クリエイション・コア東大阪 北館2F）</a> --><small>MOBIO常設展示場 企画展コーナー（クリエイション・コア東大阪 北館2F）</small></p>
</li>
<li class="event-item">
  <div class="event_tags"><span class="tag category"><a href="https://www.m-osaka.com/events/tags/jinzai/">人材育成・確保</a></span></div>
  <a href="https://www.m-osaka.com/events/18367/"><p class="event-title">熟練技能者の「カン・コツ」をデータ化して、自社のコア技術を次の世代へつなごう！</p></a>
  <p class="calendar_day"><span>開催日時</span>2027年1月14日(木) 14:00～16:00</p>
  <p class="calendar_place"><span label>場所</span><small>大阪産業創造館5F 研修室AB</small></p>
</li>
</ul>`;

describe("MOBIO の一覧", () => {
  it("会期と場所を項目ごとに読む", () => {
    const ev = extractCalendar(html, cfg, { url: "https://www.m-osaka.com/events/", refDate: "2027-01-02" });
    expect(ev.map((e) => [e.name, e.start, e.end, e.venueName])).toEqual([
      ["「技術と素材のオンパレード」多種多様なものづくり企業展", "2027-02-02", "2027-02-25", "MOBIO常設展示場 企画展コーナー(クリエイション・コア東大阪 北館2F)"],
      ["熟練技能者の「カン・コツ」をデータ化して、自社のコア技術を次の世代へつなごう!", "2027-01-14", "2027-01-14", "大阪産業創造館5F 研修室AB"],
    ]);
    expect(ev[0].url).toBe("https://www.m-osaka.com/events/18184/");
  });
  it("場所の欄から会場（クリエイション・コア東大阪・大阪産業創造館）に当てる", async () => {
    const db = createTestDb();
    const s = (await db.prepare("SELECT * FROM sources WHERE id = 's-mobio'").first<SourceRow>())!;
    const ev = extractCalendar(html, cfg, { url: s.url, refDate: new Date().toISOString().slice(0, 10) });
    const lift = (d: string) => d.replace(/^2027/, String(new Date().getFullYear() + 1));
    await storeEvents(db, s, ev.map((e) => ({ ...e, start: lift(e.start!), end: lift(e.end!) })), s.url, await loadLookup(db));
    const rows = (await db.prepare("SELECT venue_id FROM events ORDER BY start_date").all<{ venue_id: string }>()).results.map((r) => r.venue_id);
    expect(rows).toEqual(["v-sansokan", "v-creation-core"]);
  });
});
