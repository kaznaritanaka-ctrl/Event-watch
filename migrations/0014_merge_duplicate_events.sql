-- 同じイベントが別々の ID で複数件できていたのを 1 件にまとめる（Issue 80、2026-12-18）。
-- 原因: 重複判定の候補を会期の重なりだけで 200 件までしか見ておらず、会場無し・オンラインの催しが多い日に
-- 本物の重複が候補から漏れていた。判定側（store.ts の findDuplicate）は直したので、ここでは既にできた重複を片付ける。
--
-- まとめる条件（isSameEvent と同じか、それより厳しい規則だけ。別の催しを消す誤統合を避ける）:
--   1. 正規化した名前と開始日が同じで、会場が同じか片方が会場無し
--   2. 会場が同じで会期が重なり、正規化した名前の一方が他方を含む（4 文字以上）
--   3. 公式 URL と正規化した名前が同じで会期が重なる
-- 残すのは最初に作られたもの。消した ID は event_aliases に残し、/v1/events/{古い ID} でも引けるようにする。

CREATE INDEX IF NOT EXISTS idx_events_name ON events(normalized_name, start_date);
CREATE INDEX IF NOT EXISTS idx_events_organizer ON events(organizer_id, start_date);

CREATE TABLE IF NOT EXISTS event_aliases (
  old_id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL,
  merged_at TEXT NOT NULL
);

CREATE TABLE _dup_pairs (dup_id TEXT NOT NULL, keep_key TEXT NOT NULL);

INSERT INTO _dup_pairs (dup_id, keep_key)
SELECT b.id, a.created_at || '|' || a.id FROM events a JOIN events b
  ON a.normalized_name = b.normalized_name AND a.start_date = b.start_date
 WHERE (a.created_at || '|' || a.id) < (b.created_at || '|' || b.id)
   AND (a.venue_id IS NULL OR b.venue_id IS NULL OR a.venue_id = b.venue_id);

INSERT INTO _dup_pairs (dup_id, keep_key)
SELECT b.id, a.created_at || '|' || a.id FROM events a JOIN events b
  ON a.venue_id = b.venue_id
 WHERE a.venue_id IS NOT NULL
   AND (a.created_at || '|' || a.id) < (b.created_at || '|' || b.id)
   AND a.start_date <= b.end_date AND b.start_date <= a.end_date
   AND length(a.normalized_name) >= 4 AND length(b.normalized_name) >= 4
   AND (instr(a.normalized_name, b.normalized_name) > 0 OR instr(b.normalized_name, a.normalized_name) > 0);

INSERT INTO _dup_pairs (dup_id, keep_key)
SELECT b.id, a.created_at || '|' || a.id FROM events a JOIN events b
  ON a.url = b.url AND a.normalized_name = b.normalized_name
 WHERE a.url IS NOT NULL
   AND (a.created_at || '|' || a.id) < (b.created_at || '|' || b.id)
   AND a.start_date <= b.end_date AND b.start_date <= a.end_date;

-- 重複ごとに、いちばん早く作られた相手を残す先にする
CREATE TABLE _dup_map (dup_id TEXT PRIMARY KEY, keep_id TEXT NOT NULL);
INSERT INTO _dup_map (dup_id, keep_id)
SELECT dup_id, substr(MIN(keep_key), instr(MIN(keep_key), '|') + 1) FROM _dup_pairs GROUP BY dup_id;

-- 残す先自体が別の重複だった場合（A ← B ← C）は、さらに先へたどる（3 段まで）
UPDATE _dup_map SET keep_id = (SELECT m.keep_id FROM _dup_map m WHERE m.dup_id = _dup_map.keep_id) WHERE keep_id IN (SELECT dup_id FROM _dup_map);
UPDATE _dup_map SET keep_id = (SELECT m.keep_id FROM _dup_map m WHERE m.dup_id = _dup_map.keep_id) WHERE keep_id IN (SELECT dup_id FROM _dup_map);
UPDATE _dup_map SET keep_id = (SELECT m.keep_id FROM _dup_map m WHERE m.dup_id = _dup_map.keep_id) WHERE keep_id IN (SELECT dup_id FROM _dup_map);
DELETE FROM _dup_map WHERE keep_id IN (SELECT dup_id FROM _dup_map);
-- たどった結果、別々の会場の催し同士（同じ日の同名コンサートなど）が結び付いたものはまとめない
DELETE FROM _dup_map WHERE EXISTS (
  SELECT 1 FROM events d, events k WHERE d.id = _dup_map.dup_id AND k.id = _dup_map.keep_id
    AND d.venue_id IS NOT NULL AND k.venue_id IS NOT NULL AND d.venue_id != k.venue_id);

-- 残す側に、重複側で分かっていた値を足す（照合度は高い方。別のサイトでの確認による引き上げは次の巡回で付く）
UPDATE events SET
  confidence = MAX(confidence, (SELECT MAX(d.confidence) FROM _dup_map m JOIN events d ON d.id = m.dup_id WHERE m.keep_id = events.id)),
  pref_code = COALESCE(pref_code, (SELECT d.pref_code FROM _dup_map m JOIN events d ON d.id = m.dup_id WHERE m.keep_id = events.id AND d.pref_code IS NOT NULL LIMIT 1)),
  city_code = COALESCE(city_code, (SELECT d.city_code FROM _dup_map m JOIN events d ON d.id = m.dup_id WHERE m.keep_id = events.id AND d.city_code IS NOT NULL LIMIT 1)),
  organizer_id = COALESCE(organizer_id, (SELECT d.organizer_id FROM _dup_map m JOIN events d ON d.id = m.dup_id WHERE m.keep_id = events.id AND d.organizer_id IS NOT NULL LIMIT 1)),
  url = COALESCE(url, (SELECT d.url FROM _dup_map m JOIN events d ON d.id = m.dup_id WHERE m.keep_id = events.id AND d.url IS NOT NULL LIMIT 1))
WHERE id IN (SELECT keep_id FROM _dup_map);

-- 観測は残す側へ移す。同じソースの観測が既にあれば、そちらを残して重複側のものは消す
UPDATE OR IGNORE observations SET event_id = (SELECT keep_id FROM _dup_map WHERE dup_id = observations.event_id) WHERE event_id IN (SELECT dup_id FROM _dup_map);
DELETE FROM observations WHERE event_id IN (SELECT dup_id FROM _dup_map);
UPDATE feedback SET event_id = (SELECT keep_id FROM _dup_map WHERE dup_id = feedback.event_id) WHERE event_id IN (SELECT dup_id FROM _dup_map);
DELETE FROM event_changes WHERE event_id IN (SELECT dup_id FROM _dup_map);

INSERT OR REPLACE INTO event_aliases (old_id, event_id, merged_at)
SELECT dup_id, keep_id, strftime('%Y-%m-%dT%H:%M:%fZ', 'now') FROM _dup_map;
DELETE FROM events WHERE id IN (SELECT dup_id FROM _dup_map);

DROP TABLE _dup_map;
DROP TABLE _dup_pairs;
