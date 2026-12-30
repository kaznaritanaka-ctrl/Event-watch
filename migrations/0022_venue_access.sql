-- 会場のアクセス情報（#163）。公式のアクセス案内から、駅ごと・経路ごとに残す。
-- 値が分からないものは NULL（「なし」や徒歩 0 分と区別する）。直線距離から徒歩分数を推定しない
ALTER TABLE venues ADD COLUMN access_url TEXT;

CREATE TABLE venue_access_routes (
  id TEXT PRIMARY KEY,
  venue_id TEXT NOT NULL REFERENCES venues(id),
  station TEXT NOT NULL,              -- 公式の表記（例: 中之島（大阪国際会議場））
  station_norm TEXT NOT NULL,         -- 検索用（「駅」・かっこ書きを除いた名前）
  lines TEXT NOT NULL DEFAULT '[]',   -- 路線の JSON 配列（公式の表記）
  pref_code TEXT,                     -- 駅のある府県（同名駅の区別）
  exit TEXT,                          -- 出口
  destination TEXT,                   -- 行き先の建物・ホール（公式に書き分けがあるとき）
  walk_minutes INTEGER,               -- 徒歩分数。NULL は未確認。「すぐ」も NULL
  walk_text TEXT,                     -- 公式の表記（例: 徒歩約7分、すぐ）
  direct_connection INTEGER,          -- 駅直結 1 / 直結でない 0 / 未確認 NULL
  covered INTEGER,                    -- 屋根の下・雨にぬれずに行ける 1 / 0 / NULL
  step_free INTEGER,                  -- 段差なし（エレベーター・スロープ）で行ける 1 / 0 / NULL
  note TEXT,
  source_url TEXT NOT NULL,
  checked_at TEXT NOT NULL
);
CREATE INDEX idx_access_station ON venue_access_routes(station_norm);
CREATE INDEX idx_access_venue ON venue_access_routes(venue_id);

-- 会場の設備（バリアフリー・駐車場）。公式の案内にある範囲だけ。分からない項目は NULL
CREATE TABLE venue_facilities (
  venue_id TEXT PRIMARY KEY REFERENCES venues(id),
  elevator INTEGER,
  wheelchair_rental INTEGER,
  accessible_toilet INTEGER,
  accessible_parking_spaces INTEGER,
  parking_available INTEGER,
  parking_capacity INTEGER,
  notes TEXT,                         -- 料金・条件など（公式の内容を短くまとめたもの）
  source_urls TEXT NOT NULL DEFAULT '[]',
  checked_at TEXT NOT NULL
);
