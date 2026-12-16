-- 会期が 1 年を超えるイベントは、元のサイトの記載誤り（終了年の書き間違いなど）のことが多いので公開せずに保留する。
-- 別のサイト（独立した情報源）で確認できたら保留を解く（2026-12-17 利用者。第32回平野文化祭の会期が 2026-02-06〜2027-02-07 になっていた）
ALTER TABLE events ADD COLUMN hold_reason TEXT;
UPDATE events SET hold_reason = 'long_period' WHERE julianday(end_date) - julianday(start_date) > 365;
