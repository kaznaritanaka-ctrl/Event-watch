import { publishedMonths, monthPage } from "./search";
import { national, regional, monthly, regionPath, pagePath, regions, shift, size } from "../web/months";
// 公開 REST API。MCP・iCal・一覧ページはすべてここの関数を通る。
import type { Env } from "../env";
import { searchEvents, countEvents, eventIds, getEvent, BadRequest, SEARCH_PARAM_NAMES, AREAS, AREA_VERSION, type SearchParams, EVENT_SELECT, type EventWithVenue } from "./search";
import { toEventJson, toJsonLd, transitUrl } from "./format";
import { buildIcal } from "./ical";
import { GENRES, GENRE_VERSION } from "../ingest/classify";
import { allVenues, allOrganizers, parseJsonArray, sourceCategory, SOURCE_CATEGORIES, type SourceRow } from "../db";
export { sourceCategory };
import { randomToken, ulid } from "../lib/ids";
import { nowIso, jstDate } from "../lib/time";
import { PREFS } from "../lib/prefs";
import { openApiSpec } from "./openapi";
import { llmsTxt } from "./llms";
import { buildSharePacket } from "./share";
import { llmsTxtEn, llmsTxtKo, llmsTxtZhHant, llmsTxtZhHans } from "./llms_i18n";
import { renderListPage } from "../web/list";
import { renderEventPage } from "../web/event";
import { renderEmbedPage, renderEmbedHelp } from "../web/embed";
import { renderConnectPage } from "../web/connect";
import { eventPath, venueLabel, hallLabel, genreNames, TECH_GENRES } from "../web/common";
import { renderPrivacyPage, renderTermsPage, renderSupportPage } from "../web/privacy";
import { recordUsage, channelOf, placeOf, type UsagePoint } from "../lib/usage";

export const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, Accept, Mcp-Session-Id, Mcp-Protocol-Version",
  "Access-Control-Expose-Headers": "Mcp-Session-Id",
};

export function json(data: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...CORS_HEADERS, ...extra },
  });
}

function error(status: number, message: string): Response {
  return json({ error: { status, message } }, status);
}

export function baseUrl(env: Env, req: Request): string {
  return (env.PUBLIC_BASE_URL || new URL(req.url).origin).replace(/\/$/, "");
}

function paramsFrom(url: URL): SearchParams {
  const p: SearchParams = {};
  for (const k of SEARCH_PARAM_NAMES) {
    const v = url.searchParams.get(k);
    if (v !== null && v !== "") p[k] = v;
  }
  return p;
}

function wantsJsonLd(req: Request, url: URL): boolean {
  return url.searchParams.get("format") === "jsonld" || (req.headers.get("Accept") ?? "").includes("application/ld+json");
}

