// 検索のロジック。REST API・MCP・iCal・ウォッチはすべてここを通る。
import areasData from "../../data/areas.json";
import { GENRES, expandGenre } from "../ingest/classify";
import { jstDate } from "../lib/time";
import type { EventRow } from "../db";

export interface SearchParams {
  area?: string;
  pref?: string;
  near?: string; // "lat,lng"
  radius_km?: string;
  genre?: string;
  audience?: string;
  admission?: string;
  free?: string;
  from?: string;
  to?: string;
  /** 開始日で絞る（from/to と違い、期間の重なりではなく開始日そのものを見る）。一覧画面の「始まる日」はこちら */
  starts_from?: string;
  starts_to?: string;
  /** 並び順: start（開始日順、既定）/ ending（終了日が近い順） */
  sort?: string;
  q?: string;
  min_confidence?: string;
  updated_since?: string;
  include_cancelled?: string;
  venue_id?: string;
  organizer_id?: string;
  /** 開催形態（カンマ区切り）: offline（現地）/ online / mixed（ハイブリッド）。in_person は offline,mixed の別名 */
  attendance_mode?: string;
  /** 会場未定（府県が分からない）で保留中のイベント: exclude（既定）/ include / only */
  pending?: string;
  limit?: string;
  cursor?: string;
}

export const SEARCH_PARAM_NAMES: (keyof SearchParams)[] = [
  "area", "pref", "near", "radius_km", "genre", "audience", "admission", "free", "from", "to", "starts_from", "starts_to", "sort", "q", "min_confidence",
  "updated_since", "include_cancelled", "venue_id", "organizer_id", "attendance_mode", "pending", "limit", "cursor",
];

export class BadRequest extends Error {}

interface AreaDef {
  id: string;
  name: string;
  name_en?: string;
  level: string;
  parent_id?: string;
  code?: string;
  aliases?: string[];
}
export const AREAS: AreaDef[] = areasData.areas as AreaDef[];
export const AREA_VERSION: string = areasData.version;

/** エリア ID または名称（「関西」「大阪」など）を、府県コードと市区町村コードの条件にする */
export function resolveArea(input: string): { prefs: string[]; cities: string[]; area: AreaDef } {
  const key = input.trim().normalize("NFKC").toLowerCase();
  const area =
    AREAS.find((a) => a.id === key) ??
    AREAS.find((a) => a.name === input.trim() || a.name_en?.toLowerCase() === key || a.aliases?.some((x) => x.toLowerCase() === key)) ??
    AREAS.find((a) => a.code === key);
  if (!area) throw new BadRequest(`unknown area: ${input}（GET /v1/taxonomy/areas で一覧を確認できます）`);
  if (area.level === "city") return { prefs: [], cities: [area.code!], area };
  if (area.level === "prefecture") return { prefs: [area.code!], cities: [], area };
  // 国・地方: 子孫の都道府県
  const prefs: string[] = [];
  const walk = (id: string) => {
    for (const a of AREAS.filter((x) => x.parent_id === id)) {
      if (a.level === "prefecture") prefs.push(a.code!);
      else walk(a.id);
    }
  };
  walk(area.id);
  return { prefs, cities: [], area };
}

/** ジャンル ID または名称を、子孫を含む ID の集合にする */
export function resolveGenres(input: string): string[] {
  const out = new Set<string>();
  for (const part of input.split(",").map((s) => s.trim()).filter(Boolean)) {
    const g = GENRES.find((x) => x.id === part) ?? GENRES.find((x) => x.name === part || x.name_en?.toLowerCase() === part.toLowerCase() || x.aliases?.some((a) => a === part || a.toLowerCase() === part.toLowerCase())) ?? GENRES.find((x) => x.name.includes(part)) ?? GENRES.find((x) => x.aliases?.some((a) => a.includes(part)));
    if (!g) throw new BadRequest(`unknown genre: ${part}（GET /v1/taxonomy/genres で一覧を確認できます）`);
    for (const id of expandGenre(g.id)) out.add(id);
  }
  return [...out];
}

