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
    const dates = Array.isArray(e.all_dates) ? [...new Set<string>(e.all_dates.filter((d: unknown) => ymd(d)))].sort() : [];
    const spans: { start: string; end: string }[] = [];
    for (const day of dates) {
      const last = spans[spans.length - 1];
      if (last && Date.parse(day) - Date.parse(last.end) === 86400000) last.end = day;
      else spans.push({ start: day, end: day });
    }
    if (!spans.length) spans.push({ start, end: end && end >= start ? end : start });
    const hours = typeof e.time_text === "string" ? e.time_text.normalize("NFKC") : "";
    const time = hours.match(/(\d{1,2}):(\d{2})\s*[～~〜-]\s*(\d{1,2}):(\d{2})/);
    const closing = hours.match(/最終日(?:は|のみ)?\s*(\d{1,2}):(\d{2})\s*まで/);
    const pad = (s: string) => s.padStart(2, "0");
    const fee = typeof e.fee === "string" ? e.fee.normalize("NFKC").replace(/[,\s]/g, "") : "";
    const paid = /[1-9]\d*円|有料/.test(fee);
    const free = /無料|(?:^|[^\d])0円/.test(fee);
    const final = spans[spans.length - 1];
    if (closing && final.start !== final.end) {
      const day = final.end;
      final.end = new Date(Date.parse(day) - 86400000).toISOString().slice(0, 10);
      spans.push({ start: day, end: day });
    }
    const location = e.location ? cleanText(e.location) : "";
    // 連続する開催日ごとに独立した検索・カレンダー用のレコードを作る。
    for (const span of spans) out.push({
      name: cleanText(e.title),
      ...span,
      startTime: time ? `${pad(time[1])}:${time[2]}` : null,
      endTime: closing && span === spans[spans.length - 1] ? `${pad(closing[1])}:${closing[2]}` : time ? `${pad(time[3])}:${time[4]}` : null,
      url: e.url || undefined,
      // 出典は API の URL ではなくイベントページそのもの
      sourceUrl: e.url || undefined,
      // location は短いもの（ホール名など）だけホールとして持つ。長い説明文は落とす
      hall: location && location.length <= 40 ? location : undefined,
      admission: free && paid ? "unknown" : free ? "free" : paid ? "paid" : "unknown",
      status: typeof e.status === "string" && e.status.includes("中止") ? "cancelled" : typeof e.status === "string" && e.status.includes("延期") ? "postponed" : undefined,
      externalId: e.id != null ? `atc:${e.id}` : undefined,
      attendanceMode: "offline",
      extractor: "atc-api",
    });
  }
  return out;
}
