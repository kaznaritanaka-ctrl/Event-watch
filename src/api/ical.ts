// iCalendar（RFC 5545）の出力。
import type { EventWithVenue } from "./search";
import { addDays } from "../lib/time";

function esc(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

/** 75 オクテットで折り返す（UTF-8 の文字の途中では切らない） */
export function fold(line: string): string {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const out: string[] = [];
  let cur = "";
  let curLen = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    const limit = out.length === 0 ? 75 : 74;
    if (curLen + n > limit) {
      out.push(cur);
      cur = "";
      curLen = 0;
    }
    cur += ch;
    curLen += n;
  }
  out.push(cur);
  return out.join("\r\n ");
}

function stamp(iso: string): string {
  return iso.replace(/[-:]/g, "").replace(/\.\d+/, "").replace(/Z?$/, "Z");
}

const VTIMEZONE = ["BEGIN:VTIMEZONE", "TZID:Asia/Tokyo", "BEGIN:STANDARD", "DTSTART:19700101T000000", "TZOFFSETFROM:+0900", "TZOFFSETTO:+0900", "TZNAME:JST", "END:STANDARD", "END:VTIMEZONE"];

export interface IcalOptions {
  calName: string;
  /** all_days: 会期全体の終日予定 / first_day: 初日だけ */
  mode?: "all_days" | "first_day";
  base: string;
  host: string;
}

export function buildIcal(events: EventWithVenue[], opts: IcalOptions): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//ExpoGraph//ExpoGraph 0.1//JA",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${esc(opts.calName)}`,
    "X-WR-TIMEZONE:Asia/Tokyo",
    "REFRESH-INTERVAL;VALUE=DURATION:PT12H",
    "X-PUBLISHED-TTL:PT12H",
    ...VTIMEZONE,
  ];
  for (const e of events) {
    const endDate = opts.mode === "first_day" ? e.start_date : e.end_date;
    lines.push("BEGIN:VEVENT");
    lines.push(`UID:${e.id}@${opts.host}`);
    lines.push(`DTSTAMP:${stamp(e.updated_at)}`);
    lines.push(`LAST-MODIFIED:${stamp(e.updated_at)}`);
    lines.push(`SEQUENCE:${e.sequence}`);
    if (e.start_time && (opts.mode !== "first_day" || e.start_date === e.end_date)) {
      lines.push(`DTSTART;TZID=Asia/Tokyo:${e.start_date.replace(/-/g, "")}T${e.start_time.replace(":", "")}00`);
      const midnight = e.end_time === "24:00";
      const et = midnight ? "00:00" : e.end_time ?? e.start_time;
      lines.push(`DTEND;TZID=Asia/Tokyo:${(midnight ? addDays(endDate, 1) : endDate).replace(/-/g, "")}T${et.replace(":", "")}00`);
    } else {
      lines.push(`DTSTART;VALUE=DATE:${e.start_date.replace(/-/g, "")}`);
      lines.push(`DTEND;VALUE=DATE:${addDays(endDate, 1).replace(/-/g, "")}`);
    }
    const summary = opts.mode === "first_day" && e.start_date !== e.end_date ? `${e.name}（〜${e.end_date.slice(5).replace("-", "/")}）` : e.name;
    lines.push(`SUMMARY:${esc(summary)}`);
    const loc = [e.v_name ?? e.venue_name, e.hall, e.v_address].filter(Boolean).join(" ");
    if (loc) lines.push(`LOCATION:${esc(loc)}`);
    if (e.v_lat !== null && e.v_lng !== null) lines.push(`GEO:${e.v_lat};${e.v_lng}`);
    if (e.url) lines.push(`URL:${e.url.replace(/[\r\n]/g, "")}`);
    lines.push(`DESCRIPTION:${esc(`${e.summary ?? ""}\n出典: ${e.source_url}\n${opts.base}/v1/events/${e.id}`)}`);
    lines.push(`STATUS:${e.status === "cancelled" ? "CANCELLED" : e.status === "postponed" ? "TENTATIVE" : "CONFIRMED"}`);
    lines.push("TRANSP:TRANSPARENT");
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}
