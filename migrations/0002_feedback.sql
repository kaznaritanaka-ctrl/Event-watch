-- 利用者（とその AI エージェント）からの要望・訂正依頼
-- 個人を特定する情報は保存しない。送信元は 1 日ごとに変わる塩つきハッシュ（連投の制限にだけ使う）。
CREATE TABLE feedback (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,              -- add_venue | add_source | fix_event | remove_event | feature | bug | other
  message TEXT NOT NULL,
  event_id TEXT,                   -- 訂正・削除の対象（任意）
  url TEXT,                        -- 参考 URL（任意。会場の公式ページなど）
  via TEXT NOT NULL,               -- mcp | rest
  client TEXT,                     -- User-Agent の先頭（どのエージェントから来たかの目安）
  sender_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new', -- new | accepted | done | rejected
  created_at TEXT NOT NULL
);
CREATE INDEX idx_feedback_created ON feedback (created_at);
CREATE INDEX idx_feedback_sender ON feedback (sender_hash, created_at);
