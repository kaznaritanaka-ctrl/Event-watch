-- イベントの版履歴（Issue #134 P0）。「1 月末時点で 10 月に何が予定されていたか」を後から再現するため、
-- 初回と内容が変わったときだけ、その時点の内容を追記する。events は最新の状態の検索用のまま。
-- 重複のまとめや削除の後も履歴を残すため、events への外部キーは張らない。
CREATE TABLE event_versions (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL,
  version INTEGER NOT NULL,             -- イベントごとの通し番号（同じ時刻の更新もこれで順序が決まる）
  change_type TEXT NOT NULL,            -- migrated | created | updated | cancelled | postponed | merged
  recorded_at TEXT NOT NULL,            -- この版がシステムに反映された日時
  first_seen_at TEXT NOT NULL,          -- イベントを最初に見つけた日時（events.created_at）
  announced_at TEXT,                    -- 主催者の発表日時（分かるときだけ。今は入れていない）
  name TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  start_time TEXT,
  end_time TEXT,
  venue_id TEXT,
  venue_name TEXT,                      -- 当時の会場名（会場マスタの名前、無ければ表記）
  venue_address TEXT,                   -- 当時の会場の所在地
  hall TEXT,
  pref_code TEXT,
  attendance_mode TEXT,
  status TEXT NOT NULL,
  hold_reason TEXT,                     -- 保留（非公開）の理由。NULL なら公開
  url TEXT,
  source_url TEXT,
  merged_from TEXT,                     -- merged のとき、まとめて消した ID（JSON 配列）
  UNIQUE (event_id, version)
);
CREATE INDEX idx_versions_event ON event_versions(event_id, recorded_at);
CREATE INDEX idx_versions_recorded ON event_versions(recorded_at);

-- 取得元ごとの観測の変化（正規化した値と出典 URL）。同じ内容の再取得では増えない。
CREATE TABLE observation_versions (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  source_url TEXT NOT NULL,
  snapshot TEXT NOT NULL,               -- JSON（名称・会期・時刻・会場・状態・URL）
  recorded_at TEXT NOT NULL
);
CREATE INDEX idx_obs_versions ON observation_versions(source_id, event_id, recorded_at);
ALTER TABLE observations ADD COLUMN snapshot TEXT;

-- 既存のイベントは、移行した時点の初期版として 1 件ずつ入れる。
-- 当時の内容は分からないので、recorded_at は移行の日時にし、created_at（登録日時）より前に遡らせない。
INSERT INTO event_versions (id, event_id, version, change_type, recorded_at, first_seen_at, name, start_date, end_date, start_time, end_time,
  venue_id, venue_name, venue_address, hall, pref_code, attendance_mode, status, hold_reason, url, source_url)
SELECT 'mig-' || e.id, e.id, 1, 'migrated', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), e.created_at, e.name, e.start_date, e.end_date, e.start_time, e.end_time,
  e.venue_id, COALESCE(v.name, e.venue_name), v.address, e.hall, e.pref_code, e.attendance_mode, e.status, e.hold_reason, e.url, e.source_url
FROM events e LEFT JOIN venues v ON v.id = e.venue_id;
