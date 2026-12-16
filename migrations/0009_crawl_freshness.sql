-- 巡回の無駄を減らす（Cloudflare「crawler waste」の指摘に沿って）
-- 1. ページごとの条件付き取得: 月別ページなど複数ページのソースも、変化のないページは 304 で済ませ、前回の抽出結果を使う
CREATE TABLE IF NOT EXISTS page_cache (
  url TEXT PRIMARY KEY,
  source_id TEXT NOT NULL,
  etag TEXT,
  last_modified TEXT,
  body_hash TEXT NOT NULL,      -- 空白を詰めた本文の SHA-256
  events TEXT NOT NULL,         -- そのページから抽出したイベント（JSON）
  next_url TEXT,                -- そのページの「次へ」
  parse_key TEXT NOT NULL,      -- 抽出規則の版とソース設定のハッシュ。変わったら使わない
  fetched_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_page_cache_source ON page_cache(source_id);

-- 2. 変化の頻度で間隔を変える: 続けて変化の無かった回数
ALTER TABLE sources ADD COLUMN unchanged_streak INTEGER NOT NULL DEFAULT 0;
-- 3. 恒久的な転送（301/308）の転送先。URL の差し替えは人が確認してから seed で行う
ALTER TABLE sources ADD COLUMN moved_to TEXT;