/** 並び順を検証して返す。不正な値は BadRequest */
export function sortMode(p: SearchParams): "start" | "ending" {
  if (!p.sort || p.sort === "start") return "start";
  if (p.sort === "ending") return "ending";
  throw new BadRequest("sort は start（開始日順）/ ending（終了日が近い順）");
}

function encodeCursor(row: { start_date: string; end_date: string; id: string }, mode: "start" | "ending"): string {
  const raw = mode === "ending" ? `e:${row.end_date}|${row.start_date}|${row.id}` : `${row.start_date}|${row.id}`;
  return btoa(raw).replace(/=+$/, "");
}
function decodeCursor(c: string, mode: "start" | "ending"): { start_date: string; end_date: string; id: string } {
  try {
    const raw = atob(c);
    if (mode === "ending") {
      if (!raw.startsWith("e:")) throw new Error();
      const [end_date, start_date, id] = raw.slice(2).split("|");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(end_date) || !/^\d{4}-\d{2}-\d{2}$/.test(start_date) || !id) throw new Error();
      return { start_date, end_date, id };
    }
    const [start_date, id] = raw.split("|");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start_date) || !id) throw new Error();
    return { start_date, end_date: start_date, id };
  } catch {
    throw new BadRequest("invalid cursor");
  }
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const ATTENDANCE_MODES = ["offline", "online", "mixed"] as const;

/** attendance_mode の指定を値の配列にする。未指定は null（既定に任せる）、all は 3 種すべて */
export function parseAttendanceModes(input: string | undefined): string[] | null {
  if (!input) return null;
  const out = new Set<string>();
  for (const part of input.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean)) {
    if (part === "all" || part === "any") return [...ATTENDANCE_MODES];
    if (part === "in_person" || part === "onsite") {
      out.add("offline");
      out.add("mixed");
    } else if (part === "hybrid") out.add("mixed");
    else if ((ATTENDANCE_MODES as readonly string[]).includes(part)) out.add(part);
    else throw new BadRequest("attendance_mode は offline / online / mixed（カンマ区切り可）、in_person（= offline,mixed）、all");
  }
  return out.size ? [...out] : null;
}

export interface EventWithVenue extends EventRow {
  v_name: string | null;
  v_address: string | null;
  v_lat: number | null;
  v_lng: number | null;
  v_area_id: string | null;
  v_url: string | null;
  o_name: string | null;
  o_url: string | null;
  source_count: number;
}

export const EVENT_SELECT = `SELECT e.*, v.name AS v_name, v.address AS v_address, v.lat AS v_lat, v.lng AS v_lng, v.area_id AS v_area_id, v.url AS v_url,
  o.name AS o_name, o.url AS o_url,
  (SELECT COUNT(DISTINCT source_id) FROM observations ob WHERE ob.event_id = e.id) AS source_count
  FROM events e LEFT JOIN venues v ON v.id = e.venue_id LEFT JOIN organizers o ON o.id = e.organizer_id`;

/** opts.maxLimit: 1 回に返す件数の上限（公開 API は 100。サイト内の一覧は多めに取る） */
export async function searchEvents(db: D1Database, p: SearchParams, opts: { maxLimit?: number } = {}): Promise<{ items: EventWithVenue[]; next_cursor: string | null; applied: Record<string, unknown> }> {
  let page = buildWhere(p);
  const { applied, near } = page;
  const mode = sortMode(p);
  const limit = Math.min(opts.maxLimit ?? 100, Math.max(1, Number(p.limit ?? "20") || 20));
  const order = mode === "ending" ? "e.end_date ASC, e.start_date ASC, e.id ASC" : "e.start_date ASC, e.id ASC";
  // 矩形の角の候補を除外しても、円内の次の1件が見つかるまで読み進める。
  const rows: EventWithVenue[] = [];
  const batchSize = near ? Math.max(32, limit + 1) : limit + 1;
  while (true) {
    const { where, binds } = page;
    const sql = `${EVENT_SELECT} ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY ${order} LIMIT ${batchSize}`;
    const batch = (await db.prepare(sql).bind(...binds).all<EventWithVenue>()).results;
    for (const row of batch) {
      if (!near || (row.v_lat !== null && row.v_lng !== null && haversine(near.lat, near.lng, row.v_lat, row.v_lng) <= near.r)) {
        rows.push(row);
        if (rows.length > limit) break;
      }
    }
    if (!near || rows.length > limit || batch.length < batchSize) break;
    // 内部は走査済みの末尾、利用者には返却済みの末尾を使う。
    page = buildWhere({ ...p, cursor: encodeCursor(batch[batch.length - 1], mode) });
  }
  const hasMore = rows.length > limit;
  const items = rows.slice(0, limit);
  return { items, next_cursor: hasMore ? encodeCursor(items[items.length - 1], mode) : null, applied };
}

