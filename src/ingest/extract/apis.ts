// 技術系イベントの公式 API（利用条件を確認してから有効にする）。
import type { RawEvent, RawOffers } from "../types";
import { isoToJst, addDays } from "../../lib/time";
import { cleanText } from "../../lib/text";

/** 勉強会の申込はイベントページそのもの。定員と参加者数が分かれば満席かどうかも渡す（#68） */
function capacityOffers(url: string, limit: unknown, accepted: unknown): RawOffers {
  const out: RawOffers = { registrationUrl: url };
  const l = Number(limit);
  const a = Number(accepted);
  if (Number.isFinite(l) && l > 0 && Number.isFinite(a)) out.availability = a >= l ? "sold_out" : "available";
  return out;
}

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
      ...(e.public_url ? { offers: capacityOffers(e.public_url, e.ticket_limit, e.participants) } : {}),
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
      ...(e.url ? { offers: capacityOffers(e.url, e.limit, e.accepted) } : {}),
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


/** STUDIO CMS の型付き値（stringValue 等）を素の値に戻す。参照は { __uid, __title } に畳む */
function unwrapStudio(v: any): any {
  if (v === null || typeof v !== "object") return v;
  if (typeof v.stringValue === "string") return v.stringValue;
  if (typeof v.integerValue === "string") return Number(v.integerValue);
  if (typeof v.doubleValue === "number") return v.doubleValue;
  if (typeof v.booleanValue === "boolean") return v.booleanValue;
  if (typeof v.timestampValue === "string") return v.timestampValue;
  if (v.arrayValue) return (v.arrayValue.values ?? []).map(unwrapStudio);
  if (v.mapValue) {
    const o: Record<string, any> = {};
    for (const [k, x] of Object.entries(v.mapValue.fields ?? {})) o[k] = unwrapStudio(x);
    return o;
  }
  if (v.type === "referenceValue" && v.document) {
    const meta = unwrapStudio(v.document.fields?._meta ?? {});
    const dflt = unwrapStudio(v.document.fields?.default ?? {});
    return { __uid: meta?.uid, __title: dflt?.title };
  }
  const o: Record<string, any> = {};
  for (const [k, x] of Object.entries(v)) o[k] = unwrapStudio(x);
  return o;
}

const STUDIO_WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];

