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

/** ATC（大阪南港）公式サイトのイベント API（/event/ 一覧の表示に使う wp-json）の応答を読む */
export function mapAtcEvents(json: unknown): RawEvent[] {
  const rows = Array.isArray(json) ? json : (json as any)?.events;
  if (!Array.isArray(rows)) return [];
  const out: RawEvent[] = [];
  const ymd = (v: unknown): string | null => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
  for (const e of rows as any[]) {
    const start = ymd(e?.date_ymd);
    if (!e?.title || !start) continue;
    const end = ymd(e?.end_ymd);
    // time_text は「11:00～19:00 （最終日は16：00まで）」のような表示用文字列。最初の範囲だけ取る
    const time = typeof e.time_text === "string" ? e.time_text.match(/(\d{1,2}):(\d{2})\s*[～~〜]\s*(\d{1,2}):(\d{2})/) : null;
    const pad = (s: string) => s.padStart(2, "0");
    const fee = typeof e.fee === "string" ? e.fee : "";
    const location = e.location ? cleanText(e.location) : "";
    out.push({
      name: cleanText(e.title),
      start,
      // 飛び日開催でも end_ymd は最終日を指す（all_dates に全日あるが、保存形式は start〜end）
      end: end && end >= start ? end : start,
      startTime: time ? `${pad(time[1])}:${time[2]}` : null,
      endTime: time ? `${pad(time[3])}:${time[4]}` : null,
      url: e.url || undefined,
      // 出典は API の URL ではなくイベントページそのもの
      sourceUrl: e.url || undefined,
      // location は短いもの（ホール名など）だけホールとして持つ。長い説明文は落とす
      hall: location && location.length <= 40 ? location : undefined,
      admission: /^\s*無料/.test(fee) ? "free" : /円/.test(fee) ? "paid" : "unknown",
      status: typeof e.status === "string" && e.status.includes("中止") ? "cancelled" : typeof e.status === "string" && e.status.includes("延期") ? "postponed" : undefined,
      externalId: e.id != null ? `atc:${e.id}` : undefined,
      attendanceMode: "offline",
      extractor: "atc-api",
    });
  }
  return out;
}
