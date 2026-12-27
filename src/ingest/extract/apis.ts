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

/**
 * マリンメッセ福岡・福岡国際会議場（STUDIO CMS）の日付テキストを読む。
 * 日付は「2.16(火) 10:00～17:00<br>2.17(水) …」のようなフリーテキストで、年が無い。
 * 年は曜日との照合で推定する（曜日併記が検証に使える）。ドット欠落（「1022(金)」）も拾う。
 */
export function parseStudioDateText(text: string, refDate: string): { start: string; end: string; startTime: string | null; endTime: string | null } | null {
  const plain = cleanText(String(text ?? "").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " "));
  type Tok = { month: number; day: number; weekday: string | null };
  const toks: Tok[] = [];
  const re = /(\d{1,2})[.．](\d{1,2})(?:\s*[（(]([日月火水木金土])[)）])?|(\d{1,2})(\d{2})[（(]([日月火水木金土])[)）]/g;
  for (const m of plain.matchAll(re)) {
    if (m[1] !== undefined) toks.push({ month: Number(m[1]), day: Number(m[2]), weekday: m[3] ?? null });
    else toks.push({ month: Number(m[4]), day: Number(m[5]), weekday: m[6] ?? null });
  }
  if (!toks.length) return null;
  let year = inferStudioYear(toks[0].month, toks[0].day, toks[0].weekday, refDate);
  const dates: string[] = [];
  for (const t of toks) {
    let ds = `${year}-${String(t.month).padStart(2, "0")}-${String(t.day).padStart(2, "0")}`;
    if (dates.length && ds < dates[dates.length - 1]) {
      year += 1; // 12.31 → 1.2 のような年またぎ
      ds = `${year}-${String(t.month).padStart(2, "0")}-${String(t.day).padStart(2, "0")}`;
    }
    dates.push(ds);
  }
  const times = [...plain.matchAll(/(\d{1,2}):(\d{2})/g)].map((m) => `${m[1].padStart(2, "0")}:${m[2]}`);
  return {
    start: dates[0],
    end: dates[dates.length - 1],
    startTime: times[0] ?? null,
    endTime: times.length > 1 ? times[times.length - 1] : null,
  };
}

/**
 * STUDIO CMS の公開検索 API（api.cms.studiodesignapp.com/v2/search）の応答を読む。
 * 全施設の文書が 1 つのスキーマに同居するので、施設の参照 UID で振り分ける。
 * 日付は構造化フィールドが無く、表示テキスト＋年の推定で復元する（parseStudioDateText）。
 */
export function mapStudioEvents(json: unknown, opts: { facilityUids: string[]; refDate: string }): RawEvent[] {
  if (!Array.isArray(json)) return [];
  const out: RawEvent[] = [];
  for (const item of json as any[]) {
    const doc = item?.document;
    const f = unwrapStudio(doc?.fields?.default ?? {});
    if (!f || typeof f.title !== "string" || !f.title) continue;
    const facRaw = Array.isArray(f.zu0OnEpi) ? f.zu0OnEpi[0] : f.zu0OnEpi;
    if (!facRaw?.__uid || !opts.facilityUids.includes(facRaw.__uid)) continue;
    const dates = parseStudioDateText(typeof f.RIeOyB9L === "string" ? f.RIeOyB9L : "", opts.refDate);
    if (!dates) continue;
    const genreRaw = Array.isArray(f.tZdl9ryM) ? f.tZdl9ryM[0] : f.tZdl9ryM;
    const url = typeof f.TyvtSOey === "string" && /^https?:\/\//.test(f.TyvtSOey) ? f.TyvtSOey : undefined;
    out.push({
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
