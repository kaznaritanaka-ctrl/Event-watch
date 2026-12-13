// iCalendar（RFC 5545）の VEVENT を読む最小限のパーサー。
import type { RawEvent, ExtractContext } from "../types";
import { addDays, isoToJst } from "../../lib/time";
import { cleanText } from "../../lib/text";

interface Prop {
  name: string;
  params: Record<string, string>;
  value: string;
}

function unfold(text: string): string[] {
  return text.replace(/\r\n/g, "\n").replace(/\n[ \t]/g, "").split("\n");
}

function parseLine(line: string): Prop | null {
  const idx = line.search(/:(?=(?:[^"]*"[^"]*")*[^"]*$)/);
  if (idx < 0) return null;
  const head = line.slice(0, idx);
  const value = line.slice(idx + 1);
  const [name, ...ps] = head.split(";");
  const params: Record<string, string> = {};
  for (const p of ps) {
    const [k, v] = p.split("=");
    if (k) params[k.toUpperCase()] = (v ?? "").replace(/^"|"$/g, "");
  }
  return { name: name.toUpperCase(), params, value };
}

function unescape(v: string): string {
  return v.replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1");
}

/** DTSTART/DTEND を日本時間の日付・時刻にする */
function icsDate(p: Prop): { date: string; time: string | null; dateOnly: boolean } | null {
  const v = p.value.trim();
  const dm = v.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (dm || p.params.VALUE === "DATE") {
    if (!dm) return null;
    return { date: `${dm[1]}-${dm[2]}-${dm[3]}`, time: null, dateOnly: true };
  }
  const tm = v.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/);
  if (!tm) return null;
  const tzid = p.params.TZID;
  const local = `${tm[1]}-${tm[2]}-${tm[3]}T${tm[4]}:${tm[5]}:${tm[6]}`;
  let iso: string;
  if (tm[7] === "Z") iso = local + "Z";
  else if (!tzid || /Tokyo|Japan|JST/i.test(tzid)) iso = local + "+09:00";
  else iso = local + "Z"; // 不明なタイムゾーンは UTC とみなす（近畿圏の MVP では稀）
  const j = isoToJst(iso);
  return j ? { ...j, dateOnly: false } : null;
}

export function extractIcs(text: string, ctx: ExtractContext): RawEvent[] {
  const out: RawEvent[] = [];
  let cur: Prop[] | null = null;
  for (const line of unfold(text)) {
    if (line === "BEGIN:VEVENT") cur = [];
    else if (line === "END:VEVENT") {
      if (cur) {
        const ev = toEvent(cur, ctx);
        if (ev) out.push(ev);
      }
      cur = null;
    } else if (cur) {
      const p = parseLine(line);
      if (p) cur.push(p);
    }
  }
  return out;
}

function toEvent(props: Prop[], ctx: ExtractContext): RawEvent | null {
  const get = (n: string) => props.find((p) => p.name === n);
  const summary = get("SUMMARY");
  const dtstart = get("DTSTART");
  if (!summary || !dtstart) return null;
  const s = icsDate(dtstart);
  if (!s) return null;
  const dtend = get("DTEND");
  let e = dtend ? icsDate(dtend) : null;
  let end = s.date;
  if (e) {
    // 終日イベントの DTEND は翌日（排他的）
    end = e.dateOnly ? addDays(e.date, -1) : e.date;
    if (end < s.date) end = s.date;
  }
  const status = get("STATUS")?.value.toUpperCase();
  const url = get("URL")?.value;
  const location = get("LOCATION");
  const cats = get("CATEGORIES");
  return {
    name: cleanText(unescape(summary.value)),
    start: s.date,
    end,
    startTime: s.time,
    endTime: e && !e.dateOnly ? e.time : null,
    url: url ? new URL(url.trim(), ctx.url).toString() : undefined,
    venueName: location ? cleanText(unescape(location.value).split(/[,\n]/)[0]) : undefined,
    address: location ? cleanText(unescape(location.value)) : undefined,
    hints: cats ? unescape(cats.value).split(",").map((c) => cleanText(c)) : undefined,
    externalId: get("UID")?.value,
    status: status === "CANCELLED" ? "cancelled" : "scheduled",
    extractor: "ics",
  };
}
