-- 取りこぼしの兆候（src/ingest/crawl.ts の SourceHealth）。ソースには最新の 1 回分、crawl_runs には回ごとに JSON で残す
ALTER TABLE sources ADD COLUMN health TEXT;
ALTER TABLE crawl_runs ADD COLUMN health TEXT;
