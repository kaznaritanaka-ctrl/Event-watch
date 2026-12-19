-- 0014 のあとも残っていた重複をまとめる（Issue 84、2026-12-19）。
-- 例: 精密工学会の講習会が、同じ公式 URL・同じ名前・同じ会期のまま 2 つの ID で残っていた。
-- 片方は以前の判定漏れでできたもので、その後の巡回は先に見つかった 1 件だけを更新するため、もう片方が取り残されていた。
-- 保存された正規化名が当時の名前のままで食い違っていたため、0014 の「正規化名が同じ」の条件にも掛からなかった。
-- 判定側（store.ts）は、候補に並んだ取り残しを巡回のたびにまとめるよう直した。ここでは既にあるものを片付ける。
--
-- まとめる条件（store.ts の isStrictDuplicate と同じ。会場や府県が食い違うものはまとめない）:
--   1. 正規化した名前と開始日が同じ（0014 のあとにできたもの）
--   2. 名前（表示名）と会期（開始日・終了日）が完全に同じ
-- 残すのは最初に作られたもの。消した ID は event_aliases に残す。

-- 名前の突き合わせ用の一時的な索引（最後に消す）
CREATE INDEX _idx_dup_name ON events(name, start_date, end_date);

CREATE TABLE _dup_pairs (dup_id TEXT NOT NULL, keep_key TEXT NOT NULL);

INSERT INTO _dup_pairs (dup_id, keep_key)
SELECT b.id, a.created_at || '|' || a.id FROM events a JOIN events b
  ON a.normalized_name = b.normalized_name AND a.start_date = b.start_date
 WHERE (a.created_at || '|' || a.id) < (b.created_at || '|' || b.id)
   AND (a.venue_id IS NULL OR b.venue_id IS NULL OR a.venue_id = b.venue_id)
   AND (a.pref_code IS NULL OR b.pref_code IS NULL OR a.pref_code = b.pref_code);

INSERT INTO _dup_pairs (dup_id, keep_key)
SELECT b.id, a.created_at || '|' || a.id FROM events a JOIN events b
  ON a.name = b.name AND a.start_date = b.start_date AND a.end_date = b.end_date
 WHERE (a.created_at || '|' || a.id) < (b.created_at || '|' || b.id)
   AND (a.venue_id IS NULL OR b.venue_id IS NULL OR a.venue_id = b.venue_id)
   AND (a.pref_code IS NULL OR b.pref_code IS NULL OR a.pref_code = b.pref_code);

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
  organizer_name = COALESCE(organizer_name, (SELECT d.organizer_name FROM _dup_map m JOIN events d ON d.id = m.dup_id WHERE m.keep_id = events.id AND d.organizer_name IS NOT NULL LIMIT 1)),
  url = COALESCE(url, (SELECT d.url FROM _dup_map m JOIN events d ON d.id = m.dup_id WHERE m.keep_id = events.id AND d.url IS NOT NULL LIMIT 1))
WHERE id IN (SELECT keep_id FROM _dup_map);

-- 観測は残す側へ移す。同じソースの観測が既にあれば、そちらを残して重複側のものは消す
UPDATE OR IGNORE observations SET event_id = (SELECT keep_id FROM _dup_map WHERE dup_id = observations.event_id) WHERE event_id IN (SELECT dup_id FROM _dup_map);
DELETE FROM observations WHERE event_id IN (SELECT dup_id FROM _dup_map);
UPDATE feedback SET event_id = (SELECT keep_id FROM _dup_map WHERE dup_id = feedback.event_id) WHERE event_id IN (SELECT dup_id FROM _dup_map);
DELETE FROM event_changes WHERE event_id IN (SELECT dup_id FROM _dup_map);

UPDATE event_aliases SET event_id = (SELECT keep_id FROM _dup_map WHERE dup_id = event_aliases.event_id) WHERE event_id IN (SELECT dup_id FROM _dup_map);
INSERT OR REPLACE INTO event_aliases (old_id, event_id, merged_at)
SELECT dup_id, keep_id, strftime('%Y-%m-%dT%H:%M:%fZ', 'now') FROM _dup_map;
DELETE FROM events WHERE id IN (SELECT dup_id FROM _dup_map);

DROP TABLE _dup_map;
DROP TABLE _dup_pairs;
DROP INDEX _idx_dup_name;
