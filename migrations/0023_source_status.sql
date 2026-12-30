-- 巡回の失敗の切り分けと、収集先の自動更新（取得できなかった理由を一時的なものと恒久的な変化に分けて残す）
-- failure_kind: temporary（5xx・429）/ maintenance（メンテナンス中の表示）/ network（接続の失敗・時間切れ）
--               gone（404・410）/ blocked（401・403・451）/ client_error（その他の 4xx）/ other（読み取りの失敗など）
ALTER TABLE sources ADD COLUMN failure_kind TEXT;
ALTER TABLE sources ADD COLUMN failure_since TEXT;      -- 同じ種類の失敗が始まった日時
ALTER TABLE sources ADD COLUMN last_ok_at TEXT;         -- 最後に取得できた日時
-- 自動で採った新しい収集先。data/sources.json の url を人が書き換えたら、種データの投入で消える
ALTER TABLE sources ADD COLUMN url_override TEXT;
-- 人の確認が要る理由: moved_other_site / moved_to_top / moved_few_events / gone / gone_candidate / blocked / long_outage / zero_events
ALTER TABLE sources ADD COLUMN review_reason TEXT;
ALTER TABLE sources ADD COLUMN review_detail TEXT;      -- 転送先・候補の URL など
ALTER TABLE sources ADD COLUMN review_since TEXT;
ALTER TABLE crawl_runs ADD COLUMN failure_kind TEXT;

-- 収集先の URL を変えた記録（自動で変えたものと、候補として人の確認に回したもの）
CREATE TABLE source_url_changes (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL,
  old_url TEXT NOT NULL,
  new_url TEXT NOT NULL,
  reason TEXT NOT NULL,                 -- redirect（301・308）/ discovered（404 のあと、同じサイトのトップから見つけた）
  applied INTEGER NOT NULL,             -- 1: 自動で採った / 0: 人の確認に回した
  evidence TEXT,                        -- 判断の材料（件数・前回と同じ催しの数など）
  changed_at TEXT NOT NULL
);
CREATE INDEX idx_url_changes_source ON source_url_changes(source_id, changed_at);
