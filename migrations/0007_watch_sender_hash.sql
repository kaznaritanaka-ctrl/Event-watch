-- ウォッチ作成の連投制限に使う送信元ハッシュ（feedback と同じ仕組み）
-- 生の IP は保存しない。1 日ごとに変わる塩つきハッシュで、制限にだけ使う
ALTER TABLE watches ADD COLUMN sender_hash TEXT;
CREATE INDEX idx_watches_sender ON watches (sender_hash, created_at);