/** 条件に合う件数（cursor は無視する）。near は概算（四角の範囲で数える） */
export async function countEvents(db: D1Database, p: SearchParams): Promise<number> {
  const { where, binds } = buildWhere({ ...p, cursor: undefined });
  const sql = `SELECT COUNT(*) AS n FROM events e LEFT JOIN venues v ON v.id = e.venue_id ${where.length ? "WHERE " + where.join(" AND ") : ""}`;
  return (await db.prepare(sql).bind(...binds).first<{ n: number }>())?.n ?? 0;
}

/** 条件に合うイベントの ID と更新日時だけを、順に offset から limit 件（サイトマップ用。1 回の問い合わせで済ませる） */
export async function eventIds(db: D1Database, p: SearchParams, offset: number, limit: number): Promise<{ id: string; updated_at: string | null }[]> {
  const { where, binds } = buildWhere({ ...p, cursor: undefined });
  const sql = `SELECT e.id, e.updated_at FROM events e LEFT JOIN venues v ON v.id = e.venue_id ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY e.start_date ASC, e.id ASC LIMIT ${Math.floor(limit)} OFFSET ${Math.floor(offset)}`;
  return (await db.prepare(sql).bind(...binds).all<{ id: string; updated_at: string | null }>()).results;
}

/**
 * キーワードを LIKE のパターン（%…%）にする。
 * D1 は LIKE のパターンを 50 バイトまでに制限していて、超えると問い合わせ全体がエラーになる。
 * イベント名を丸ごと検索語にすると日本語ではすぐ超えて 500 になっていた（Issue 85）ので、
 * 長い語は 48 バイト以内の切れ目に分け、すべてを含むものを探す（AND）。
 */
export const LIKE_PATTERN_MAX_BYTES = 50;
export function keywordPatterns(q: string): string[] {
  const enc = new TextEncoder();
  const limit = LIKE_PATTERN_MAX_BYTES - 2; // 前後の % の分
  const out: string[] = [];
  for (const raw of q.normalize("NFKC").split(/\s+/).filter(Boolean).slice(0, 5)) {
    const term = raw.replace(/[%_]/g, "");
    let piece = "";
    let bytes = 0;
    for (const ch of term) {
      const n = enc.encode(ch).length;
      if (bytes + n > limit) {
        out.push(`%${piece}%`);
        piece = "";
        bytes = 0;
      }
      piece += ch;
      bytes += n;
    }
    if (piece) out.push(`%${piece}%`);
  }
  // 問い合わせが重くなりすぎないよう、切れ目の数にも上限を置く
  return out.slice(0, 10);
}

