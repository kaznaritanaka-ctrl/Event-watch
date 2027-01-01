// 正規化・重複排除・保存。
// 抽出結果（RawEvent）を会場・主催者に解決し、既存イベントと突き合わせて D1 に書く。
import { isNotice } from "./notice";
import { prefFromText, PREFS } from "../lib/prefs";
import type { RawEvent } from "./types";
import { scheduleProblem } from "./schedule";
import { observationSnapshot, versionStmt } from "./versions";
import { parseDateRange } from "./dates";
import { classify, GENRE_VERSION } from "./classify";
import { cleanText, normalizeName, nameSimilarity, containsName, truncate } from "../lib/text";
import { stableEventId, ulid } from "../lib/ids";
import { nowIso, jstDate } from "../lib/time";
import { allVenues, allOrganizers, parseJsonArray, sourceCategory, type EventRow, type OrganizerRow, type SourceRow, type VenueRow } from "../db";


/** 抽出器ごとの基本の照合度 */
/** 申込プラットフォームだけで見つかったイベントの照合度の上限（会場・主催者側で裏が取れたら上がる） */
export const PLATFORM_ONLY_CONFIDENCE_CAP = 0.6;

const BASE_CONFIDENCE: Record<string, number> = {
  jsonld: 0.85,
  // 自治体のイベント情報集約サイト（AI で抽出した二次情報）。platform 扱いなので上限 0.6 で頭打ちになる
  "aggregator:jsonld": 0.7,
  ics: 0.8,
  doorkeeper: 0.8,
  connpass: 0.8,
  // 会場公式サイト自身のイベント API（構造化データがそのまま取れるので jsonld と同格）
  "atc-api": 0.85,
  // アクセスサッポロの月別ページ埋め込みデータ（会場自身のシステムが出す構造化データ）
  axes: 0.8,
  // STUDIO CMS の公式 API（構造化フィールドはあるが日付はテキスト＋年の推定なので API 標準の 0.8）
  "studio-api": 0.8,
  // Google カレンダー API（会場が自ら公開しているカレンダー。iCal と同じ中身なので ics と同格）
  "gcal-api": 0.8,
  "html:table": 0.75,
  "html:selectors": 0.75,
  "html:daylist": 0.75,
  "json:list": 0.8,
  "html:blocks": 0.65,
  rss: 0.5,
};

export interface Lookup {
  venues: VenueRow[];
  organizers: OrganizerRow[];
}

export async function loadLookup(db: D1Database): Promise<Lookup> {
  return { venues: await allVenues(db), organizers: await allOrganizers(db) };
}

function namesOf(row: { name: string; aliases: string }): string[] {
  return [row.name, ...parseJsonArray(row.aliases)].map((n) => n.normalize("NFKC").toLowerCase()).filter((n) => n.length >= 2);
}

/** 文字列に含まれる会場名（別名を含む）のうち、もっとも長く一致する会場 */
export function matchVenueByText(text: string, venues: VenueRow[]): VenueRow | null {
  const t = text.normalize("NFKC").toLowerCase();
  let best: { v: VenueRow; len: number } | null = null;
  for (const v of venues) {
    for (const n of namesOf(v)) {
      if (n.length >= 3 && t.includes(n) && (!best || n.length > best.len)) best = { v, len: n.length };
    }
  }
  return best?.v ?? null;
}

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

export function resolveVenue(raw: RawEvent, source: Pick<SourceRow, "venue_id" | "config">, lookup: Lookup): VenueRow | null {
  const cfg = safeJson(source.config);
  if (cfg.venueFromHall && raw.hall) {
    const v = matchVenueByText(raw.hall, lookup.venues);
    if (v) return v;
  }
  if (raw.venueName) {
    const v = matchVenueByText(`${raw.venueName} ${raw.address ?? ""}`, lookup.venues);
    if (v) return v;
  }
  // 座標で近くの会場に寄せるのは、場所の名前が無いときだけ。名前があってどの会場にも当たらないなら、近くの別の建物とみなす
  // （西日本総合展示場から数百 m の専門学校で開く勉強会を、西日本総合展示場の催しとしていた）
  if (!raw.venueName && raw.lat !== undefined && raw.lng !== undefined && !Number.isNaN(raw.lat) && !Number.isNaN(raw.lng)) {
    let best: { v: VenueRow; d: number } | null = null;
    for (const v of lookup.venues) {
      if (v.lat === null || v.lng === null) continue;
      const d = haversineKm(raw.lat, raw.lng, v.lat, v.lng);
      if (d <= 0.3 && (!best || d < best.d)) best = { v, d };
    }
    if (best) return best.v;
  }
  // 会場のカレンダーから読んだもので、会場の記載が無ければ、そのソースの会場とみなす
  if (source.venue_id && !raw.venueName && !raw.address) return lookup.venues.find((v) => v.id === source.venue_id) ?? null;
  return null;
}

export function resolveOrganizer(name: string | undefined, lookup: Lookup): OrganizerRow | null {
  if (!name) return null;
  const t = name.normalize("NFKC").toLowerCase();
  let best: { o: OrganizerRow; len: number } | null = null;
  for (const o of lookup.organizers) {
    for (const n of namesOf(o)) {
      if (n.length >= 3 && (t.includes(n) || (t.length >= 4 && n.includes(t))) && (!best || n.length > best.len)) best = { o, len: n.length };
    }
  }
  return best?.o ?? null;
}

