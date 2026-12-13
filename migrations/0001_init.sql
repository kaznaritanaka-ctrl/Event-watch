-- ExpoGraph 初期スキーマ
-- 日時はすべて ISO 8601 文字列。日付は Asia/Tokyo のローカル日付（YYYY-MM-DD）。

-- エリア（国 > 地方 > 都道府県 > 市区町村）
CREATE TABLE areas (
  id TEXT PRIMARY KEY,            -- 例: jp, jp-kansai, jp-27, jp-27127
  name TEXT NOT NULL,
  name_en TEXT,
  level TEXT NOT NULL,            -- country | region | prefecture | city
  parent_id TEXT REFERENCES areas(id),
  code TEXT                       -- JIS X 0401（2 桁）/ JIS X 0402（5 桁）
);

-- ジャンル（2 階層）
CREATE TABLE genres (
  id TEXT PRIMARY KEY,            -- 例: business, business.manufacturing
  name TEXT NOT NULL,
  name_en TEXT,
  parent_id TEXT REFERENCES genres(id),
  schema_type TEXT                -- schema.org の Event 下位型
);

CREATE TABLE venues (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  aliases TEXT NOT NULL DEFAULT '[]',   -- JSON 配列
  address TEXT,
  postal_code TEXT,
  lat REAL,
  lng REAL,
  geo_precision TEXT,                   -- exact | approx
  pref_code TEXT NOT NULL,
  city_code TEXT,
  area_id TEXT REFERENCES areas(id),
  venue_type TEXT,                      -- exhibition_hall | convention_center | arena | hall | university
  default_genres TEXT NOT NULL DEFAULT '[]',
  url TEXT,
  calendar_urls TEXT NOT NULL DEFAULT '[]',
  wikidata_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE organizers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  aliases TEXT NOT NULL DEFAULT '[]',
  org_type TEXT,                        -- company | society | government | association | individual
  default_genres TEXT NOT NULL DEFAULT '[]',
  url TEXT,
  schedule_urls TEXT NOT NULL DEFAULT '[]',
  corporate_number TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 巡回対象
CREATE TABLE sources (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,                   -- html | ics | rss | doorkeeper | connpass
  url TEXT NOT NULL,
  venue_id TEXT REFERENCES venues(id),
  organizer_id TEXT REFERENCES organizers(id),
  parser TEXT,                          -- 会場パーサーの設定名（html のとき）
  config TEXT NOT NULL DEFAULT '{}',    -- 種類ごとの追加設定（JSON）
  status TEXT NOT NULL DEFAULT 'active',-- active | unsupported | paused | blocked
  tos_status TEXT NOT NULL DEFAULT 'unchecked', -- ok | unchecked | ng
  frequency_hours INTEGER NOT NULL DEFAULT 24,
  priority INTEGER NOT NULL DEFAULT 1,
  robots_status TEXT,                   -- allowed | disallowed | unknown
  last_fetched_at TEXT,
  next_fetch_at TEXT,
  etag TEXT,
  last_modified TEXT,
  content_hash TEXT,
  last_count INTEGER,
  prev_count INTEGER,
  last_error TEXT,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  notes TEXT
);
CREATE INDEX idx_sources_due ON sources(status, next_fetch_at);

CREATE TABLE events (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  normalized_name TEXT NOT NULL,
  summary TEXT,                         -- 自前の短い要約（元の紹介文は保存しない）
  genres TEXT NOT NULL DEFAULT '[]',    -- JSON 配列（ジャンル ID）
  primary_genre TEXT,
  tags TEXT NOT NULL DEFAULT '[]',
  audience TEXT,                        -- general | business | academic | kids
  admission TEXT,                       -- free | paid | registration | invitation | unknown
  attendance_mode TEXT NOT NULL DEFAULT 'offline', -- offline | online | mixed
  status TEXT NOT NULL DEFAULT 'scheduled',        -- scheduled | cancelled | postponed
  start_date TEXT NOT NULL,             -- YYYY-MM-DD
  end_date TEXT NOT NULL,
  start_time TEXT,                      -- HH:MM（不明なら NULL = 終日）
  end_time TEXT,
  timezone TEXT NOT NULL DEFAULT 'Asia/Tokyo',
  venue_id TEXT REFERENCES venues(id),
  venue_name TEXT,                      -- 会場 DB に解決できなかった場合の表記
  hall TEXT,                            -- 会場内のホール名
  organizer_id TEXT REFERENCES organizers(id),
  organizer_name TEXT,
  pref_code TEXT,
  city_code TEXT,
  url TEXT,                             -- 公式 URL
  source_url TEXT NOT NULL,             -- 主な出典
  fetched_at TEXT NOT NULL,
  confidence REAL NOT NULL DEFAULT 0.5,
  sequence INTEGER NOT NULL DEFAULT 0,  -- iCal の SEQUENCE
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_events_dates ON events(start_date, end_date);
CREATE INDEX idx_events_venue ON events(venue_id, start_date);
CREATE INDEX idx_events_pref ON events(pref_code, start_date);
CREATE INDEX idx_events_updated ON events(updated_at);
CREATE INDEX idx_events_url ON events(url);

-- 観測（どのソースからいつ何を読んだか）
CREATE TABLE observations (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES sources(id),
  event_id TEXT NOT NULL REFERENCES events(id),
  source_url TEXT NOT NULL,
  external_id TEXT,
  extractor TEXT NOT NULL,              -- jsonld | ics | rss | doorkeeper | connpass | venue:<name>
  extracted TEXT NOT NULL,              -- 抽出結果 JSON
  fetched_at TEXT NOT NULL,
  UNIQUE(source_id, event_id)
);
CREATE INDEX idx_obs_event ON observations(event_id);

-- 変更履歴（updated_since とウォッチの差分に使う）
CREATE TABLE event_changes (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id),
  change_type TEXT NOT NULL,            -- created | updated | cancelled | postponed
  fields TEXT NOT NULL DEFAULT '[]',
  changed_at TEXT NOT NULL
);
CREATE INDEX idx_changes_at ON event_changes(changed_at);

-- 保存検索（ウォッチ）
CREATE TABLE watches (
  id TEXT PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,           -- iCal 購読 URL と管理に使う秘密値
  name TEXT NOT NULL,
  query TEXT NOT NULL,                  -- 検索条件 JSON
  ical_mode TEXT NOT NULL DEFAULT 'all_days', -- all_days | first_day
  created_at TEXT NOT NULL
);

-- robots.txt のキャッシュ
CREATE TABLE robots_cache (
  origin TEXT PRIMARY KEY,
  body TEXT,
  status INTEGER NOT NULL,
  fetched_at TEXT NOT NULL
);

-- 巡回の実行記録（毎朝の監視用）
CREATE TABLE crawl_runs (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL,
  started_at TEXT NOT NULL,
  outcome TEXT NOT NULL,                -- ok | not_modified | robots_disallowed | error
  http_status INTEGER,
  extracted INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL DEFAULT 0,
  updated INTEGER NOT NULL DEFAULT 0,
  message TEXT
);
CREATE INDEX idx_runs_source ON crawl_runs(source_id, started_at);
