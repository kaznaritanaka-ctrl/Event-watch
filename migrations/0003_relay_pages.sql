-- 中継（NAS など国内の端末）から受け取ったページの最新版。構造の確認とやり直しのために残す
CREATE TABLE IF NOT EXISTS relay_pages (
  source_id TEXT NOT NULL,
  url TEXT NOT NULL,
  status INTEGER NOT NULL,
  body TEXT,
  received_at TEXT NOT NULL,
  PRIMARY KEY (source_id, url)
);
