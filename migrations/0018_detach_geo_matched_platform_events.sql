-- connpass・Doorkeeper の催しで、場所の名前がどの会場名・別名にも当たらないのに、座標が近いだけで会場に結び付けていたものを外す。
-- 西日本総合展示場から数百 m の専門学校で開く勉強会 2 件が、西日本総合展示場の催しになっていた（全国網羅率測定 2026-12-25）。
-- 取り込みでは、場所の名前があってどの会場にも当たらないときは座標で寄せないように直した（store.ts の resolveVenue）。
-- ここでは既にある分を直す。会場の欄には観測した場所の名前を入れる。府県はそのまま残す。
-- 外しすぎても、次の巡回で名前が会場に当たれば会場が付き直る（会場が空なら新しい値を入れる）。
UPDATE events
SET venue_name = (
      SELECT json_extract(o.extracted, '$.venueName') FROM observations o
      WHERE o.event_id = events.id AND o.extractor IN ('connpass', 'doorkeeper')
      ORDER BY o.fetched_at DESC LIMIT 1
    ),
    venue_id = NULL
WHERE venue_id IS NOT NULL
  -- 会場のカレンダーなど、プラットフォーム以外で観測したものは触らない
  AND NOT EXISTS (SELECT 1 FROM observations o WHERE o.event_id = events.id AND o.extractor NOT IN ('connpass', 'doorkeeper'))
  AND EXISTS (
    SELECT 1 FROM observations o
    WHERE o.event_id = events.id AND o.extractor IN ('connpass', 'doorkeeper')
      AND COALESCE(json_extract(o.extracted, '$.venueName'), '') <> ''
      AND o.fetched_at = (SELECT MAX(o2.fetched_at) FROM observations o2 WHERE o2.event_id = events.id)
      -- 場所の名前が会場名にも別名（3 文字以上）にも当たらない
      AND NOT EXISTS (
        SELECT 1 FROM venues v WHERE v.id = events.venue_id
          AND (instr(lower(json_extract(o.extracted, '$.venueName')), lower(v.name)) > 0
            OR EXISTS (SELECT 1 FROM json_each(v.aliases) a WHERE length(a.value) >= 3 AND instr(lower(json_extract(o.extracted, '$.venueName')), lower(a.value)) > 0))
      )
  );
