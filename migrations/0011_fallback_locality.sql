-- 会場名の無い催しに開催地（府県＋自治体名）を入れる（2026-12-17 利用者「自治体のサイトのデータは開催地不明ではなく都道府県と自治体名を載せる」）
-- 1. 住所が読めているものは住所
UPDATE events SET venue_name = (SELECT substr(json_extract(o.extracted, '$.address'), 1, 100) FROM observations o WHERE o.event_id = events.id AND json_extract(o.extracted, '$.address') IS NOT NULL LIMIT 1)
  WHERE venue_id IS NULL AND venue_name IS NULL AND EXISTS (SELECT 1 FROM observations o WHERE o.event_id = events.id AND json_extract(o.extracted, '$.address') IS NOT NULL);
-- 2. 自治体・府県のサイトはそのソースの地域
UPDATE events SET venue_name = '愛知県' WHERE venue_id IS NULL AND venue_name IS NULL AND id IN (SELECT event_id FROM observations WHERE source_id = 's-aichi-now');
UPDATE events SET venue_name = '滋賀県' WHERE venue_id IS NULL AND venue_name IS NULL AND id IN (SELECT event_id FROM observations WHERE source_id = 's-biwako-visitors');
UPDATE events SET venue_name = '群馬県高崎市' WHERE venue_id IS NULL AND venue_name IS NULL AND id IN (SELECT event_id FROM observations WHERE source_id = 's-citycal-takasaki');
UPDATE events SET venue_name = '群馬県太田市' WHERE venue_id IS NULL AND venue_name IS NULL AND id IN (SELECT event_id FROM observations WHERE source_id = 's-citycal-ota');
UPDATE events SET venue_name = '栃木県栃木市' WHERE venue_id IS NULL AND venue_name IS NULL AND id IN (SELECT event_id FROM observations WHERE source_id = 's-citycal-tochigi');
UPDATE events SET venue_name = '茨城県水戸市' WHERE venue_id IS NULL AND venue_name IS NULL AND id IN (SELECT event_id FROM observations WHERE source_id = 's-citycal-mito');
UPDATE events SET venue_name = '埼玉県上尾市' WHERE venue_id IS NULL AND venue_name IS NULL AND id IN (SELECT event_id FROM observations WHERE source_id = 's-citycal-ageo');
UPDATE events SET venue_name = '埼玉県戸田市' WHERE venue_id IS NULL AND venue_name IS NULL AND id IN (SELECT event_id FROM observations WHERE source_id = 's-citycal-toda');
UPDATE events SET venue_name = '埼玉県朝霞市' WHERE venue_id IS NULL AND venue_name IS NULL AND id IN (SELECT event_id FROM observations WHERE source_id = 's-citycal-asaka');
UPDATE events SET venue_name = '埼玉県新座市' WHERE venue_id IS NULL AND venue_name IS NULL AND id IN (SELECT event_id FROM observations WHERE source_id = 's-citycal-niiza');
UPDATE events SET venue_name = '埼玉県東松山市' WHERE venue_id IS NULL AND venue_name IS NULL AND id IN (SELECT event_id FROM observations WHERE source_id = 's-citycal-higashimatsuyama');
UPDATE events SET venue_name = '千葉県市川市' WHERE venue_id IS NULL AND venue_name IS NULL AND id IN (SELECT event_id FROM observations WHERE source_id = 's-citycal-ichikawa');
UPDATE events SET venue_name = '千葉県八千代市' WHERE venue_id IS NULL AND venue_name IS NULL AND id IN (SELECT event_id FROM observations WHERE source_id = 's-citycal-yachiyo');
UPDATE events SET venue_name = '東京都青梅市' WHERE venue_id IS NULL AND venue_name IS NULL AND id IN (SELECT event_id FROM observations WHERE source_id = 's-citycal-ome');
UPDATE events SET venue_name = '京都府宇治市' WHERE venue_id IS NULL AND venue_name IS NULL AND id IN (SELECT event_id FROM observations WHERE source_id = 's-citycal-uji');
UPDATE events SET venue_name = '京都府亀岡市' WHERE venue_id IS NULL AND venue_name IS NULL AND id IN (SELECT event_id FROM observations WHERE source_id = 's-citycal-kameoka');
UPDATE events SET venue_name = '京都府向日市' WHERE venue_id IS NULL AND venue_name IS NULL AND id IN (SELECT event_id FROM observations WHERE source_id = 's-citycal-muko');
UPDATE events SET venue_name = '京都府福知山市' WHERE venue_id IS NULL AND venue_name IS NULL AND id IN (SELECT event_id FROM observations WHERE source_id = 's-citycal-fukuchiyama');
UPDATE events SET venue_name = '大阪府高槻市' WHERE venue_id IS NULL AND venue_name IS NULL AND id IN (SELECT event_id FROM observations WHERE source_id = 's-citycal-takatsuki');
UPDATE events SET venue_name = '大阪府岸和田市' WHERE venue_id IS NULL AND venue_name IS NULL AND id IN (SELECT event_id FROM observations WHERE source_id = 's-citycal-kishiwada');
UPDATE events SET venue_name = '大阪府富田林市' WHERE venue_id IS NULL AND venue_name IS NULL AND id IN (SELECT event_id FROM observations WHERE source_id = 's-citycal-tondabayashi');
UPDATE events SET venue_name = '大阪府大東市' WHERE venue_id IS NULL AND venue_name IS NULL AND id IN (SELECT event_id FROM observations WHERE source_id = 's-citycal-daito');
UPDATE events SET venue_name = '兵庫県三木市' WHERE venue_id IS NULL AND venue_name IS NULL AND id IN (SELECT event_id FROM observations WHERE source_id = 's-citycal-miki');
UPDATE events SET venue_name = '兵庫県加西市' WHERE venue_id IS NULL AND venue_name IS NULL AND id IN (SELECT event_id FROM observations WHERE source_id = 's-citycal-kasai');
UPDATE events SET venue_name = '奈良県奈良市' WHERE venue_id IS NULL AND venue_name IS NULL AND id IN (SELECT event_id FROM observations WHERE source_id = 's-citycal-nara');
UPDATE events SET venue_name = '奈良県香芝市' WHERE venue_id IS NULL AND venue_name IS NULL AND id IN (SELECT event_id FROM observations WHERE source_id = 's-citycal-kashiba');
UPDATE events SET venue_name = '和歌山県岩出市' WHERE venue_id IS NULL AND venue_name IS NULL AND id IN (SELECT event_id FROM observations WHERE source_id = 's-citycal-iwade');
-- 3. 京都府観光連盟は地域の表示（市町村名）
UPDATE events SET venue_name = '京都府' || (SELECT json_extract(o.extracted, '$.hall') FROM observations o WHERE o.event_id = events.id AND o.source_id = 's-kyoto-kankou' LIMIT 1)
  WHERE venue_id IS NULL AND venue_name IS NULL AND id IN (SELECT event_id FROM observations WHERE source_id = 's-kyoto-kankou' AND (json_extract(extracted, '$.hall') LIKE '%市' OR json_extract(extracted, '$.hall') LIKE '%町' OR json_extract(extracted, '$.hall') LIKE '%村' OR json_extract(extracted, '$.hall') LIKE '%区'));