function buildWhere(p: SearchParams): { where: string[]; binds: unknown[]; applied: Record<string, unknown>; near: { lat: number; lng: number; r: number } | null } {
  const where: string[] = [];
  const binds: unknown[] = [];
  const bind = (v: unknown) => {
    binds.push(v);
    return `?${binds.length}`;
  };
  const applied: Record<string, unknown> = {};

  const from = p.from ?? (p.updated_since ? undefined : jstDate());
  if (from) {
    if (!DATE_RE.test(from)) throw new BadRequest("from は YYYY-MM-DD");
    where.push(`e.end_date >= ${bind(from)}`);
    applied.from = from;
  }
  if (p.to) {
    if (!DATE_RE.test(p.to)) throw new BadRequest("to は YYYY-MM-DD");
    where.push(`e.start_date <= ${bind(p.to)}`);
    applied.to = p.to;
  }
  // 開始日基準の絞り込み。from/to（期間の重なり）では長期開催の開催中イベントが残り、
  // 「これから始まるもの」を探す用途に合わないため、開始日そのものを見る条件を別に用意する
  if (p.starts_from) {
    if (!DATE_RE.test(p.starts_from)) throw new BadRequest("starts_from は YYYY-MM-DD");
    where.push(`e.start_date >= ${bind(p.starts_from)}`);
    applied.starts_from = p.starts_from;
  }
  if (p.starts_to) {
    if (!DATE_RE.test(p.starts_to)) throw new BadRequest("starts_to は YYYY-MM-DD");
    where.push(`e.start_date <= ${bind(p.starts_to)}`);
    applied.starts_to = p.starts_to;
  }
  // 開催形態。エリア・府県・地点で絞るときの既定は現地開催（offline / mixed）だけ。
  // 以前はエリア指定でもオンラインの催しを全部混ぜていて、「関西」で探すとウェビナーばかりになっていた（Issue 81）
  const modes = parseAttendanceModes(p.attendance_mode);
  const placeFilter = !!(p.area || p.pref || p.near);
  const effectiveModes = modes ?? (placeFilter ? ["offline", "mixed"] : null);
  if (effectiveModes) {
    where.push(`e.attendance_mode IN (${effectiveModes.map(bind).join(",")})`);
    applied.attendance_mode = effectiveModes;
  }
  // オンラインの催しは府県を持たないことが多いので、明示的に求められたときはエリアの条件に関係なく含める
  const onlineAnywhere = !!effectiveModes?.includes("online");
  if (p.area) {
    const a = resolveArea(p.area);
    applied.area = a.area.id;
    const online = onlineAnywhere ? ` OR e.attendance_mode = 'online'` : "";
    if (a.cities.length) where.push(`(e.city_code IN (${a.cities.map(bind).join(",")})${online})`);
    else if (a.prefs.length) where.push(`(e.pref_code IN (${a.prefs.map(bind).join(",")})${online})`);
  }
  if (p.pref) {
    const codes = p.pref.split(",").map((s) => s.trim()).filter(Boolean).map((s) => (/^\d{1,2}$/.test(s) ? s.padStart(2, "0") : resolveArea(s).prefs[0]));
    where.push(`(e.pref_code IN (${codes.map(bind).join(",")})${onlineAnywhere ? ` OR e.attendance_mode = 'online'` : ""})`);
    applied.pref = codes;
  }
  if (p.genre) {
    const ids = resolveGenres(p.genre);
    where.push(`EXISTS (SELECT 1 FROM json_each(e.genres) j WHERE j.value IN (${ids.map(bind).join(",")}))`);
    applied.genre = ids;
  }
  if (p.audience) {
    where.push(`e.audience = ${bind(p.audience)}`);
    applied.audience = p.audience;
  }
  if (p.free === "true" || p.free === "1") {
    where.push(`e.admission = 'free'`);
    applied.free = true;
  } else if (p.admission) {
    where.push(`e.admission = ${bind(p.admission)}`);
    applied.admission = p.admission;
  }
  if (p.q) {
    for (const t of keywordPatterns(p.q)) {
      where.push(`(e.name LIKE ${bind(t)} OR v.name LIKE ?${binds.length} OR e.organizer_name LIKE ?${binds.length} OR e.hall LIKE ?${binds.length} OR e.venue_name LIKE ?${binds.length})`);
    }
    applied.q = p.q;
  }
  if (p.min_confidence) {
    const c = Number(p.min_confidence);
    if (Number.isNaN(c)) throw new BadRequest("min_confidence は 0〜1 の数");
    where.push(`e.confidence >= ${bind(c)}`);
    applied.min_confidence = c;
  }
  if (p.updated_since) {
    if (Number.isNaN(Date.parse(p.updated_since))) throw new BadRequest("updated_since は ISO 8601 の日時");
    where.push(`e.updated_at > ${bind(new Date(p.updated_since).toISOString())}`);
    applied.updated_since = p.updated_since;
  }
  const includeCancelled = p.include_cancelled === "true" || p.include_cancelled === "1" || !!p.updated_since;
  if (!includeCancelled) where.push(`e.status != 'cancelled'`);
  // 会場未定で保留中のもの（府県が無く、オンライン開催でもない）は、求められたときだけ出す
  // 保留: 会場・府県が未定のもの、または会期が 1 年を超えていて別のサイトで確認できていないもの（hold_reason）
  const PENDING = `((e.pref_code IS NULL AND e.attendance_mode != 'online') OR e.hold_reason IS NOT NULL)`;
  const pending = p.pending ?? "exclude";
  if (pending === "exclude") where.push(`NOT ${PENDING}`);
  else if (pending === "only") where.push(PENDING);
  else if (pending !== "include") throw new BadRequest("pending は exclude / include / only");
  if (pending !== "exclude") applied.pending = pending;
  if (p.venue_id) {
    where.push(`e.venue_id = ${bind(p.venue_id)}`);
    applied.venue_id = p.venue_id;
  }
  if (p.organizer_id) {
    where.push(`e.organizer_id = ${bind(p.organizer_id)}`);
    applied.organizer_id = p.organizer_id;
  }
  let near: { lat: number; lng: number; r: number } | null = null;
  if (p.radius_km !== undefined && !p.near) throw new BadRequest("radius_km には near が必要です");
  if (p.near) {
    const parts = p.near.split(",");
    const [lat, lng] = parts.map(Number);
    const r = Number(p.radius_km ?? "10");
    if (parts.length !== 2 || parts.some(x => !x.trim()) || ![lat, lng, r].every(Number.isFinite) ||
        Math.abs(lat) > 90 || Math.abs(lng) > 180 || r < 0) throw new BadRequest("near は緯度,経度、radius_km は0以上の数");
    near = { lat, lng, r };
    const dLat = r / 111;
    const dLng = r / (111 * Math.cos((lat * Math.PI) / 180));
    where.push(`v.lat BETWEEN ${bind(lat - dLat)} AND ${bind(lat + dLat)} AND v.lng BETWEEN ${bind(lng - dLng)} AND ${bind(lng + dLng)}`);
    applied.near = { lat, lng, radius_km: r };
  }
  const mode = sortMode(p);
  if (p.sort) applied.sort = mode;
  if (p.cursor) {
    const c = decodeCursor(p.cursor, mode);
    if (mode === "ending") {
      where.push(`(e.end_date > ${bind(c.end_date)} OR (e.end_date = ?${binds.length} AND (e.start_date > ${bind(c.start_date)} OR (e.start_date = ?${binds.length} AND e.id > ${bind(c.id)}))))`);
    } else {
      where.push(`(e.start_date > ${bind(c.start_date)} OR (e.start_date = ?${binds.length} AND e.id > ${bind(c.id)}))`);
    }
  }
  return { where, binds, applied, near };
}

/** ID でイベントを引く。重複の統合で消えた ID（event_aliases）なら、統合先のイベントを返す */
export async function getEvent(db: D1Database, id: string): Promise<EventWithVenue | null> {
  const e = await db.prepare(`${EVENT_SELECT} WHERE e.id = ?1`).bind(id).first<EventWithVenue>();
  if (e) return e;
  return db.prepare(`${EVENT_SELECT} WHERE e.id = (SELECT event_id FROM event_aliases WHERE old_id = ?1)`).bind(id).first<EventWithVenue>();
}

function haversine(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const a = Math.sin(toRad(lat2 - lat1) / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(toRad(lng2 - lng1) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(a));
}
