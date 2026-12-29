-- 申込・購入の情報（#68）。公式ページが schema.org の offers などで構造化して示すときだけ入れる。
-- ticket_url: 購入先、registration_url: 事前申込・来場登録先、
-- offers: {"price_min","price_max","currency","availability","sales_start","sales_end"} の JSON（分かった項目だけ）
ALTER TABLE events ADD COLUMN ticket_url TEXT;
ALTER TABLE events ADD COLUMN registration_url TEXT;
ALTER TABLE events ADD COLUMN offers TEXT;
