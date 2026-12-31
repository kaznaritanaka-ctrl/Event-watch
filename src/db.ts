// D1 の行の型と、よく使う読み書き。
export interface VenueRow {
  id: string;
  name: string;
  aliases: string;
  address: string | null;
  postal_code: string | null;
  lat: number | null;
  lng: number | null;
  geo_precision: string | null;
  pref_code: string;
  city_code: string | null;
  area_id: string | null;
  venue_type: string | null;
  default_genres: string;
  url: string | null;
  calendar_urls: string;
  wikidata_id: string | null;
  /** 公式のアクセス案内（#163） */
  access_url?: string | null;
}

export interface OrganizerRow {
  id: string;
  name: string;
  aliases: string;
  org_type: string | null;
  default_genres: string;
  url: string | null;
}

export interface SourceRow {
  id: string;
  name: string;
  kind: string;
  url: string;
  venue_id: string | null;
  organizer_id: string | null;
  parser: string | null;
  config: string;
  status: string;
  tos_status: string;
  frequency_hours: number;
  priority: number;
  robots_status: string | null;
  last_fetched_at: string | null;
  next_fetch_at: string | null;
  etag: string | null;
  last_modified: string | null;
  content_hash: string | null;
  last_count: number | null;
  prev_count: number | null;
  last_error: string | null;
  consecutive_failures: number;
  unchanged_streak?: number;
  moved_to?: string | null;
  /** 最新の巡回での取りこぼしの兆候（JSON。src/ingest/crawl.ts の SourceHealth） */
  health?: string | null;
  /** 失敗の種類（src/ingest/source-status.ts の FailureKind）と、同じ種類の失敗が始まった日時 */
  failure_kind?: string | null;
  failure_since?: string | null;
  last_ok_at?: string | null;
  /** 移転先を自動で採った URL（巡回はこちらを読む） */
  url_override?: string | null;
  /** 人の確認が要る理由と、その材料（URL など）・始まった日時 */
  review_reason?: string | null;
  review_detail?: string | null;
  review_since?: string | null;
  notes: string | null;
}

export interface EventRow {
  id: string;
  name: string;
  normalized_name: string;
  summary: string | null;
  genres: string;
  primary_genre: string | null;
  tags: string;
  audience: string | null;
  admission: string | null;
  attendance_mode: string;
  status: string;
  start_date: string;
  end_date: string;
  start_time: string | null;
  end_time: string | null;
  timezone: string;
  venue_id: string | null;
  venue_name: string | null;
  hall: string | null;
  organizer_id: string | null;
  organizer_name: string | null;
  pref_code: string | null;
  city_code: string | null;
  url: string | null;
  source_url: string;
  fetched_at: string;
  confidence: number;
  sequence: number;
  created_at: string;
  updated_at: string;
  /** 公開せずに保留している理由（long_period: 会期が 1 年を超え、別のサイトで確認できていない） */
  hold_reason?: string | null;
  /** 申込・購入（#68） */
  ticket_url?: string | null;
  registration_url?: string | null;
  offers?: string | null;
}

export interface AreaRow {
  id: string;
  name: string;
  name_en: string | null;
  level: string;
  parent_id: string | null;
  code: string | null;
}

export function parseJsonArray(s: string | null | undefined): string[] {
  if (!s) return [];
  try {
    const v = JSON.parse(s);
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
}

export async function allVenues(db: D1Database): Promise<VenueRow[]> {
  return (await db.prepare("SELECT * FROM venues ORDER BY id").all<VenueRow>()).results;
}

export async function allOrganizers(db: D1Database): Promise<OrganizerRow[]> {
  return (await db.prepare("SELECT * FROM organizers ORDER BY id").all<OrganizerRow>()).results;
}

export async function allAreas(db: D1Database): Promise<AreaRow[]> {
  return (await db.prepare("SELECT * FROM areas ORDER BY id").all<AreaRow>()).results;
}

/** 収集元の種類: 会場の催事一覧 / 主催者・学会の一覧 / 大学・支援機関 / 複数の主催者の催しを集めた一覧 / 申込プラットフォーム */
export const SOURCE_CATEGORIES = ["venue", "organizer", "institution", "aggregator", "platform"] as const;
export type SourceCategory = (typeof SOURCE_CATEGORIES)[number];

/** 申込・チケットのプラットフォーム（主催者が自分で載せる場所。一次情報ではなく発見と照合に使う） */
export const PLATFORM_KINDS = new Set(["doorkeeper", "connpass"]);

export function sourceCategory(s: { kind?: string | null; venue_id?: string | null; organizer_id?: string | null; config?: string | Record<string, unknown> | null }): SourceCategory {
  if (s.venue_id) return "venue";
  if (s.kind && PLATFORM_KINDS.has(s.kind)) return "platform";
  let cfg: any = {};
  if (s.config && typeof s.config === "object") cfg = s.config;
  else {
    try {
      cfg = JSON.parse((s.config as string) || "{}");
    } catch {
      /* 無視 */
    }
  }
  if (typeof cfg.category === "string" && (SOURCE_CATEGORIES as readonly string[]).includes(cfg.category)) return cfg.category as SourceCategory;
  if (typeof cfg.defaultPref === "string") return "institution";
  if (s.organizer_id || typeof cfg.organizer === "string") return "organizer";
  return "aggregator";
}
