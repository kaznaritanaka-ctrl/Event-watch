-- ジャンルの分類体系（data/genres.json の version）のどの版で分類したか。
-- 体系を変えたら、版の違うイベントを巡回のついでに少しずつ分類し直す（src/ingest/reclassify.ts）。
ALTER TABLE events ADD COLUMN genre_version TEXT;
