-- 日ごとの受付数。sender_hash が空文字の行は全体の件数
CREATE TABLE daily_counters (
  day TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('feedback', 'watches', 'usage')),
  sender_hash TEXT NOT NULL,
  n INTEGER NOT NULL,
  PRIMARY KEY (day, scope, sender_hash)
);
