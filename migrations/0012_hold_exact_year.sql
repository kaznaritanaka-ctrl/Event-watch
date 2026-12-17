-- 会期がちょうど 1 年（同じ月日で年だけ違う）のものも記載誤りとして保留する（2026-12-17 利用者。岸和田市の古民家再生セミナーが 2026-01-23〜2027-01-23 になっていた）
UPDATE events SET hold_reason = 'long_period'
WHERE hold_reason IS NULL AND julianday(end_date) - julianday(start_date) >= 365;