/** 年の候補から、曜日が合うものを優先し、基準日から遠い過去でないものを選ぶ */
function inferStudioYear(month: number, day: number, weekday: string | null, refDate: string): number {
  const refY = Number(refDate.slice(0, 4));
  const mk = (y: number) => `${y}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  let years = [refY - 1, refY, refY + 1].filter((y) => {
    const t = Date.parse(mk(y) + "T00:00:00Z");
    return !Number.isNaN(t) && new Date(t).getUTCDate() === day; // 2/30 のような不正な日を落とす
  });
  if (weekday) {
    const idx = STUDIO_WEEKDAYS.indexOf(weekday);
    const hit = years.filter((y) => new Date(Date.parse(mk(y) + "T00:00:00Z")).getUTCDay() === idx);
    if (hit.length) years = hit;
  }
  const refMs = Date.parse(refDate + "T00:00:00Z");
  years.sort((a, b) => {
    const score = (y: number) => {
      const diff = (Date.parse(mk(y) + "T00:00:00Z") - refMs) / 86400_000;
      return (diff < -45 ? 10000 : 0) + Math.abs(diff);
    };
    return score(a) - score(b);
  });
  return years[0] ?? refY;
}


function realDay(date: string): boolean {
  const t = Date.parse(date + "T00:00:00Z");
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === date;
}

type Session = { start: string; end: string; startTime: string | null; endTime: string | null };

function appendSession(out: Session[], day: Session, range = false) {
  const last = out[out.length - 1];
  if (last && range) {
    last.end = day.end;
    last.startTime ??= day.startTime;
    last.endTime = day.endTime ?? last.endTime;
  } else if (last && Date.parse(day.start) - Date.parse(last.end) === 86400000 &&
      last.startTime === day.startTime && last.endTime === day.endTime) {
    last.end = day.end;
  } else out.push(day);
}

// 明示的な期間と開催日の列挙を区別する。時刻の異なる日は別枠にする。
export function parseStudioSessions(text: string, refDate: string): Session[] {
  const plain = cleanText(text.replace(/<[^>]+>/g, " ")).normalize("NFKC");
  const matches = [...plain.matchAll(/(?<!\d)(?:(?:(\d{4})[./])?(\d{1,2})[./](\d{1,2})(?!\d)(?:\s*\(([日月火水木金土])\))?|(\d{1,2})(\d{2})\(([日月火水木金土])\))/g)];
  const out: Session[] = [];
  let year = 0, previous = "", range = false;
  for (const [i, m] of matches.entries()) {
    const month = Number(m[2] ?? m[5]), day = Number(m[3] ?? m[6]);
    if (m[1]) year = Number(m[1]);
    else if (!i) year = inferStudioYear(month, day, m[4] ?? m[7] ?? null, refDate);
    else if (month === 1 && previous.slice(5, 7) === "12") year++;
    const date = [year, String(month).padStart(2, "0"), String(day).padStart(2, "0")].join("-");
    if (!realDay(date) || date < previous) return [];
    const between = plain.slice(m.index! + m[0].length, matches[i + 1]?.index);
    const times = [...between.matchAll(/(?<!\d)([01]?\d|2[0-3]):([0-5]\d)/g)].map(t => t[0].padStart(5, "0"));
    appendSession(out, { start: date, end: date, startTime: times[0] ?? null, endTime: times[1] ?? null }, range);
    range = /^[\s~〜\-–—]+$/.test(between) && /[~〜\-–—]/.test(between);
    previous = date;
  }
  return out;
}

export function parseStudioDateText(text: string, refDate: string): Session | null {
  return parseStudioSessions(text, refDate)[0] ?? null;
}

export function mapStudioEvents(json: unknown, opts: { facilityUids: string[]; refDate: string }): RawEvent[] {
  if (!Array.isArray(json)) return [];
  const out: RawEvent[] = [];
  for (const item of json as any[]) {
    const doc = item?.document;
    const f = unwrapStudio(doc?.fields?.default ?? {});
    if (!f || typeof f.title !== "string" || !f.title) continue;
    const facRaw = Array.isArray(f.zu0OnEpi) ? f.zu0OnEpi[0] : f.zu0OnEpi;
    if (!facRaw?.__uid || !opts.facilityUids.includes(facRaw.__uid)) continue;
    const sessions = parseStudioSessions(typeof f.RIeOyB9L === "string" ? f.RIeOyB9L : "", opts.refDate);
    if (!sessions.length) continue;
    const genreRaw = Array.isArray(f.tZdl9ryM) ? f.tZdl9ryM[0] : f.tZdl9ryM;
    const url = typeof f.TyvtSOey === "string" && /^https?:\/\//.test(f.TyvtSOey) ? f.TyvtSOey : undefined;
    for (const dates of sessions) out.push({
      name: cleanText(f.title),
      start: dates.start,
      end: dates.end,
      startTime: dates.startTime,
      endTime: dates.endTime,
      url,
      // 施設が複数あるソース（マリンメッセ A館・B館）では施設名をホールとして使う
      hall: opts.facilityUids.length > 1 && typeof facRaw.__title === "string" ? cleanText(facRaw.__title) : undefined,
      hints: genreRaw?.__title ? [String(genreRaw.__title)] : undefined,
      externalId: doc?.name ? `studio:${doc.name}` : undefined,
      attendanceMode: "offline",
      extractor: "studio-api",
    });
  }
  return out;
}

export function axesMonth(html: string) {
  const year = Number(html.match(/this\.year\s*=\s*['"](\d{4})['"]/)?.[1]);
  const month = Number(html.match(/this\.month\s*=\s*['"](\d{1,2})['"]/)?.[1]);
  return year && month >= 1 && month <= 12 ? { year, month } : null;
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
    const ym = axesMonth(html);
    if (!ym) continue;
    const year = ym.year, mm = String(ym.month).padStart(2, "0");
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
      if (!realDay(date)) continue;
      const cur = byId.get(row.id) ?? { title: row.title, dates: new Set<string>() };
      cur.dates.add(date);
      byId.set(row.id, cur);
    }
  }
  const out: RawEvent[] = [];
  for (const [id, p] of byId) {
    const dates = [...p.dates].sort();
    if (!dates.length) continue;
    const spans: Session[] = [];
    for (const date of dates) appendSession(spans, { start: date, end: date, startTime: null, endTime: null });
    for (const span of spans) out.push({
      name: cleanText(p.title),
      start: span.start,
      end: span.end,
      url: `https://www.axes.or.jp/event_calendar/event_detail.php?input[event_id]=${encodeURIComponent(id)}`,
      externalId: `axes:${id}`,
      attendanceMode: "offline",
      extractor: "axes",
    });
  }
  return out;
}


/**
 * Google カレンダー API v3（events.list）の応答を読む。公開カレンダーの iCal（calendar.google.com）は
 * robots.txt が全面禁止なので、パシフィコ横浜の 6 本は公式 API で読む（www.googleapis.com に robots.txt は無い）。
 * 終日予定の end.date は翌日（排他的）なので 1 日戻す。中止（status=cancelled）は中止として残す
 */
export function mapGoogleCalendar(json: unknown, opts: { pageUrl?: string } = {}): RawEvent[] {
  const items = (json as any)?.items;
  if (!Array.isArray(items)) return [];
  const out: RawEvent[] = [];
  for (const e of items as any[]) {
    const name = typeof e?.summary === "string" ? cleanText(e.summary) : "";
    if (!name) continue;
    const allDay = typeof e?.start?.date === "string";
    const s = allDay ? isoToJst(e.start.date) : typeof e?.start?.dateTime === "string" ? isoToJst(e.start.dateTime) : null;
    if (!s) continue;
    let end = s.date;
    let endTime: string | null = null;
    if (allDay && typeof e?.end?.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(e.end.date)) end = addDays(e.end.date, -1);
    else if (!allDay && typeof e?.end?.dateTime === "string") {
      const t = isoToJst(e.end.dateTime);
      if (t) {
        end = t.date;
        endTime = t.time;
        // 0:00 終わりは前日の終わりとして扱う（夜のイベントが翌日まで続いたように見えないように）
        if (t.time === "00:00" && t.date > s.date) {
          end = addDays(t.date, -1);
          endTime = "24:00";
        }
      }
    }
    if (end < s.date) end = s.date;
    const location = typeof e?.location === "string" ? cleanText(e.location) : "";
    out.push({
      name,
      start: s.date,
      end,
      startTime: allDay ? null : s.time,
      endTime: allDay ? null : endTime,
      sourceUrl: opts.pageUrl,
      hall: location && location.length <= 40 ? location : undefined,
      externalId: typeof e?.id === "string" ? `gcal:${e.id}` : undefined,
      status: e?.status === "cancelled" ? "cancelled" : "scheduled",
      attendanceMode: "offline",
      extractor: "gcal-api",
    });
  }
  return out;
}