export function prefFromAddress(address: string | undefined): string | null {
  return prefFromText(address, true);
}

function safeJson(s: string | null | undefined): any {
  try {
    return s ? JSON.parse(s) : {};
  } catch {
    return {};
  }
}

function formatDateJa(start: string, end: string): string {
  const f = (d: string) => `${+d.slice(0, 4)}年${+d.slice(5, 7)}月${+d.slice(8, 10)}日`;
  if (start === end) return f(start);
  if (start.slice(0, 7) === end.slice(0, 7)) return `${f(start)}〜${+end.slice(8, 10)}日`;
  if (start.slice(0, 4) === end.slice(0, 4)) return `${f(start)}〜${+end.slice(5, 7)}月${+end.slice(8, 10)}日`;
  return `${f(start)}〜${f(end)}`;
}

/** 正規化済みのイベント（D1 に書く直前の形） */
export interface NormalizedEvent {
  name: string;
  normalized_name: string;
  summary: string;
  genres: string[];
  primary_genre: string | null;
  audience: string | null;
  admission: string;
  attendance_mode: string;
  status: string;
  start_date: string;
  end_date: string;
  start_time: string | null;
  end_time: string | null;
  venue_id: string | null;
  venue_name: string | null;
  hall: string | null;
  organizer_id: string | null;
  organizer_name: string | null;
  pref_code: string | null;
  city_code: string | null;
  url: string | null;
  /** 申込・購入（#68）。offers は価格・受付状況・販売期間の JSON */
  ticket_url: string | null;
  registration_url: string | null;
  offers: string | null;
  confidence: number;
}

/**
 * 収集した URL は http(s) だけを残す（javascript: などを公開ページのリンクにしない）。
 * 判定はブラウザと同じ WHATWG の URL 解釈で行う。タブや制御文字でスキーム名を
 * 偽装する文字列（"java\tscript:" など）も、new URL が javascript: と解釈するので弾ける
 */
export function httpUrl(u: string | null | undefined, base?: string | null): string | null {
  if (!u) return null;
  try {
    const p = new URL(u, base ?? undefined).protocol;
    return p === "http:" || p === "https:" ? u : null;
  } catch {
    return null;
  }
}

/** 価格・受付状況・販売期間を API に出す形の JSON にする。何も分からなければ null */
export function offersJson(o: RawEvent["offers"]): string | null {
  if (!o) return null;
  const date = (d?: string) => (d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : undefined);
  const v = {
    price_min: o.priceMin,
    price_max: o.priceMax,
    currency: o.currency ?? (o.priceMin !== undefined ? "JPY" : undefined),
    availability: o.availability,
    sales_start: date(o.salesStart),
    sales_end: date(o.salesEnd),
  };
  const kept = Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined));
  return Object.keys(kept).length ? JSON.stringify(kept) : null;
}