function ics(body: string, filename: string, download = false): Response {
  return new Response(body, {
    headers: { "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${filename}"`, "Cache-Control": "public, max-age=1800", ...CORS_HEADERS },
  });
}

type Handler = (req: Request, env: Env, params: Record<string, string>, url: URL) => Promise<Response>;
const routes: { method: string; pattern: RegExp; keys: string[]; handler: Handler }[] = [];
function route(method: string, path: string, handler: Handler) {
  const keys: string[] = [];
  const pattern = new RegExp("^" + path.replace(/\{(\w+)\}/g, (_, k) => (keys.push(k), "([^/]+?)")) + "$");
  routes.push({ method, pattern, keys, handler });
}

// ---------- イベント ----------

// 月別一覧は MCP や API クライアントを使えない閲覧環境にも公開する。
function csvCell(value: string): string {
  const safe = /^\s*[=+@\-＝＋＠－]/u.test(value) ? "'" + value : value;
  return '"' + safe.replace(/"/g, '""') + '"';
}

function calendarRange() {
  const first = jstDate().slice(0,7);
  return [first+"-01", shift(first,12)+"-01"] as const;
}
function calendarMonths(db: D1Database, id: string) {
  const [first, end] = calendarRange();
  const last = new Date(Date.parse(end)-86400000).toISOString().slice(0,10);
  return publishedMonths(db,id,first,last);
}
route("GET", "/events/", async (req,env) => html(national(baseUrl(env,req))));
route("GET", "/events/{region}/", async (req,env,p) => {
  const region = regions.find(a=>a.id==="jp-"+p.region);
  if (!region) return error(404,"地域が不正です");
  recordUsage(env, req, [{ kind: "page_view", channel: "web", tool: "region", place: `area:${region.id}` }]);
  return html(regional(baseUrl(env,req),region,await calendarMonths(env.DB,region.id)));
});
const showMonth: Handler = async (req,env,p) => {
  const region = regions.find(a=>a.id==="jp-"+p.region);
  if (!region || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(p.ym) ||
      (p.page !== undefined && (!/^[1-9]\d{0,5}$/.test(p.page) || p.page==="1"))) return error(404,"地域・年月・ページが不正です");
  const n = Number(p.page ?? 1);
  const from = p.ym+"-01";
  const to = new Date(Date.UTC(+p.ym.slice(0,4),+p.ym.slice(5),0)).toISOString().slice(0,10);
  const { items,total } = await monthPage(env.DB,region.id,from,to,(n-1)*size,size);
  if (n>1 && !items.length) return error(404,"ページがありません");
  recordUsage(env, req, [{ kind: "page_view", channel: "web", tool: "month", place: `area:${region.id}`, count: total }]);
  return html(monthly(baseUrl(env,req),region,p.ym,n,items,total));
};
route("GET", "/events/{region}/{ym}/", showMonth);
route("GET", "/events/{region}/{ym}/page/{page}/", showMonth);
route("GET", "/events/{region}/{file}", async (req, env, p) => {
  const region = AREAS.find(a => a.level === "region" && a.id === "jp-" + p.region);
  const match = /^(20\d{2})-(0[1-9]|1[0-2])\.(txt|csv)$/.exec(p.file);
  if (!region || !match) return error(404, "地域または年月が不正です");
  const [, year, month, format] = match;
  const from = year + "-" + month + "-01";
  const to = new Date(Date.UTC(Number(year), Number(month), 0)).toISOString().slice(0, 10);
  const base = baseUrl(env, req);
  const csv = format === "csv";
  const lines = [csv
    ? "name,start_date,end_date,start_time_jst,end_time_jst,venue,mode,genres,status,detail_url,official_url,source_url,fetched_at,confidence"
    : `# ExpoGraph ${region.name} ${year}年${month}月（日本時間・オンライン含む）\n参加前に公式情報をご確認ください。`];
  let cursor: string | undefined;
  let count = 0;
  // 上限は安全弁として置く自前の値（プラットフォーム側の制限ではない）。地域×月の一覧が
  // 2,000 件を超えた関西・関東で 503 になっていたため 2^16 まで広げた（2026-12-26）。
  // 1 ページ 1,000 件で読むので、最悪でも D1 への問い合わせは 66 回程度に収まる。
  const MONTHLY_LIST_LIMIT = 65536;
  do {
    const page = await searchEvents(env.DB, { area: region.id, attendance_mode: "all", from, to, limit: "1000", cursor }, { maxLimit: 1000 });
    for (const e of page.items) {
      const venue = [venueLabel(e), hallLabel(e)].filter(Boolean).join(" ");
      const fields = [e.name, e.start_date, e.end_date, e.start_time, e.end_time, venue,
        e.attendance_mode, genreNames(e, 10).join("・"), e.status, base + eventPath(e.id),
        e.url, e.source_url, e.fetched_at, e.confidence].map(v => String(v ?? "").replace(/[\r\n\t]+/g, " "));
      const labels = ["名称", "開始日", "終了日", "開始時刻", "終了時刻", "会場", "形式", "ジャンル", "状態", "詳細", "公式", "出典", "取得日時", "照合度"];
      lines.push(csv ? fields.map(csvCell).join(",")
        : "\n" + fields.map((v, i) => v && labels[i] + ": " + v).filter(Boolean).join("\n"));
      count++;
    }
    cursor = page.next_cursor ?? undefined;
    if (count > MONTHLY_LIST_LIMIT || (cursor && count === MONTHLY_LIST_LIMIT)) return error(503, "月別一覧の上限を超えました。検索 API をご利用ください");
  } while (cursor);
  if (!csv) lines[0] += "\n掲載件数: " + count;
  recordUsage(env, req, [{ kind: "page_view", channel: "txt", tool: csv ? "month_csv" : "month_txt", place: `area:${region.id}`, count }]);
  const newline = csv ? "\r\n" : "\n";
  return new Response(lines.join(newline) + newline, { headers: {
    ...CORS_HEADERS,
    "Content-Type": (csv ? "text/csv" : "text/plain") + "; charset=utf-8",
    "Cache-Control": "public, max-age=900",
    "X-Content-Type-Options": "nosniff",
  } });
});

route("GET", "/v1/events", async (req, env, _p, url) => {
  const base = baseUrl(env, req);
  const params = paramsFrom(url);
  const r = await searchEvents(env.DB, params);
  const channel = channelOf(req, "api");
  if (!params.cursor) {
    recordUsage(env, req, [
      { kind: "search", channel, q: params.q, genre: params.genre, place: placeOf(params), venueId: params.venue_id, count: r.items.length },
      ...r.items.slice(0, 20).map((e): UsagePoint => ({ kind: "hit", channel, eventId: e.id, genre: params.genre, place: placeOf(params) })),
    ]);
  }
  if (wantsJsonLd(req, url)) {
    return json({ "@context": "https://schema.org", "@type": "ItemList", itemListElement: r.items.map((e) => toJsonLd(e, base)) }, 200, { "Content-Type": "application/ld+json; charset=utf-8" });
  }
  const next = r.next_cursor ? new URL(url) : null;
  next?.searchParams.set("cursor", r.next_cursor!);
  return json({
    items: r.items.map((e) => toEventJson(e, base)),
    count: r.items.length,
    next_cursor: r.next_cursor,
    next: next ? `${base}${next.pathname}${next.search}` : null,
    query: r.applied,
    taxonomy_version: { areas: AREA_VERSION, genres: GENRE_VERSION },
  });
});

route("GET", "/v1/events.ics", async (req, env, _p, url) => {
  const base = baseUrl(env, req);
  const download = url.searchParams.get("download") === "1";
  // ids=A,B,C: 選んだイベントだけを 1 つの .ics にする（一覧ページの「カレンダーに登録」）
  const idsParam = url.searchParams.get("ids");
  if (idsParam) {
    const ids = [...new Set(idsParam.split(",").map((s) => s.trim()).filter(Boolean))];
    if (ids.length > 100) return error(400, "ids は 100 件までです");
    const found = (await Promise.all(ids.map((id) => getEvent(env.DB, id)))).filter((e): e is NonNullable<typeof e> => !!e);
    if (!found.length) return error(404, "event not found");
    const channel = channelOf(req, download ? "web" : "ical");
    recordUsage(env, req, [{ kind: "calendar_request", channel, count: found.length }]);
    recordUsage(env, req, found.map((e) => ({ kind: "calendar_add", channel, eventId: e.id })));
    const mode = url.searchParams.get("ical_mode") === "first_day" ? "first_day" : "all_days";
    return ics(buildIcal(found, { calName: url.searchParams.get("name") ?? "ExpoGraph", mode, base, host: new URL(base).host }), "expograph.ics", download);
  }
  const p = paramsFrom(url);
  p.limit = p.limit ?? "100";
  const r = await searchEvents(env.DB, { ...p, include_cancelled: "true" });
  recordUsage(env, req, [{ kind: "ical_feed", channel: channelOf(req, "ical"), q: p.q, genre: p.genre, place: placeOf(p), venueId: p.venue_id, count: r.items.length }]);
  const mode = url.searchParams.get("ical_mode") === "first_day" ? "first_day" : "all_days";
  return ics(buildIcal(r.items, { calName: url.searchParams.get("name") ?? "ExpoGraph", mode, base, host: new URL(base).host }), "expograph.ics");
});

route("GET", "/v1/events/{id}.ics", async (req, env, p, url) => {
  const e = await getEvent(env.DB, p.id);
  if (!e) return error(404, "event not found");
  const base = baseUrl(env, req);
  const dl = url.searchParams.get("download") === "1";
  const channel = channelOf(req, dl ? "web" : "ical");
  recordUsage(env, req, [{ kind: "calendar_request", channel, count: 1 }]);
  recordUsage(env, req, [{ kind: "calendar_add", channel, eventId: e.id }]);
  return ics(buildIcal([e], { calName: e.name, base, host: new URL(base).host }), `${e.id}.ics`, url.searchParams.get("download") === "1");
});

route("GET", "/v1/events/{id}", async (req, env, p, url) => {
  const e = await getEvent(env.DB, p.id);
  if (!e) return error(404, "event not found");
  const base = baseUrl(env, req);
  // MCP の get_event は JSON と JSON-LD を続けて読むので、JSON-LD の側は数えない
  if (!(wantsJsonLd(req, url) && channelOf(req, "api") === "mcp")) recordUsage(env, req, [{ kind: "event_view", channel: channelOf(req, "api"), eventId: e.id }]);
  if (wantsJsonLd(req, url)) return json(toJsonLd(e, base), 200, { "Content-Type": "application/ld+json; charset=utf-8" });
  const sources = (
    await env.DB.prepare(
      `SELECT ob.source_id, s.name AS source_name, ob.source_url, ob.extractor, ob.fetched_at FROM observations ob JOIN sources s ON s.id = ob.source_id WHERE ob.event_id = ?1 ORDER BY ob.fetched_at DESC`,
    )
      .bind(e.id)
      .all()
  ).results;
  const changes = (await env.DB.prepare("SELECT change_type, fields, changed_at FROM event_changes WHERE event_id = ?1 ORDER BY changed_at DESC LIMIT 20").bind(e.id).all<any>()).results.map((c) => ({
    ...c,
    fields: parseJsonArray(c.fields),
  }));
  return json({ ...toEventJson(e, base), sources, changes });
});

// おすすめパケット（他の人に勧めるための、事実だけの紹介文テキスト）
route("GET", "/v1/events/{id}/share.txt", async (req, env, p) => {
  const e = await getEvent(env.DB, p.id);
  if (!e) return error(404, "event not found");
  const base = baseUrl(env, req);
  recordUsage(env, req, [{ kind: "event_share", channel: channelOf(req, "api"), eventId: e.id }]);
  return new Response(buildSharePacket(e, base), { headers: { "Content-Type": "text/plain; charset=utf-8", ...CORS_HEADERS } });
});

// ---------- 会場・主催者 ----------

route("GET", "/v1/venues", async (req, env, _p, url) => {
  const q = url.searchParams.get("q")?.normalize("NFKC").toLowerCase();
  const pref = url.searchParams.get("pref");
  let venues = await allVenues(env.DB);
  const venueId = url.searchParams.get("venue_id");
  if (venueId !== null) venues = venues.filter((v) => v.id === venueId);
  if (q) venues = venues.filter((v) => [v.name, ...parseJsonArray(v.aliases), v.address ?? ""].some((n) => n.normalize("NFKC").toLowerCase().includes(q)));
  if (pref) venues = venues.filter((v) => v.pref_code === pref.padStart(2, "0"));
  const base = baseUrl(env, req);
  // アクセス情報（#163）。公式の案内から入れた会場だけ。分からない値は null。経路は「すぐ」→徒歩分数の短い順→未確認の順
  const tri = (x: number | null) => (x === null ? null : x === 1);
  const routesByVenue = new Map<string, any[]>();
  for (const r of (await env.DB.prepare("SELECT * FROM venue_access_routes ORDER BY venue_id, CASE WHEN walk_minutes IS NULL AND walk_text LIKE '%すぐ%' THEN 0 WHEN walk_minutes IS NULL THEN 2 ELSE 1 END, walk_minutes, id").all<any>()).results) {
    const list = routesByVenue.get(r.venue_id) ?? [];
    list.push({
      station: r.station, lines: parseJsonArray(r.lines), pref_code: r.pref_code, exit: r.exit, destination: r.destination,
      walk_minutes: r.walk_minutes, walk_text: r.walk_text, direct_connection: tri(r.direct_connection), covered: tri(r.covered), step_free: tri(r.step_free),
      note: r.note, source_url: r.source_url, checked_at: r.checked_at,
    });
    routesByVenue.set(r.venue_id, list);
  }
  const facilities = new Map<string, any>();
  for (const f of (await env.DB.prepare("SELECT * FROM venue_facilities").all<any>()).results) {
    facilities.set(f.venue_id, {
      elevator: tri(f.elevator), wheelchair_rental: tri(f.wheelchair_rental), accessible_toilet: tri(f.accessible_toilet),
      accessible_parking_spaces: f.accessible_parking_spaces, parking_available: tri(f.parking_available), parking_capacity: f.parking_capacity,
      notes: f.notes, source_urls: parseJsonArray(f.source_urls), checked_at: f.checked_at,
    });
  }
  return json({
    items: venues.map((v) => ({
      id: v.id,
      name: v.name,
      aliases: parseJsonArray(v.aliases),
      address: v.address,
      lat: v.lat,
      lng: v.lng,
      geo_precision: v.geo_precision,
      pref_code: v.pref_code,
      city_code: v.city_code,
      area_id: v.area_id,
      venue_type: v.venue_type,
      url: v.url,
      transit_url: transitUrl(v.name, v.address, v.lat, v.lng),
      access_url: v.access_url ?? null,
      access: routesByVenue.get(v.id) ?? [],
      facilities: facilities.get(v.id) ?? null,
      events: `${base}/v1/venues/${v.id}/events`,
    })),
  });
});

route("GET", "/v1/venues/{id}/events", async (req, env, p, url) => {
  const r = await searchEvents(env.DB, { ...paramsFrom(url), venue_id: p.id });
  const base = baseUrl(env, req);
  return json({ items: r.items.map((e) => toEventJson(e, base)), next_cursor: r.next_cursor });
});

route("GET", "/v1/organizers", async (req, env, _p, url) => {
  const q = url.searchParams.get("q")?.normalize("NFKC").toLowerCase();
  let orgs = await allOrganizers(env.DB);
  if (q) orgs = orgs.filter((o) => [o.name, ...parseJsonArray(o.aliases)].some((n) => n.normalize("NFKC").toLowerCase().includes(q)));
  const base = baseUrl(env, req);
  return json({
    items: orgs.map((o) => ({ id: o.id, name: o.name, aliases: parseJsonArray(o.aliases), org_type: o.org_type, url: o.url, events: `${base}/v1/organizers/${o.id}/events` })),
  });
});

route("GET", "/v1/organizers/{id}/events", async (req, env, p, url) => {
  const r = await searchEvents(env.DB, { ...paramsFrom(url), organizer_id: p.id });
  const base = baseUrl(env, req);
  return json({ items: r.items.map((e) => toEventJson(e, base)), next_cursor: r.next_cursor });
});

// ---------- 分類体系 ----------

route("GET", "/v1/taxonomy/areas", async (_req, _env, _p, url) => {
  const parent = url.searchParams.get("parent");
  const items = AREAS.filter((a) => !parent || a.parent_id === parent).map((a) => ({ id: a.id, name: a.name, name_en: a.name_en, level: a.level, parent_id: a.parent_id ?? null, code: a.code ?? null, aliases: a.aliases ?? [] }));
  return json({ version: AREA_VERSION, items });
});

route("GET", "/v1/taxonomy/genres", async (_req, _env, _p, url) => {
  const parent = url.searchParams.get("parent");
  const items = GENRES.filter((g) => !parent || g.parent_id === parent).map((g) => ({ id: g.id, name: g.name, name_en: g.name_en, parent_id: g.parent_id ?? null, schema_type: g.schema_type }));
  return json({ version: GENRE_VERSION, items });
});

// ---------- ウォッチ（保存検索） ----------

const WATCH_PER_SENDER_PER_DAY = 20;
const WATCH_PER_DAY = 500;
const WATCH_VALUE_MAX = 200;
const WATCH_QUERY_MAX = 4000;

route("POST", "/v1/watches", async (req, env) => {
  let body: any;
  try {
    body = await req.json();
  } catch {
    return error(400, "JSON の本文が必要です");
  }
  const query: SearchParams = {};
  for (const k of SEARCH_PARAM_NAMES) {
    if (k === "cursor" || k === "limit" || k === "from" || k === "to" || k === "updated_since") continue;
    const v = body?.query?.[k];
    if (v !== undefined && v !== null && v !== "") query[k] = String(v);
  }
  // 巨大な条件をそのまま保存させない（1 件で D1 の容量を埋める行を作らせない）
  for (const [k, v] of Object.entries(query)) {
    if ((v as string).length > WATCH_VALUE_MAX) return error(400, `query.${k} は ${WATCH_VALUE_MAX} 文字までです`);
  }
  const queryJson = JSON.stringify(query);
  if (queryJson.length > WATCH_QUERY_MAX) return error(400, `query 全体は ${WATCH_QUERY_MAX} 文字までです`);
  // 条件が正しいか、検索を 1 回走らせて確かめる
  await searchEvents(env.DB, { ...query, limit: "1" });
  // 作成数の上限（feedback と同じ送信元ハッシュの仕組み）
  const now = nowIso();
  const day = now.slice(0, 10);
  const sender = await senderHash(req, env, day);
  if (!(await takeDailyQuota(env, day, "watches", sender, WATCH_PER_SENDER_PER_DAY, WATCH_PER_DAY))) return error(429, "本日のウォッチ作成数の上限に達しました。明日もう一度お試しください");
  const id = ulid();
  const token = randomToken();
  const name = String(body?.name ?? "ExpoGraph ウォッチ").slice(0, 100);
  const mode = body?.ical_mode === "first_day" ? "first_day" : "all_days";
  await env.DB.prepare("INSERT INTO watches (id, token, name, query, ical_mode, created_at, sender_hash) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)").bind(id, token, name, queryJson, mode, now, sender).run();
  const base = baseUrl(env, req);
  return json(
    {
      id,
      name,
      query,
      ical_mode: mode,
      token,
      ical_url: `${base}/w/${token}.ics`,
      webcal_url: `${base.replace(/^https?:/, "webcal:")}/w/${token}.ics`,
      changes_url: `${base}/v1/watches/${id}/changes`,
      note: "token は秘密値です。changes_url には Authorization: Bearer <token> を付けて呼びます。",
    },
    201,
  );
});

// ---------- 要望・訂正依頼（AI エージェント経由で受け付ける） ----------

export const FEEDBACK_KINDS = ["add_venue", "add_source", "fix_event", "remove_event", "feature", "bug", "other"] as const;
const FEEDBACK_PER_SENDER_PER_DAY = 20;
const FEEDBACK_PER_DAY = 500;
/** 一覧ページの絞り込みビーコンを記録する上限（送信元ごと・1 日） */
export const USAGE_PER_SENDER_PER_DAY = 1000;

async function senderHash(req: Request, env: Env, day: string): Promise<string> {
  // 生の IP は保存しない。日ごとに変わる塩つきハッシュにして、連投の制限にだけ使う
  const ip = req.headers.get("CF-Connecting-IP") ?? "unknown";
  const data = new TextEncoder().encode(`${day}|${env.PUBLIC_BASE_URL}|${ip}`);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return [...digest.slice(0, 12)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function takeDailyQuota(env: Env, day: string, scope: "feedback" | "watches" | "usage", sender: string, senderCap: number, totalCap?: number): Promise<boolean> {
  // D1 の batch は同一トランザクション。全体の空きを確認してから送信元の枠を確保する
  const statements = [
    env.DB.prepare(
      "INSERT INTO daily_counters (day, scope, sender_hash, n) SELECT ?1, ?2, ?3, 1 WHERE ?5 IS NULL OR COALESCE((SELECT n FROM daily_counters WHERE day = ?1 AND scope = ?2 AND sender_hash = ''), 0) < ?5 ON CONFLICT(day, scope, sender_hash) DO UPDATE SET n = n + 1 WHERE n < ?4",
    ).bind(day, scope, sender, senderCap, totalCap ?? null),
  ];
  if (totalCap !== undefined) {
    // 直前の送信元カウンターが増えた場合だけ、全体の枠も確保する
    statements.push(
      env.DB.prepare(
        "INSERT INTO daily_counters (day, scope, sender_hash, n) SELECT ?1, ?2, '', 1 WHERE changes() = 1 ON CONFLICT(day, scope, sender_hash) DO UPDATE SET n = n + 1 WHERE n < ?3",
      ).bind(day, scope, totalCap),
    );
  }
  const results = await env.DB.batch(statements);
  return results.every((r) => r.meta.changes === 1);
}

route("POST", "/v1/feedback", async (req, env) => {
  let body: any;
  try {
    body = await req.json();
  } catch {
    return error(400, "JSON の本文が必要です");
  }
  const kind = String(body?.kind ?? "other");
  if (!(FEEDBACK_KINDS as readonly string[]).includes(kind)) return error(400, `kind は ${FEEDBACK_KINDS.join(" / ")} のどれかにしてください`);
  const message = String(body?.message ?? "").trim();
  if (message.length < 5) return error(400, "message に要望の内容を書いてください（5 文字以上）");
  if (message.length > 2000) return error(400, "message は 2000 文字までです");
  const eventId = body?.event_id ? String(body.event_id).slice(0, 40) : null;
  let refUrl: string | null = null;
  if (body?.url) {
    try {
      const u = new URL(String(body.url));
      if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("scheme");
      refUrl = u.toString().slice(0, 500);
    } catch {
      return error(400, "url は http(s) の URL にしてください");
    }
  }
  const now = nowIso();
  const day = now.slice(0, 10);
  const sender = await senderHash(req, env, day);
  if (!(await takeDailyQuota(env, day, "feedback", sender, FEEDBACK_PER_SENDER_PER_DAY, FEEDBACK_PER_DAY))) return error(429, "本日の受付数の上限に達しました。明日もう一度送ってください");
  const via = req.headers.get("X-ExpoGraph-Via") === "mcp" ? "mcp" : "rest";
  const client = (req.headers.get("User-Agent") ?? "").slice(0, 120) || null;
  const id = ulid();
  await env.DB.prepare(
    "INSERT INTO feedback (id, kind, message, event_id, url, via, client, sender_hash, status, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'new', ?9)",
  )
    .bind(id, kind, message, eventId, refUrl, via, client, sender, now)
    .run();
  return json({ id, kind, status: "new", received_at: now, note: "受け付けました。反映には数日かかることがあります。個別の返信はしません。" }, 201);
});

async function watchByToken(env: Env, token: string) {
  return env.DB.prepare("SELECT * FROM watches WHERE token = ?1").bind(token).first<{ id: string; token: string; name: string; query: string; ical_mode: string; created_at: string }>();
}

route("GET", "/v1/watches/{id}/changes", async (req, env, p, url) => {
  const token = (req.headers.get("Authorization") ?? "").match(/^Bearer\s+(.+)$/i)?.[1] ?? "";
  const w = token ? await watchByToken(env, token) : null;
  if (!w || w.id !== p.id) return error(401, "token が必要です（Authorization: Bearer <token>）");
  const since = url.searchParams.get("since") ?? w.created_at;
  if (Number.isNaN(Date.parse(since))) return error(400, "since は ISO 8601 の日時");
  const q: SearchParams = JSON.parse(w.query);
  const r = await searchEvents(env.DB, { ...q, updated_since: since, from: url.searchParams.get("from") ?? undefined, limit: url.searchParams.get("limit") ?? "100", cursor: url.searchParams.get("cursor") ?? undefined });
  const base = baseUrl(env, req);
  const items = [];
  for (const e of r.items) {
    const ch = await env.DB.prepare("SELECT change_type, fields, changed_at FROM event_changes WHERE event_id = ?1 AND changed_at > ?2 ORDER BY changed_at DESC").bind(e.id, new Date(since).toISOString()).all<any>();
    const types = ch.results.map((c) => c.change_type);
    const change = types.includes("cancelled") ? "cancelled" : types.includes("created") ? "created" : types.includes("postponed") ? "postponed" : "updated";
    items.push({ change, changed_fields: [...new Set(ch.results.flatMap((c) => parseJsonArray(c.fields)))], event: toEventJson(e, base) });
  }
  return json({ watch_id: w.id, since, checked_at: nowIso(), items, next_cursor: r.next_cursor });
});

// ウォッチの token 再発行（共有した相手に渡した token が漏れたとき用。旧 token は即時に無効になる）
route("POST", "/v1/watches/{id}/rotate-token", async (req, env, p) => {
  const token = (req.headers.get("Authorization") ?? "").match(/^Bearer\s+(.+)$/i)?.[1] ?? "";
  const w = token ? await watchByToken(env, token) : null;
  if (!w || w.id !== p.id) return error(401, "token が必要です（Authorization: Bearer <token>）");
  const next = randomToken();
  await env.DB.prepare("UPDATE watches SET token = ?1 WHERE id = ?2").bind(next, w.id).run();
  const base = baseUrl(env, req);
  return json({
    id: w.id,
    name: w.name,
    token: next,
    ical_url: `${base}/w/${next}.ics`,
    webcal_url: `${base.replace(/^https?:/, "webcal:")}/w/${next}.ics`,
    changes_url: `${base}/v1/watches/${w.id}/changes`,
    note: "旧 token は無効になりました。共有している相手には新しい token を渡し直してください。",
  });
});

route("GET", "/w/{token}.ics", async (req, env, p) => {
  const w = await watchByToken(env, p.token);
  if (!w) return error(404, "watch not found");
  const q: SearchParams = JSON.parse(w.query);
  // 会期中のものも残すため、30 日前に終わったものまでを含める
  const from = new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10);
  const r = await searchEvents(env.DB, { ...q, from, include_cancelled: "true", limit: "100" });
  const base = baseUrl(env, req);
  return ics(buildIcal(r.items, { calName: w.name, mode: w.ical_mode === "first_day" ? "first_day" : "all_days", base, host: new URL(base).host }), "watch.ics");
});

// ---------- 収集の状況（網羅率の確認用） ----------

async function sourcesReport(env: Env) {
  const rows = (await env.DB.prepare("SELECT * FROM sources ORDER BY priority, id").all<SourceRow>()).results;
  const counts = (await env.DB.prepare("SELECT source_id, COUNT(*) AS n FROM observations GROUP BY source_id").all<{ source_id: string; n: number }>()).results;
  const byId = new Map(counts.map((c) => [c.source_id, c.n]));
  const prefOfVenue = new Map((await env.DB.prepare("SELECT id, pref_code FROM venues").all<{ id: string; pref_code: string | null }>()).results.map((v) => [v.id, v.pref_code]));
  const count = (xs: SourceRow[]) => ({ total: xs.length, active: xs.filter((r) => r.status === "active").length, unsupported: xs.filter((r) => r.status === "unsupported").length, paused: xs.filter((r) => r.status === "paused").length });
  const summary = count(rows);
  const categories = SOURCE_CATEGORIES;
  const by_category = Object.fromEntries(categories.map((c) => [c, count(rows.filter((r) => sourceCategory(r) === c))]));
  // 会場の網羅状況を地方別に（会場の府県から）
  const regionOf = (pref: string | null | undefined) => (pref ? PREFS.find((p) => p.code === pref)?.region ?? "unknown" : "unknown");
  const venueRows = rows.filter((r) => r.venue_id);
  const by_region: Record<string, ReturnType<typeof count>> = {};
  for (const r of venueRows) {
    const reg = regionOf(prefOfVenue.get(r.venue_id!));
    by_region[reg] ??= count([]);
  }
  for (const reg of Object.keys(by_region)) by_region[reg] = count(venueRows.filter((r) => regionOf(prefOfVenue.get(r.venue_id!)) === reg));
  const events = await env.DB.prepare("SELECT COUNT(*) AS n FROM events WHERE end_date >= ?1 AND NOT ((pref_code IS NULL AND attendance_mode != 'online') OR hold_reason IS NOT NULL)").bind(jstDate()).first<number>("n");
  // 保留中: 会場未定、または会期 1 年超で未確認（公開の検索には出さない。?pending=only で見られる）
  const pendingEvents = await env.DB.prepare("SELECT COUNT(*) AS n FROM events WHERE end_date >= ?1 AND ((pref_code IS NULL AND attendance_mode != 'online') OR hold_reason IS NOT NULL)").bind(jstDate()).first<number>("n");
  // 会場マスタのうち、巡回中の一覧がある会場の数
  const activeVenueIds = new Set(rows.filter((r) => r.venue_id && r.status === "active").map((r) => r.venue_id));
  const venues = { total: prefOfVenue.size, crawled: [...prefOfVenue.keys()].filter((id) => activeVenueIds.has(id)).length };
  // 取りこぼしの兆候（巡回中のソースの最新の回）。種類ごとの件数
  const healthOf = (s: SourceRow): { flags?: string[] } | null => {
    if (!s.health) return null;
    try {
      return JSON.parse(s.health);
    } catch {
      return null;
    }
  };
  const health_flags: Record<string, number> = { page_capped: 0, horizon_short: 0, mostly_held: 0, count_dropped: 0 };
  for (const s of rows) if (s.status === "active") for (const f of healthOf(s)?.flags ?? []) health_flags[f] = (health_flags[f] ?? 0) + 1;
  return {
    summary: { ...summary, upcoming_events: events ?? 0, pending_events: pendingEvents ?? 0, health_flags },
    venues,
    by_category,
    venues_by_region: by_region,
    notes: "status: active=巡回中 / unsupported=読み取り未対応（網羅の分母に含める）/ paused=利用規約などで巡回しない、または確認待ち。category: venue=会場 / organizer=主催者・学会 / institution=大学・支援機関 / aggregator=複数の主催者の催しを集めた一覧 / platform=申込・チケットのプラットフォーム（connpass など）。health: 最新の巡回での取りこぼしの兆候（flags: page_capped=ページ送りの上限で止めたが続きがあった / horizon_short=月別ページの最後の月まで催しが届かない / mostly_held=これからの催しの半分以上が保留で非公開 / count_dropped=件数が前回の半分未満）。兆候は不具合とは限らない",
    items: rows.map((s) => ({
      id: s.id,
      name: s.name,
      category: sourceCategory(s),
      kind: s.kind,
      url: s.url,
      venue_id: s.venue_id,
      status: s.status,
      tos_status: s.tos_status,
      robots_status: s.robots_status,
      last_fetched_at: s.last_fetched_at,
      last_count: s.last_count,
      last_error: s.last_error === null ? null : /robots/i.test(s.last_error) ? "robots" : /\bhttp(?:\/[\d.]+)?[\s:_-]*[1-5]\d{2}\b|\bstatus(?:\s+code)?[\s:=_-]*[1-5]\d{2}\b/i.test(s.last_error) ? "http" : /timeout|timed out/i.test(s.last_error) ? "timeout" : /response too large/i.test(s.last_error) ? "too_large" : /^HTTP 0\b|network|connection|socket|fetch failed|aborted/i.test(s.last_error) ? "network" : "error",
      moved_to: s.moved_to ?? null,
      // 移転先を自動で採ったときに巡回で読んでいる URL（url は data/sources.json の設定のまま）
      crawl_url: s.url_override ?? s.url,
      // 失敗の種類: temporary / maintenance / network は一時的、gone / blocked / client_error / other は要確認になりうる
      failure: s.failure_kind ? { kind: s.failure_kind, since: s.failure_since ?? null, consecutive: s.consecutive_failures } : null,
      last_ok_at: s.last_ok_at ?? null,
      // 人の確認が要る理由（moved_other_site / moved_to_top / moved_few_events / gone / gone_candidate / blocked / long_outage / zero_events）
      review: s.review_reason ? { reason: s.review_reason, detail: s.review_detail ?? null, since: s.review_since ?? null } : null,
      events_observed: byId.get(s.id) ?? 0,
      health: healthOf(s),
    })),
  };
}

route("GET", "/v1/sources", async (_req, env) => json(await sourcesReport(env)));
// 一覧ページのフッターと静的プレビューは .json 付きの URL を使う
route("GET", "/v1/sources.json", async (_req, env) => json(await sourcesReport(env)));

// ---------- 文書 ----------

route("GET", "/openapi.json", async (req, env) => json(openApiSpec(baseUrl(env, req))));
/** llms.txt を読まれた回数を数える（応答は変えない） */
function llmsView(env: Env, req: Request): null {
  recordUsage(env, req, [{ kind: "page_view", channel: "txt", tool: "llms" }]);
  return null;
}
route("GET", "/llms.txt", async (req, env) => llmsView(env, req) ?? new Response(llmsTxt(baseUrl(env, req)), { headers: { "Content-Type": "text/plain; charset=utf-8", ...CORS_HEADERS } }));
route("GET", "/llms.en.txt", async (req, env) => llmsView(env, req) ?? new Response(llmsTxtEn(baseUrl(env, req)), { headers: { "Content-Type": "text/plain; charset=utf-8", ...CORS_HEADERS } }));
route("GET", "/llms.ko.txt", async (req, env) => llmsView(env, req) ?? new Response(llmsTxtKo(baseUrl(env, req)), { headers: { "Content-Type": "text/plain; charset=utf-8", ...CORS_HEADERS } }));
route("GET", "/llms.zh-Hant.txt", async (req, env) => llmsView(env, req) ?? new Response(llmsTxtZhHant(baseUrl(env, req)), { headers: { "Content-Type": "text/plain; charset=utf-8", ...CORS_HEADERS } }));
route("GET", "/llms.zh-Hans.txt", async (req, env) => llmsView(env, req) ?? new Response(llmsTxtZhHans(baseUrl(env, req)), { headers: { "Content-Type": "text/plain; charset=utf-8", ...CORS_HEADERS } }));
route("GET", "/robots.txt", async (req, env) => new Response(`User-agent: *\nAllow: /\nDisallow: /embed/\nSitemap: ${baseUrl(env, req)}/sitemap.xml\n`, { headers: { "Content-Type": "text/plain" } }));
// ---------- 人向けのページ ----------

const html = (body: string, maxAge = 600, extra: Record<string, string> = {}) =>
  new Response(body, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": `public, max-age=${maxAge}`, ...extra } });

/** 一覧・埋め込みの 1 ページの件数。全件を 1 枚に載せると数万件で Workers の CPU・メモリ・D1 の問い合わせ回数を超えるので、ページに分ける */
export const LIST_PAGE_SIZE = 300;
export const EMBED_MAX = 500;
/** サイトマップ 1 枚の URL 数（規格の上限は 5 万。1 回の問い合わせで返せる量に抑える） */
export const SITEMAP_CHUNK = 10_000;

/** 一覧・埋め込みの URL（?pref=27 / r-kansai, ?genre=tech-focus, ?q=, ?venue=）を検索条件にする */
export function listSearchParams(url: URL): SearchParams {
  const p: SearchParams = {};
  const get = (k: string) => (url.searchParams.get(k) ?? "").trim();
  const pref = get("pref");
  if (pref.startsWith("r-")) p.area = `jp-${pref.slice(2)}`;
  else if (pref) p.pref = pref;
  if (get("area")) p.area = get("area");
  const genre = get("genre");
  if (genre === "tech-focus") p.genre = TECH_GENRES.join(",");
  else if (genre) p.genre = genre;
  if (get("q")) p.q = get("q").slice(0, 100);
  if (get("venue")) p.venue_id = get("venue");
  if (get("from")) p.from = get("from");
  if (get("starts_from")) p.starts_from = get("starts_from");
  if (get("starts_to")) p.starts_to = get("starts_to");
  if (get("sort")) p.sort = get("sort");
  // 「オンライン開催を含む」のチェック（?online=1）。既定はオフで、現地開催とハイブリッドだけを出す（2026-12-18 利用者）
  p.attendance_mode = get("online") === "1" ? "all" : "in_person";
  return p;
}

/** 今の URL に cursor を付けた（外した）URL */
function withCursor(url: URL, cursor: string | null): string {
  const u = new URL(url.pathname + url.search, "http://x");
  if (cursor) u.searchParams.set("cursor", cursor);
  else u.searchParams.delete("cursor");
  return u.pathname + u.search;
}

/** defaultSort: ?sort が無いときの並び（公開サイトの一覧は終了が近い順。埋め込みは開始日順のまま） */
async function listPage(env: Env, url: URL, pageSize: number, defaultSort?: string): Promise<{ items: EventWithVenue[]; total: number | null; next: string | null; first: string | null; message: string | null }> {
  const p = listSearchParams(url);
  if (!p.sort && defaultSort) p.sort = defaultSort;
  const cursor = url.searchParams.get("cursor") ?? undefined;
  try {
    const [r, total] = await Promise.all([searchEvents(env.DB, { ...p, limit: String(pageSize), cursor }, { maxLimit: pageSize }), countEvents(env.DB, p)]);
    return { items: r.items, total, next: r.next_cursor ? withCursor(url, r.next_cursor) : null, first: cursor ? withCursor(url, null) : null, message: null };
  } catch (e) {
    return { items: [], total: null, next: null, first: null, message: (e as Error).message };
  }
}

const LIST_DEFAULT_SORT = "ending";

route("GET", "/", async (req, env, _p, url) => {
  // 一覧の既定の並びは終了が近い順（2026-12-26 利用者の指定）。API（/v1/events）の既定は互換のため開始日順のまま
  const r = await listPage(env, url, LIST_PAGE_SIZE, LIST_DEFAULT_SORT);
  return html(renderListPage(r.items, baseUrl(env, req), { params: Object.fromEntries(url.searchParams), message: r.message, paging: { total: r.total, next: r.next, first: r.first }, defaultSort: LIST_DEFAULT_SORT }));
});

const eventPage: Handler = async (req, env, { id }, url) => {
  const e = await getEvent(env.DB, id);
  // 重複の統合で消えた ID は、統合先のページへ移す
  if (e && e.id !== id) return Response.redirect(`${url.origin}${eventPath(e.id)}`, 301);
  if (!e) return new Response('<!doctype html><meta charset="utf-8"><title>見つかりません</title><p>このイベントは見つかりません。<a href="/">一覧へ</a></p>', { status: 404, headers: { "Content-Type": "text/html; charset=utf-8" } });
  recordUsage(env, req, [{ kind: "event_view", channel: "web", eventId: e.id }]);
  const related = e.venue_id ? (await searchEvents(env.DB, { venue_id: e.venue_id, limit: "8" })).items : [];
  return html(renderEventPage(e, baseUrl(env, req), { related }));
};
route("GET", "/e/{id}/", eventPage);
route("GET", "/e/{id}", async (req, env, params, url) => Response.redirect(`${url.origin}${eventPath(params.id)}`, 301));

route("GET", "/embed/", async (req, env, _p, url) => {
  const n = Math.min(EMBED_MAX, Math.max(1, Number(url.searchParams.get("limit") ?? "100") || 100));
  const r = await listPage(env, url, n);
  // 続きは本体の一覧で見てもらう（埋め込みの中ではページを送らない）
  const more = new URL(baseUrl(env, req) + "/");
  for (const k of ["pref", "genre", "q", "venue", "online", "starts_from", "starts_to", "sort"]) if (url.searchParams.get(k)) more.searchParams.set(k, url.searchParams.get(k)!);
  // 埋め込みは開始日順が既定なので、本体の一覧（既定は終了が近い順）へも同じ並びで渡す
  if (!url.searchParams.get("sort")) more.searchParams.set("sort", "start");
  return html(renderEmbedPage(r.items, baseUrl(env, req), { total: r.total, more: r.next ? more.toString() : null, sort: url.searchParams.get("sort") ?? undefined }), 1800, { "Content-Security-Policy": "frame-ancestors *" });
});
route("GET", "/embed", async (_req, _env, _p, url) => Response.redirect(`${url.origin}/embed/${url.search}`, 301));
route("GET", "/embed/help/", async (req, env) => html(renderEmbedHelp(baseUrl(env, req), (await allVenues(env.DB)).map((v) => ({ id: v.id, name: v.name })))));

route("GET", "/privacy/", async (req, env) => html(renderPrivacyPage(baseUrl(env, req))));
route("GET", "/privacy", async (_req, _env, _p, url) => Response.redirect(`${url.origin}/privacy/`, 301));
route("GET", "/terms/", async (req, env) => html(renderTermsPage(baseUrl(env, req))));
route("GET", "/terms", async (_req, _env, _p, url) => Response.redirect(`${url.origin}/terms/`, 301));
route("GET", "/support/", async (req, env) => html(renderSupportPage(baseUrl(env, req))));
route("GET", "/support", async (_req, _env, _p, url) => Response.redirect(`${url.origin}/support/`, 301));
// ChatGPT（OpenAI Apps）の申請で求められるドメイン確認。ダッシュボードに出る値を Secret の OPENAI_APPS_CHALLENGE に入れる
route("GET", "/.well-known/openai-apps-challenge", async (_req, env) =>
  env.OPENAI_APPS_CHALLENGE ? new Response(env.OPENAI_APPS_CHALLENGE.trim(), { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } }) : error(404, "not configured"),
);

// 一覧ページの絞り込みはブラウザの中で行うので、条件だけを軽く送ってもらう（navigator.sendBeacon）
route("POST", "/v1/usage", async (req, env) => {
  let b: any = null;
  try {
    const t = await req.text();
    if (t.length > 2000) return new Response(null, { status: 204, headers: CORS_HEADERS });
    b = JSON.parse(t);
  } catch {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  const str = (v: unknown) => (typeof v === "string" ? v : null);
  const pref = str(b?.pref);
  const count = Number.isFinite(Number(b?.count)) ? Math.max(0, Math.min(1_000_000, Number(b.count))) : 0;
  if (b?.kind === "search" && (str(b.q) || str(b.genre) || pref)) {
    // 記録するビーコンだけを数える（壊れた本文や記録しない種類で D1 に書かない）。超過しても無言で 204
    const day = nowIso().slice(0, 10);
    const sender = await senderHash(req, env, day);
    if (!(await takeDailyQuota(env, day, "usage", sender, USAGE_PER_SENDER_PER_DAY))) return new Response(null, { status: 204, headers: CORS_HEADERS });
    recordUsage(env, req, [{ kind: "search", channel: "web", q: str(b.q), genre: str(b.genre), place: pref ? (pref.startsWith("r-") ? `region:${pref.slice(2)}` : `pref:${pref}`) : "", count }]);
  }
  return new Response(null, { status: 204, headers: CORS_HEADERS });
});

route("GET", "/connect/", async (req, env) => html(renderConnectPage(baseUrl(env, req))));
route("GET", "/connect", async (_req, _env, _p, url) => Response.redirect(`${url.origin}/connect/`, 301));
const xml = (body: string) => new Response(body, { headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
const STATIC_PATHS = ["/", "/connect/", "/privacy/", "/terms/", "/support/"];
/** サイトマップの索引。固定ページ 1 枚＋イベントを SITEMAP_CHUNK 件ずつに分けた枚数 */
route("GET", "/sitemap.xml", async (req, env) => {
  const base = baseUrl(env, req);
  const total = await countEvents(env.DB, {});
  const parts = [`${base}/sitemap-pages.xml`];
  for (let i = 1; i <= Math.max(1, Math.ceil(total / SITEMAP_CHUNK)); i++) parts.push(`${base}/sitemap-events-${i}.xml`);
  return xml(`<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${parts.map((u) => `<sitemap><loc>${u}</loc></sitemap>`).join("\n")}\n</sitemapindex>\n`);
});
route("GET", "/sitemap-pages.xml", async (req, env) => {
  const paths = [...STATIC_PATHS, "/events/"];
  for (const region of regions) {
    const months = await calendarMonths(env.DB,region.id);
    if (!months.length) continue;
    paths.push(regionPath(region.id));
    for (const m of months) paths.push(pagePath(region.id,m.ym));
  }
  return xml(urlset(paths.map(x=>baseUrl(env,req)+x)));
});
route("GET", "/sitemap-events-{n}.xml", async (req, env, { n }) => {
  const i = Number(n);
  if (!Number.isInteger(i) || i < 1 || i > 1000) return error(404, "not found");
  const rows = await eventIds(env.DB, {}, (i - 1) * SITEMAP_CHUNK, SITEMAP_CHUNK);
  if (!rows.length && i > 1) return error(404, "not found");
  return xml(urlset(rows.map((r) => baseUrl(env, req) + eventPath(r.id))));
});

function urlset(urls: string[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `<url><loc>${u.replace(/&/g, "&amp;")}</loc></url>`).join("\n")}\n</urlset>\n`;
}

/** 静的プレビュー用（件数が少ないので 1 枚にまとめる） */
export function sitemapXml(base: string, items: EventWithVenue[]): string {
  const urls = [`${base}/`, `${base}/connect/`, `${base}/privacy/`, `${base}/terms/`, `${base}/support/`, ...items.map((e) => base + eventPath(e.id))];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `<url><loc>${u.replace(/&/g, "&amp;")}</loc></url>`).join("\n")}\n</urlset>\n`;
}

export async function handleApi(req: Request, env: Env): Promise<Response | null> {
  const url = new URL(req.url);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  for (const r of routes) {
    const m = url.pathname.match(r.pattern);
    if (!m) continue;
    if (r.method !== req.method && !(r.method === "GET" && req.method === "HEAD")) continue;
    const params: Record<string, string> = {};
    try {
      r.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1])));
      return await r.handler(req, env, params, url);
    } catch (e) {
      if (e instanceof URIError) return error(400, "URL のエンコードが不正です");
      if (e instanceof BadRequest) return error(400, e.message);
      console.error(e);
      return error(500, "internal error");
    }
  }
  return null;
}

export { EVENT_SELECT };
