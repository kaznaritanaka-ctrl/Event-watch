// 技術系イベントの公式 API（利用条件を確認してから有効にする）。
import type { RawEvent } from "../types";
import { isoToJst } from "../../lib/time";
import { cleanText } from "../../lib/text";

/** Doorkeeper API（https://www.doorkeeper.jp/developer/api）の応答を読む */
export function mapDoorkeeper(json: unknown): RawEvent[] {
  if (!Array.isArray(json)) return [];
  const out: RawEvent[] = [];
  for (const row of json as any[]) {
    const e = row?.event ?? row;
    if (!e?.title || !e?.starts_at) continue;
    const s = isoToJst(e.starts_at);
    const en = e.ends_at ? isoToJst(e.ends_at) : null;
    if (!s) continue;
    const online = !e.address && !e.venue_name;
    out.push({
      name: cleanText(e.title),
      start: s.date,
      end: en?.date ?? s.date,
      startTime: s.time,
      endTime: en?.time ?? null,
      url: e.public_url,
      // 出典はイベントページそのもの（Doorkeeper の条件: イベントページへ nofollow なしでリンクする）
      sourceUrl: e.public_url,
      venueName: e.venue_name ? cleanText(e.venue_name) : undefined,
      address: e.address ? cleanText(e.address) : undefined,
      lat: e.lat ? Number(e.lat) : undefined,
      lng: e.long ? Number(e.long) : undefined,
      organizerName: typeof e.group === "object" ? e.group?.name : undefined,
      hints: ["勉強会"],
      externalId: `doorkeeper:${e.id}`,
      attendanceMode: online ? "online" : "offline",
      extractor: "doorkeeper",
    });
  }
  return out;
}

/** connpass API v2（API キーが必要）の応答を読む */
export function mapConnpass(json: unknown): RawEvent[] {
  const events = (json as any)?.events;
  if (!Array.isArray(events)) return [];
  const out: RawEvent[] = [];
  for (const e of events) {
    if (!e?.title || !e?.started_at) continue;
    const s = isoToJst(e.started_at);
    const en = e.ended_at ? isoToJst(e.ended_at) : null;
    if (!s) continue;
    const online = /オンライン|online/i.test(`${e.place ?? ""}${e.address ?? ""}`);
    out.push({
      name: cleanText(e.title),
      start: s.date,
      end: en?.date ?? s.date,
      startTime: s.time,
      endTime: en?.time ?? null,
      url: e.url,
      // 出典は connpass のイベントページ（API の URL ではなく）
      sourceUrl: e.url,
      venueName: e.place ? cleanText(e.place) : undefined,
      address: e.address ? cleanText(e.address) : undefined,
      lat: e.lat ? Number(e.lat) : undefined,
      lng: e.lon ? Number(e.lon) : undefined,
      organizerName: e.group?.title ?? e.owner_display_name,
      hints: ["勉強会", e.catch ?? ""].filter(Boolean),
      externalId: `connpass:${e.id}`,
      attendanceMode: online ? "online" : "offline",
      extractor: "connpass",
    });
  }
  return out;
}

/**
 * アクセスサッポロの月別カレンダーページを読む。
 * イベントデータはページ内の script に this.events[N].id / .day / .title として
 * サーバー側で埋め込まれている（描画なしに読める）。複数日イベントは日ごとに
 * 1 エントリで、月をまたぐ場合は前後月のページに同じ id で分かれて載るため、
 * 複数ページ分を id でまとめて開始日〜終了日を復元する。
 */
export function mapAxesCalendar(pages: string[]): RawEvent[] {
  type Partial = { title: string; dates: Set<string> };
  const byId = new Map<string, Partial>();
  for (const html of pages) {
    const year = html.match(/this\.year = '(\d{4})'/)?.[1];
    const month = html.match(/this\.month = '(\d{1,2})'/)?.[1];
    if (!year || !month) continue;
    const mm = month.padStart(2, "0");
    const fields = new Map<string, { id?: string; day?: string; title?: string }>();
    for (const m of html.matchAll(/this\.events\[(\d+)\]\.(id|day|title) = '([^']*)'/g)) {
      const row = fields.get(m[1]) ?? {};
      (row as any)[m[2]] = m[3];
      fields.set(m[1], row);
    }
    for (const row of fields.values()) {
      if (!row.id || !row.day || !row.title) continue;
      const day = Number(row.day);
      if (!Number.isInteger(day) || day < 1 || day > 31) continue;
      const date = `${year}-${mm}-${String(day).padStart(2, "0")}`;
      const cur = byId.get(row.id) ?? { title: row.title, dates: new Set<string>() };
      cur.dates.add(date);
      byId.set(row.id, cur);
    }
  }
  const out: RawEvent[] = [];
  for (const [id, p] of byId) {
    const dates = [...p.dates].sort();
    if (!dates.length) continue;
    out.push({
      name: cleanText(p.title),
      start: dates[0],
      end: dates[dates.length - 1],
      url: `https://www.axes.or.jp/event_calendar/event_detail.php?input[event_id]=${encodeURIComponent(id)}`,
      externalId: `axes:${id}`,
      attendanceMode: "offline",
      extractor: "axes",
    });
  }
  return out;
}