export function normalizeEvent(raw: RawEvent, source: Pick<SourceRow, "venue_id" | "config"> & { kind?: string; organizer_id?: string | null; url?: string | null }, lookup: Lookup, refDate: string): NormalizedEvent | null {
  let name = cleanText(raw.name);
  if (!name || name.length < 2) return null;
  // 休館・休廊の告知やクラウドファンディングの呼びかけは催しとして保存しない（src/ingest/notice.ts）
  if (isNotice(name)) return null;
  let start = raw.start;
  let end = raw.end;
  let startTime = raw.startTime ?? null;
  let endTime = raw.endTime ?? null;
  if (!start && raw.dateText) {
    const r = parseDateRange(raw.dateText, { refDate });
    if (!r) return null;
    ({ start, end, startTime, endTime } = r);
  }
  if (!start) return null;
  end = end && end >= start ? end : start;

  const cfg = safeJson(source.config);
  // 会場のカレンダーの「会場」の欄が館やホールの名前（「第1展示館」「全館」など）で、どの会場にも当たらないものは、
  // そのソースの会場の中の場所として読む。以前は会場が決まらず府県も無いため「会場未定」の保留になり、公開されなかった（ポートメッセなごや）
  if (source.venue_id && raw.venueName && !raw.address && !matchVenueByText(raw.venueName, lookup.venues)) {
    raw = { ...raw, hall: raw.hall ?? raw.venueName, venueName: undefined };
  }
  const venue = resolveVenue(raw, source, lookup);
  const organizerName: string | undefined = raw.organizerName ?? (typeof cfg.organizer === "string" ? cfg.organizer : undefined);
  const organizer = resolveOrganizer(organizerName, lookup);
  let pref = venue?.pref_code ?? prefFromAddress(raw.address) ?? prefFromAddress(raw.venueName) ?? prefFromText(raw.hall);
  // 大学や支援機関など会場を持たない情報源: 題名や場所に地名があればその府県、無ければ機関の府県で開くものとみなす
  // 府県の観光協会の一覧（pinPref）は県内の催しだけを載せるので、題名の地名（「北野天満宮 初天神」の天神など）で府県を変えない
  if (!pref && typeof cfg.defaultPref === "string") pref = cfg.pinPref === true ? cfg.defaultPref : prefFromText(`${name} ${raw.hall ?? ""} ${raw.venueName ?? ""}`) ?? cfg.defaultPref;
  // 府県が分からないもの（会期は決まったが会場が未定・一覧に会場が無い）は捨てずに「会場未定」として保留する。
  // 公開の検索には出さず、会場側・主催者側で会場が分かって統合されたときに府県が入り、公開される

  let status = raw.status ?? "scheduled";
  if (/【?(開催)?中止】?|開催中止|中止となりました/.test(name)) status = "cancelled";
  else if (/【?延期】?|開催延期/.test(name)) status = "postponed";

  const cls = classify({
    name,
    hints: [...(raw.hints ?? []), raw.hall ?? ""].filter(Boolean),
    venueGenres: venue ? parseJsonArray(venue.default_genres) : [],
    organizerGenres: organizer ? parseJsonArray(organizer.default_genres) : [],
    // 自治体・観光協会の集約サイトの催しで題名から分けられないもの（公民館の催し・地域の行事など）は「暮らし・体験」にする
    fallbackGenres: cfg.category === "aggregator" ? ["lifestyle"] : [],
  });

  // 会場名が読めないときの開催地: 住所 → ソースの地域（自治体のサイトなら「埼玉県朝霞市」）→ 地域の表示が市町村名ならその府県＋市町村名。
  // 自治体のサイトの催しはその自治体の中で開くものとして、「会場不明」にしない（2026-12-17 利用者）
  const locality = venue || raw.venueName ? null : fallbackLocality(raw, cfg, pref);
  const venueName = raw.venueName ?? locality ?? undefined;
  const venueLabel = venue?.name ?? venueName ?? null;
  const orgLabel = organizer?.name ?? (organizerName ? cleanText(organizerName) : null);
  // 自前の短い要約（元ページの紹介文は使わない）
  const summaryParts = [`${formatDateJa(start, end)}に${venueLabel ? `${venueLabel}${raw.hall && !venueLabel.includes(raw.hall) ? `（${raw.hall}）` : ""}で` : raw.attendanceMode === "online" ? "オンラインで" : ""}開催。`];
  if (orgLabel) summaryParts.push(`主催: ${orgLabel}。`);
  if (status === "cancelled") summaryParts.push("中止と告知されています。");

  let confidence = BASE_CONFIDENCE[raw.extractor] ?? 0.6;
  if (venue) confidence += 0.05;
  if (raw.url) confidence += 0.03;
  if (!raw.start && raw.dateText && !/\d{4}/.test(raw.dateText)) confidence -= 0.05; // 年を補った
  confidence = Math.max(0.1, Math.min(0.95, Math.round(confidence * 100) / 100));
  if (sourceCategory(source) === "platform") confidence = Math.min(confidence, PLATFORM_ONLY_CONFIDENCE_CAP);

  return {
    name,
    normalized_name: normalizeName(name),
    summary: truncate(summaryParts.join(""), 200),
    genres: cls.genres,
    primary_genre: cls.primary,
    audience: cls.audience,
    admission: raw.admission ?? "unknown",
    attendance_mode: raw.attendanceMode ?? "offline",
    status,
    start_date: start,
    end_date: end,
    start_time: startTime,
    end_time: endTime,
    venue_id: venue?.id ?? null,
    venue_name: venue ? null : venueName ?? null,
    hall: raw.hall ?? null,
    organizer_id: organizer?.id ?? null,
    organizer_name: orgLabel,
    pref_code: pref,
    city_code: venue?.city_code ?? null,
    url: httpUrl(raw.url, source.url),
    ticket_url: httpUrl(raw.offers?.ticketUrl, source.url),
    registration_url: httpUrl(raw.offers?.registrationUrl, source.url),
    offers: offersJson(raw.offers),
    confidence,
  };
}

