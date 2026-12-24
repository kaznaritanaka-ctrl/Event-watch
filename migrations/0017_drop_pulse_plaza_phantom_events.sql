-- 京都パルスプラザの 1 年先の架空の催事を消す（2026-12-25）。
-- 公式サイトは催事の無い先の月（?y=2027&m=3〜5）を開くと今月（2026 年 12 月）の一覧を返す。
-- 年の無い「12月4日」などが URL の年で読まれ、2027 年 12 月の催事として保存されていた
-- （ラジルマバーゲン、第2回 Cycle Meister Award、響都超特急2026 など）。
-- 巡回側（crawl.ts の keepEventsInMonth）は、月別ページからその月にかからない催事を除くよう直した。ここでは既にあるものを片付ける。
-- 京都パルスプラザの観測が 2027 年 12 月の催事に付いていれば消し、ほかの情報源が無いイベントは本体も消す。

CREATE TABLE _phantom (event_id TEXT PRIMARY KEY);
INSERT INTO _phantom (event_id)
SELECT o.event_id FROM observations o JOIN events e ON e.id = o.event_id
 WHERE o.source_id = 's-pulse-plaza' AND e.start_date >= '2027-12-01' AND e.start_date <= '2027-12-31';

DELETE FROM observations WHERE source_id = 's-pulse-plaza' AND event_id IN (SELECT event_id FROM _phantom);
-- ほかの情報源の観測が残るイベントは消さない
DELETE FROM _phantom WHERE event_id IN (SELECT event_id FROM observations);

UPDATE feedback SET event_id = NULL WHERE event_id IN (SELECT event_id FROM _phantom);
DELETE FROM event_changes WHERE event_id IN (SELECT event_id FROM _phantom);
DELETE FROM event_aliases WHERE event_id IN (SELECT event_id FROM _phantom);
DELETE FROM events WHERE id IN (SELECT event_id FROM _phantom);

DROP TABLE _phantom;