/** 会場名の代わりに載せる開催地（府県＋自治体名）。分からなければ null */
export function fallbackLocality(raw: Pick<RawEvent, "address" | "hall">, cfg: Record<string, any>, pref: string | null): string | null {
  if (raw.address) return cleanText(raw.address).slice(0, 100);
  if (typeof cfg.locality === "string" && cfg.locality) return cfg.locality;
  const prefName = pref ? PREFS.find((p) => p.code === pref)?.name : undefined;
  if (prefName && raw.hall && /^[^\s、,（(]{1,10}[市町村区]$/.test(raw.hall.trim())) return `${prefName}${raw.hall.trim()}`;
  return null;
}

/** 会期が 1 年以上か。元のサイトの記載誤り（終了年の書き間違い）が多いので、別のサイトで確認できるまで公開しない。
 * ちょうど 1 年（2026-01-23〜2027-01-23 のように同じ月日で年だけ違う）も保留する（岸和田市の例）。
 * 1 年の常設展（4/1〜翌3/31 = 364 日）は対象外 */
export const LONG_PERIOD_DAYS = 365;
export function isLongPeriod(start: string, end: string): boolean {
  return (Date.parse(end + "T00:00:00Z") - Date.parse(start + "T00:00:00Z")) / 86400_000 >= LONG_PERIOD_DAYS;
}

/** 重複判定。誤統合（別の展示会が消える）は誤分割より害が大きいので、閾値は高めにする */
export function isSameEvent(a: Pick<EventRow, "url" | "venue_id" | "venue_name" | "organizer_id" | "normalized_name" | "start_date" | "end_date" | "start_time">, b: NormalizedEvent, opts: { urlDecides?: boolean } = {}): boolean {
  const overlap = a.start_date <= b.end_date && b.start_date <= a.end_date;
  if (!overlap) return false;
  if ((opts.urlDecides ?? true) && a.url && b.url && stripUrl(a.url) === stripUrl(b.url)) return true;
  const sim = nameSimilarity(a.normalized_name, b.normalized_name);
  const contains = containsName(a.normalized_name, b.normalized_name);
  if (a.venue_id && b.venue_id) {
    if (a.venue_id !== b.venue_id) return false;
    return sim >= 0.6 || contains;
  }
  if (a.organizer_id && b.organizer_id && a.organizer_id === b.organizer_id) return sim >= 0.7 || contains;
  return sim >= 0.85 && a.start_date === b.start_date;
}

/**
 * 既にある 2 件が確実に同じ催しか（取り残された重複を後からまとめる用）。isSameEvent より厳しくする。
 * 会場・府県が食い違わないことに加えて、次のどれか:
 *   - 正規化した名前と開始日が同じ
 *   - 名前（表示名）と会期が完全に同じ
 *   - 公式 URL と会期が同じで、名前がほぼ同じ（同時開催の展示会が 1 つの URL を共有する例があるので URL だけでは決めない）
 */
export function isStrictDuplicate(
  a: Pick<EventRow, "url" | "venue_id" | "pref_code" | "name" | "normalized_name" | "start_date" | "end_date">,
  b: Pick<EventRow, "url" | "venue_id" | "pref_code" | "name" | "normalized_name" | "start_date" | "end_date">,
): boolean {
  if (a.venue_id && b.venue_id && a.venue_id !== b.venue_id) return false;
  if (a.pref_code && b.pref_code && a.pref_code !== b.pref_code) return false;
  if (a.normalized_name && a.normalized_name === b.normalized_name && a.start_date === b.start_date) return true;
  const sameDates = a.start_date === b.start_date && a.end_date === b.end_date;
  if (!sameDates) return false;
  if (a.name === b.name) return true;
  return !!a.url && !!b.url && stripUrl(a.url) === stripUrl(b.url) && nameSimilarity(a.normalized_name, b.normalized_name) >= 0.85;
}

/**
 * 重複を keep にまとめる（migrations/0014 と同じ手順）。観測は keep に移し、消した ID は event_aliases に残して
 * /v1/events/{古い ID} でも keep が引けるようにする
 */
async function absorbDuplicates(db: D1Database, keep: EventRow, dups: EventRow[], now: string): Promise<void> {
  const stmts: D1PreparedStatement[] = [];
  const fill = (k: "pref_code" | "city_code" | "organizer_id" | "organizer_name" | "url") => keep[k] ?? dups.find((d) => d[k])?.[k] ?? null;
  stmts.push(
    db
      .prepare("UPDATE events SET confidence = ?2, pref_code = ?3, city_code = ?4, organizer_id = ?5, organizer_name = ?6, url = ?7 WHERE id = ?1")
      .bind(keep.id, Math.max(keep.confidence, ...dups.map((d) => d.confidence)), fill("pref_code"), fill("city_code"), fill("organizer_id"), fill("organizer_name"), fill("url")),
  );
  for (const d of dups) {
    stmts.push(db.prepare("UPDATE OR IGNORE observations SET event_id = ?2 WHERE event_id = ?1").bind(d.id, keep.id));
    stmts.push(db.prepare("DELETE FROM observations WHERE event_id = ?1").bind(d.id));
    stmts.push(db.prepare("UPDATE feedback SET event_id = ?2 WHERE event_id = ?1").bind(d.id, keep.id));
    stmts.push(db.prepare("DELETE FROM event_changes WHERE event_id = ?1").bind(d.id));
    stmts.push(db.prepare("UPDATE event_aliases SET event_id = ?2 WHERE event_id = ?1").bind(d.id, keep.id));
    stmts.push(db.prepare("INSERT OR REPLACE INTO event_aliases (old_id, event_id, merged_at) VALUES (?1, ?2, ?3)").bind(d.id, keep.id, now));
    stmts.push(db.prepare("DELETE FROM events WHERE id = ?1").bind(d.id));
  }
  // 消した側の版履歴は event_versions に残す。残す側には、まとめた ID と最も古い発見日時を持つ版を足す
  const firstSeen = [keep.created_at, ...dups.map((d) => d.created_at)].sort()[0];
  stmts.push(versionStmt(db, keep.id, "merged", now, { ids: dups.map((d) => d.id), firstSeen }));
  await db.batch(stmts);
  console.log(JSON.stringify({ dedup_absorbed: { keep: keep.id, merged: dups.map((d) => d.id) } }));
}

function stripUrl(u: string): string {
  return u.replace(/^https?:\/\//, "").replace(/\/$/, "").replace(/[?#].*$/, "").toLowerCase();
}

/** 同じ URL とみなす表記の揺れ（http/https、末尾の /）。索引を使って url = ? で引くために並べる */
function urlVariants(u: string): string[] {
  const body = u.replace(/^https?:\/\//i, "").replace(/\/$/, "");
  return [...new Set([u, `https://${body}`, `http://${body}`, `https://${body}/`, `http://${body}/`])];
}

const DUP_SCAN_LIMIT = 500;

/**
 * 既存のイベントから同じものを探す。
 * 以前は「会場が同じか会場無し」の行を会期の重なりだけで 200 件まで取って調べていたが、オンラインや会場無しの催しが
 * 数百件ある日には本物の重複が 200 件の外に落ち、同じソースの再巡回のたびに別 ID のイベントが増えていた（Issue 80）。
 * いまは当たりやすい順に、索引の効く狭い条件で段階的に引く: URL → 正規化した名前 → 会場 → 主催者 → 同じ開始日
 */
/**
 * 会期が動いた催し（延期・日程の訂正）を同じ催しとして追う（Issue #134: 1 月に 10/10、3 月に 10/17 と観測したら同じ催しの版にする）。
 * findDuplicate は会期が重なるものしか見ないので、日付が動くと別の催しができ、古い日付の行が残っていた。
 * 同じ情報源が前に観測した、同じ公式 URL・似た名前で、開始日が前後 90 日以内のものに限る。
 * 今回の一覧に古い日付のものもまだ載っていれば（毎年の回など）別の催しなので、まとめない。
 * 古い日付がもう過ぎているもの（終わった回の次の回）もまとめない。
 */
async function findMovedEvent(db: D1Database, ev: NormalizedEvent, source: SourceRow, raws: RawEvent[], today: string): Promise<{ hit: EventRow; extras: EventRow[] } | null> {
  // 一覧ページそのものの URL を付けているもの（毎月の講座など）は、URL で同じ催しとは言えない
  if (!ev.url || (source.url && stripUrl(ev.url) === stripUrl(source.url))) return null;
  const variants = urlVariants(ev.url);
  const rows = (
    await db
      .prepare(
        `SELECT e.* FROM events e JOIN observations o ON o.event_id = e.id AND o.source_id = ?1
         WHERE e.url IN (${variants.map((_, i) => `?${i + 4}`).join(",")})
           AND e.start_date BETWEEN date(?2, '-90 days') AND date(?2, '+90 days') AND e.start_date != ?2 AND e.end_date >= ?3
         ORDER BY abs(julianday(e.start_date) - julianday(?2)) LIMIT 3`,
      )
      .bind(source.id, ev.start_date, today, ...variants)
      .all<EventRow>()
  ).results;
  const sameUrl = (u: string | undefined) => !!u && stripUrl(u) === stripUrl(ev.url!);
  for (const r of rows) {
    if (nameSimilarity(r.normalized_name, ev.normalized_name) < 0.6 && !containsName(r.normalized_name, ev.normalized_name)) continue;
    // 古い日付の回が今回の一覧にもまだあれば、別の回
    if (raws.some((x) => sameUrl(x.url) && x.start === r.start_date)) continue;
    return { hit: r, extras: [] };
  }
  return null;
}

async function findDuplicate(db: D1Database, ev: NormalizedEvent, urlDecides = true): Promise<{ hit: EventRow; extras: EventRow[] } | null> {
  // 段階ごとに索引の効く狭い条件で引き、UNION ALL で 1 回の問い合わせにまとめる（D1 の問い合わせ回数の上限があるため）
  const binds: unknown[] = [ev.end_date, ev.start_date];
  const bind = (v: unknown) => {
    binds.push(v);
    return `?${binds.length}`;
  };
  const stages: string[] = [];
  if (ev.url && urlDecides) stages.push(`url IN (${urlVariants(ev.url).map(bind).join(",")})`);
  stages.push(`normalized_name = ${bind(ev.normalized_name)}`);
  if (ev.venue_id) stages.push(`venue_id = ${bind(ev.venue_id)}`);
  if (ev.organizer_id) stages.push(`organizer_id = ${bind(ev.organizer_id)}`);
  // 会場・主催者で結び付けられないものは、名前がよく似ていて開始日が同じときだけ同じとみなす（isSameEvent）ので、開始日で絞れる
  stages.push(ev.venue_id ? "start_date = ?2 AND venue_id IS NULL" : "start_date = ?2");
  const sql = stages
    .map((cond, i) => `SELECT * FROM (SELECT ${i} AS dup_stage, * FROM events WHERE start_date <= ?1 AND end_date >= ?2 AND ${cond} ORDER BY created_at ASC, id ASC LIMIT ${DUP_SCAN_LIMIT})`)
    .join(" UNION ALL ");
  const rows = (await db.prepare(sql).bind(...binds).all<EventRow & { dup_stage: number }>()).results;
  const seen = new Set<string>();
  const all: EventRow[] = [];
  for (const { dup_stage: _stage, ...r } of rows) {
    if (seen.has(r.id)) continue;
    seen.add(r.id);
    all.push(r as EventRow);
  }
  const hit = all.find((c) => isSameEvent(c, ev, { urlDecides }));
  // 以前の判定漏れでできた重複が候補に一緒に並んでいたら、ここでまとめる（Issue 84）。
  // 当たった 1 件だけを更新していると、取り残された方は二度と観測されず、別 ID のまま残り続けていた
  if (hit) return { hit, extras: all.filter((c) => c.id !== hit.id && isStrictDuplicate(hit, c)) };
  // 規則では同一と言い切れないが似ているもの（会期が重なり名前が半分ほど似ている）をログに残す。
  // 照合の規則を直す材料にし、将来はこの境界の事例だけを判定用の LLM（設計書の Clef-flash）に回せるようにする
  const near = all.find((c) => (!c.venue_id || !ev.venue_id || c.venue_id === ev.venue_id) && nameSimilarity(c.normalized_name, ev.normalized_name) >= 0.4);
  if (near) console.log(JSON.stringify({ dedup_uncertain: { existing: near.id, existing_name: near.name, new_name: ev.name, start: ev.start_date, venue: ev.venue_id } }));
  return null;
}

export interface StoreResult {
  created: number;
  updated: number;
  unchanged: number;
  skipped: number;
}

const TRACKED: (keyof NormalizedEvent)[] = ["name", "start_date", "end_date", "start_time", "end_time", "venue_id", "status", "url", "hall"];

export async function storeEvents(db: D1Database, source: SourceRow, raws: RawEvent[], sourceUrl: string, lookup: Lookup): Promise<StoreResult> {
  const now = nowIso();
  const refDate = jstDate();
  const res: StoreResult = { created: 0, updated: 0, unchanged: 0, skipped: 0 };
  const seenInBatch = new Set<string>();
  // 同時開催の展示会が 1 つの公式サイトを共有するなど、一覧の中で同じ URL が複数の催しに付いているときは、URL の一致だけで同じ催しとはみなさない
  const urlCount = new Map<string, number>();
  for (const r of raws) if (r.url) urlCount.set(stripUrl(r.url), (urlCount.get(stripUrl(r.url)) ?? 0) + 1);
  const skipRestricted = safeJson(source.config).skipRestrictedSchedule === true;
  for (const raw of raws) {
    const rawSourceUrl = httpUrl(raw.sourceUrl) ?? sourceUrl;
    const ev = normalizeEvent(raw, source, lookup, refDate);
    if (!ev) {
      res.skipped++;
      continue;
    }
    // 観光一覧の限定開催（土日のみ・毎週・休館日あり）や途中で切れた会期を、連日開催として配信しない。
    // 開催日単位で扱えるまで保存対象外（src/ingest/schedule.ts）
    if (skipRestricted && scheduleProblem(raw, ev.start_date, ev.end_date)) {
      res.skipped++;
      continue;
    }
    const batchKey = `${ev.normalized_name}|${ev.start_date}|${ev.venue_id}`;
    if (seenInBatch.has(batchKey)) {
      res.skipped++;
      continue;
    }
    seenInBatch.add(batchKey);

    // 集約サイトの参照URL は広報誌の PDF など、1 つの URL に多くの催しが載っていることが多いので、URL の一致だけでは同じとみなさない
    const urlDecides = raw.extractor !== "aggregator:jsonld" && (!ev.url || (urlCount.get(stripUrl(ev.url)) ?? 0) <= 1);
    const found = (await findDuplicate(db, ev, urlDecides)) ?? (urlDecides ? await findMovedEvent(db, ev, source, raws, refDate) : null);
    if (found?.extras.length) await absorbDuplicates(db, found.hit, found.extras, now);
    const dup = found?.hit ?? null;
    let eventId: string;
    if (!dup) {
      // 会場・正規化した名前・開始日から ID を決める。万一ぶつかったら ULID にする
      eventId = await stableEventId(`${ev.venue_id ?? ev.venue_name ?? ""}|${ev.normalized_name}|${ev.start_date}`);
      if (await db.prepare("SELECT 1 FROM events WHERE id = ?1").bind(eventId).first()) eventId = ulid();
      const insert = db
        .prepare(
          `INSERT INTO events (id, name, normalized_name, summary, genres, primary_genre, tags, audience, admission, attendance_mode, status,
             start_date, end_date, start_time, end_time, timezone, venue_id, venue_name, hall, organizer_id, organizer_name, pref_code, city_code,
             url, source_url, fetched_at, confidence, sequence, created_at, updated_at, hold_reason, genre_version, ticket_url, registration_url, offers)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, '[]', ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, 'Asia/Tokyo', ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25, 0, ?24, ?24, ?26, ?27, ?28, ?29, ?30)`,
        )
        .bind(
          eventId, ev.name, ev.normalized_name, ev.summary, JSON.stringify(ev.genres), ev.primary_genre, ev.audience, ev.admission, ev.attendance_mode, ev.status,
          ev.start_date, ev.end_date, ev.start_time, ev.end_time, ev.venue_id, ev.venue_name, ev.hall, ev.organizer_id, ev.organizer_name, ev.pref_code, ev.city_code,
          ev.url, rawSourceUrl, now, ev.confidence, isLongPeriod(ev.start_date, ev.end_date) ? "long_period" : null, GENRE_VERSION,
          ev.ticket_url, ev.registration_url, ev.offers,
        );
      // イベント・変更の記録・初版を 1 つの batch で書く
      await db.batch([insert, changeStmt(db, eventId, "created", [], now), versionStmt(db, eventId, "created", now)]);
      res.created++;
    } else {
      eventId = dup.id;
      const changed = await mergeInto(db, dup, ev, source, rawSourceUrl, now);
      if (changed) res.updated++;
      else res.unchanged++;
    }
    // 取得元ごとの観測の変化を残す（同じ内容の再取得では増やさない）
    const snapshot = observationSnapshot(ev);
    const prev = await db.prepare("SELECT snapshot FROM observations WHERE source_id = ?1 AND event_id = ?2").bind(source.id, eventId).first<{ snapshot: string | null }>();
    const obsStmts = [
      db
        .prepare(
          `INSERT INTO observations (id, source_id, event_id, source_url, external_id, extractor, extracted, fetched_at, snapshot)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
           ON CONFLICT(source_id, event_id) DO UPDATE SET external_id = COALESCE(excluded.external_id, observations.external_id), extracted = excluded.extracted, fetched_at = excluded.fetched_at, source_url = excluded.source_url, snapshot = excluded.snapshot`,
        )
        .bind(ulid(), source.id, eventId, rawSourceUrl, raw.externalId ?? null, raw.extractor, JSON.stringify(raw), now, snapshot),
    ];
    if (prev?.snapshot !== snapshot) {
      obsStmts.push(
        db
          .prepare("INSERT INTO observation_versions (id, source_id, event_id, source_url, snapshot, recorded_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)")
          .bind(ulid(), source.id, eventId, rawSourceUrl, snapshot, now),
      );
    }
    await db.batch(obsStmts);
  }
  return res;
}

function changeStmt(db: D1Database, eventId: string, type: string, fields: string[], at: string): D1PreparedStatement {
  return db
    .prepare("INSERT INTO event_changes (id, event_id, change_type, fields, changed_at) VALUES (?1, ?2, ?3, ?4, ?5)")
    .bind(ulid(), eventId, type, JSON.stringify(fields), at);
}

/** サイトの単位（www. を除いたホスト名）。同じ主催者の地域別の一覧などは独立した確認とみなさない */
export function siteOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return url;
  }
}

type SourceLike = Pick<SourceRow, "url" | "kind" | "venue_id" | "organizer_id" | "config">;

/**
 * 2 つの情報源が独立した確認になるか。別のサイトであることが条件。
 * ただし申込プラットフォーム（connpass など）は主催者自身が入力したものなので、主催者側の一覧とは独立と数えない
 */
export function isIndependent(a: SourceLike, b: SourceLike): boolean {
  if (siteOf(a.url) === siteOf(b.url)) return false;
  const ca = sourceCategory(a);
  const cb = sourceCategory(b);
  const organizerSide = (c: string) => c === "platform" || c === "organizer";
  if (organizerSide(ca) && organizerSide(cb) && (ca === "platform" || cb === "platform")) return false;
  return true;
}

/**
 * 照合度（confidence）。日時と会場を正しく読み取れている確からしさの目安で、内容の真偽や催しの質ではない。
 * 1 つのサイトだけなら読み取り方で 0.5〜0.95。会場と主催者のように別々のサイトで同じ日程が確認できたら 0.9 以上にする。
 */
export function mergedConfidence(cur: number, next: number, corroborated: boolean): number {
  const base = Math.max(cur, next);
  if (!corroborated) return Math.min(0.97, base);
  return Math.min(0.97, Math.max(0.9, base + 0.05));
}

/** 既存イベントに新しい観測を統合する。戻り値は変更があったか */
async function mergeInto(db: D1Database, cur: EventRow, ev: NormalizedEvent, source: SourceRow, sourceUrl: string, now: string): Promise<boolean> {
  // 同じソースからの再観測なら新しい値で上書きし、別ソースなら照合度が高い方を採る
  const sameSource = (await db.prepare("SELECT 1 AS x FROM observations WHERE source_id = ?1 AND event_id = ?2").bind(source.id, cur.id).first()) !== null;
  const preferNew = sameSource || ev.confidence > cur.confidence;
  // 別のサイト（会場と主催者など、互いに独立した情報源）でも同じイベントを確認できたか
  const others = (
    await db
      .prepare("SELECT DISTINCT s.url, s.kind, s.venue_id, s.organizer_id, s.config FROM observations o JOIN sources s ON s.id = o.source_id WHERE o.event_id = ?1 AND o.source_id != ?2")
      .bind(cur.id, source.id)
      .all<Pick<SourceRow, "url" | "kind" | "venue_id" | "organizer_id" | "config">>()
  ).results;
  const corroborated = others.some((o) => isIndependent(o, source));

  const next: Record<string, unknown> = {};
  const changed: string[] = [];
  // ATC の一覧 HTML は一部の期間しか示さない。API で確定した日程を再巡回で戻さない。
  const fromAtc = source.id === "s-atc-api";
  const keepAtc = source.id === "s-atc" && !!(await db.prepare(
    "SELECT 1 FROM observations WHERE event_id=?1 AND source_id='s-atc-api'"
  ).bind(cur.id).first());
  if (fromAtc && ev.admission !== "unknown" && cur.admission !== ev.admission) {
    next.admission = ev.admission;
    changed.push("admission");
  }
  for (const k of TRACKED) {
    if (["start_date", "end_date", "start_time", "end_time"].includes(k)) {
      if (keepAtc) continue;
      if (fromAtc && ev[k] != null && ev[k] !== cur[k]) {
        next[k] = ev[k];
        changed.push(k);
        continue;
      }
    }
    const nv = ev[k] as unknown;
    const ov = (cur as any)[k];
    if (nv === null || nv === undefined) continue;
    if (ov === null || ov === undefined || (preferNew && nv !== ov)) {
      if (nv !== ov) {
        next[k] = nv;
        changed.push(k);
      }
    }
  }
  // 名前に文字参照（&amp; など）が残ったまま保存された古い行は、読み直した名前に直す（#92）
  if (next.name === undefined && cur.name !== ev.name && cleanText(cur.name) === ev.name) {
    next.name = ev.name;
    changed.push("name");
  }
  // 会場未定で保留していたものに府県が分かったら公開に回る。差分の取得（updated_since）で拾えるよう変更として扱う
  if (!cur.pref_code && ev.pref_code) changed.push("pref_code");
  // 会期 1 年超の保留: 別のサイトで確認できたら解く。確認した側の会期が 1 年以内なら、そちらの会期を採る（記載誤りの訂正）
  const curHeld = cur.hold_reason === "long_period";
  if (curHeld && corroborated && !isLongPeriod(ev.start_date, ev.end_date)) {
    for (const k of ["start_date", "end_date", "start_time", "end_time"] as const) {
      if (ev[k] !== (cur as any)[k] && (ev[k] !== null || k.endsWith("_time"))) {
        next[k] = ev[k];
        if (!changed.includes(k)) changed.push(k);
      }
    }
  }
  const finalStart = (next.start_date as string | undefined) ?? cur.start_date;
  const finalEnd = (next.end_date as string | undefined) ?? cur.end_date;
  const hold = isLongPeriod(finalStart, finalEnd) && !corroborated ? "long_period" : null;
  if ((cur.hold_reason ?? null) !== hold) {
    next.hold_reason = hold;
    // 公開に回る（または外れる）ので、差分の取得で拾えるよう変更として扱う
    changed.push("hold_reason");
  }
  // 申込・購入（#68）。申込先・購入先が変わったときと、受付状況が変わったとき（完売・受付終了など）は変更として通知する
  for (const k of ["ticket_url", "registration_url"] as const) {
    const nv = ev[k];
    const ov = (cur as any)[k] ?? null;
    if (nv && nv !== ov && (ov === null || preferNew)) {
      next[k] = nv;
      changed.push(k);
    }
  }
  if (ev.offers && ev.offers !== ((cur as any).offers ?? null) && (!(cur as any).offers || preferNew)) {
    next.offers = ev.offers;
    const avail = (j: string | null | undefined) => (j ? (JSON.parse(j) as { availability?: string }).availability : undefined);
    const na = avail(ev.offers);
    if (na !== undefined && na !== avail((cur as any).offers)) changed.push("availability");
  }
  // 中止・延期は照合度にかかわらず反映する
  if (ev.status !== "scheduled" && ev.status !== cur.status && !changed.includes("status")) {
    next.status = ev.status;
    changed.push("status");
  }
  // 付随する項目（変更通知の対象外）
  const mergedGenres = [...new Set([...parseJsonArray(cur.genres), ...ev.genres])];
  const extra: Record<string, unknown> = {
    genres: JSON.stringify(mergedGenres),
    primary_genre: cur.primary_genre ?? ev.primary_genre,
    organizer_id: cur.organizer_id ?? ev.organizer_id,
    organizer_name: cur.organizer_name ?? ev.organizer_name,
    pref_code: cur.pref_code ?? ev.pref_code,
    city_code: cur.city_code ?? ev.city_code,
    // 会場名の無かったものに開催地（府県＋自治体名など）が分かったら入れる
    venue_name: cur.venue_id ? cur.venue_name : cur.venue_name ?? ev.venue_name,
    confidence: mergedConfidence(cur.confidence, ev.confidence, corroborated),
  };
  // 名前が同じなのに重複判定用の正規化名が古い（文字参照を直したマイグレーションの後など）ときは、正規化名だけ合わせる
  if (cur.name === ev.name && cur.normalized_name !== ev.normalized_name) extra.normalized_name = ev.normalized_name;
  if (changed.length > 0) {
    next.normalized_name = ev.normalized_name;
    if (!keepAtc) next.summary = ev.summary;
    next.source_url = sourceUrl;
  }
  const sets = { ...extra, ...next, fetched_at: now } as Record<string, unknown>;
  if (changed.length > 0) {
    sets.sequence = cur.sequence + 1;
    sets.updated_at = now;
  }
  const keys = Object.keys(sets);
  const update = db.prepare(`UPDATE events SET ${keys.map((k, i) => `${k} = ?${i + 2}`).join(", ")} WHERE id = ?1`).bind(cur.id, ...keys.map((k) => sets[k] as any));
  if (changed.length > 0) {
    const type = next.status === "cancelled" ? "cancelled" : next.status === "postponed" ? "postponed" : "updated";
    // 現行の行・変更の記録・版を 1 つの batch で書く（片方だけ残らないように）
    await db.batch([update, changeStmt(db, cur.id, type, changed, now), versionStmt(db, cur.id, type, now)]);
    return true;
  }
  await update.run();
  return false;
}

// 同一カレンダーの既知の ID に限る。別の掲載元がある場合は掲載取り下げと催事中止を区別する。
export async function cancelCalendarEvents(db: D1Database, sourceId: string, ids: string[]): Promise<number> {
  let count = 0;
  const at = nowIso();
  const unique = [...new Set(ids)];
  for (let start = 0; start < unique.length; start += 80) {
    const chunk = unique.slice(start, start + 80);
    const rows = await db.prepare(`SELECT DISTINCT o.event_id FROM observations o JOIN events e ON e.id=o.event_id
      WHERE o.source_id=?1 AND o.external_id IN (${chunk.map((_, i) => "?" + (i + 2)).join(",")})
      AND e.status <> 'cancelled' AND NOT EXISTS
        (SELECT 1 FROM observations other WHERE other.event_id=o.event_id AND other.source_id<>o.source_id)`)
      .bind(sourceId, ...chunk).all<{ event_id: string }>();
    for (const { event_id } of rows.results) {
      await db.batch([
        db.prepare("UPDATE events SET status='cancelled', sequence=sequence+1, updated_at=?2 WHERE id=?1").bind(event_id, at),
        db.prepare("INSERT INTO event_changes (id,event_id,change_type,fields,changed_at) VALUES (?1,?2,'cancelled',?3,?4)")
          .bind(ulid(), event_id, JSON.stringify(["status"]), at),
        versionStmt(db, event_id, "cancelled", at),
      ]);
      count++;
    }
  }
  return count;
}
