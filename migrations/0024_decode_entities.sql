-- 名前などに HTML の文字参照（&amp; や &#8217; など）が残ったまま保存された行を直す（#92 の確認で見つけた）。
-- 取り込み側は cleanText で文字参照を戻すようにしたので、新しく読む分には残らない。
-- 重複判定用の正規化名（normalized_name）は、次の巡回で名前を読み直したときに合わせる（store.ts）。
-- &amp; を先に戻すので、二重に符号化された「&amp;#8217;」も 1 回で戻る。よく出る参照だけを対象にする。
-- 実際に変わる行だけを一度ずつ通知し、版履歴にも残す。
CREATE TABLE _decode_0024 AS
SELECT id, name, summary, hall, organizer_name, venue_name, strftime('%Y-%m-%dT%H:%M:%fZ','now') AS changed_at
FROM events WHERE name LIKE '%&%;%' OR summary LIKE '%&%;%' OR hall LIKE '%&%;%' OR organizer_name LIKE '%&%;%' OR venue_name LIKE '%&%;%';
UPDATE _decode_0024 SET name = REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(name, '&amp;', '&'), '&#038;', '&'), '&#38;', '&'), '&quot;', '"'), '&#034;', '"'), '&#34;', '"'), '&#039;', ''''), '&#39;', ''''), '&apos;', ''''), '&lt;', '<'), '&gt;', '>'), '&nbsp;', ' '), '&#8211;', '–'), '&#8212;', '—'), '&#8216;', '‘'), '&#8217;', '’'), '&#8220;', '“'), '&#8221;', '”'), '&#8230;', '…'), '&#12316;', '〜'), '&#65374;', '~')
WHERE name LIKE '%&%;%';
UPDATE _decode_0024 SET summary = REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(summary, '&amp;', '&'), '&#038;', '&'), '&#38;', '&'), '&quot;', '"'), '&#034;', '"'), '&#34;', '"'), '&#039;', ''''), '&#39;', ''''), '&apos;', ''''), '&lt;', '<'), '&gt;', '>'), '&nbsp;', ' '), '&#8211;', '–'), '&#8212;', '—'), '&#8216;', '‘'), '&#8217;', '’'), '&#8220;', '“'), '&#8221;', '”'), '&#8230;', '…'), '&#12316;', '〜'), '&#65374;', '~')
WHERE summary LIKE '%&%;%';
UPDATE _decode_0024 SET hall = REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(hall, '&amp;', '&'), '&#038;', '&'), '&#38;', '&'), '&quot;', '"'), '&#034;', '"'), '&#34;', '"'), '&#039;', ''''), '&#39;', ''''), '&apos;', ''''), '&lt;', '<'), '&gt;', '>'), '&nbsp;', ' '), '&#8211;', '–'), '&#8212;', '—'), '&#8216;', '‘'), '&#8217;', '’'), '&#8220;', '“'), '&#8221;', '”'), '&#8230;', '…'), '&#12316;', '〜'), '&#65374;', '~')
WHERE hall LIKE '%&%;%';
UPDATE _decode_0024 SET organizer_name = REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(organizer_name, '&amp;', '&'), '&#038;', '&'), '&#38;', '&'), '&quot;', '"'), '&#034;', '"'), '&#34;', '"'), '&#039;', ''''), '&#39;', ''''), '&apos;', ''''), '&lt;', '<'), '&gt;', '>'), '&nbsp;', ' '), '&#8211;', '–'), '&#8212;', '—'), '&#8216;', '‘'), '&#8217;', '’'), '&#8220;', '“'), '&#8221;', '”'), '&#8230;', '…'), '&#12316;', '〜'), '&#65374;', '~')
WHERE organizer_name LIKE '%&%;%';
UPDATE _decode_0024 SET venue_name = REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(venue_name, '&amp;', '&'), '&#038;', '&'), '&#38;', '&'), '&quot;', '"'), '&#034;', '"'), '&#34;', '"'), '&#039;', ''''), '&#39;', ''''), '&apos;', ''''), '&lt;', '<'), '&gt;', '>'), '&nbsp;', ' '), '&#8211;', '–'), '&#8212;', '—'), '&#8216;', '‘'), '&#8217;', '’'), '&#8220;', '“'), '&#8221;', '”'), '&#8230;', '…'), '&#12316;', '〜'), '&#65374;', '~')
WHERE venue_name LIKE '%&%;%';

DELETE FROM _decode_0024 AS d WHERE EXISTS (
  SELECT 1 FROM events e WHERE e.id = d.id AND e.name IS d.name AND e.summary IS d.summary AND e.hall IS d.hall AND e.organizer_name IS d.organizer_name AND e.venue_name IS d.venue_name
);
INSERT INTO event_changes (id, event_id, change_type, fields, changed_at)
SELECT lower(hex(randomblob(16))), e.id, 'updated', '[' || rtrim(
  CASE WHEN e.name IS NOT d.name THEN '"name",' ELSE '' END ||
  CASE WHEN e.summary IS NOT d.summary THEN '"summary",' ELSE '' END ||
  CASE WHEN e.hall IS NOT d.hall THEN '"hall",' ELSE '' END ||
  CASE WHEN e.organizer_name IS NOT d.organizer_name THEN '"organizer_name",' ELSE '' END ||
  CASE WHEN e.venue_name IS NOT d.venue_name THEN '"venue_name",' ELSE '' END, ',') || ']', d.changed_at
FROM events e JOIN _decode_0024 d ON e.id = d.id;

UPDATE events SET name = d.name, summary = d.summary, hall = d.hall, organizer_name = d.organizer_name, venue_name = d.venue_name,
  sequence = events.sequence + 1, updated_at = d.changed_at
FROM _decode_0024 AS d WHERE events.id = d.id;

INSERT INTO event_versions (id, event_id, version, change_type, recorded_at, first_seen_at, name, start_date, end_date, start_time, end_time,
         venue_id, venue_name, venue_address, hall, pref_code, attendance_mode, status, hold_reason, url, source_url, merged_from)
       SELECT lower(hex(randomblob(16))), e.id, COALESCE((SELECT MAX(version) FROM event_versions w WHERE w.event_id = e.id), 0) + 1, 'updated', e.updated_at,
         MIN(e.created_at, COALESCE((SELECT MIN(first_seen_at) FROM event_versions w WHERE w.event_id = e.id), e.created_at)),
         e.name, e.start_date, e.end_date, e.start_time, e.end_time, e.venue_id, COALESCE(v.name, e.venue_name), v.address, e.hall, e.pref_code,
         e.attendance_mode, e.status, e.hold_reason, e.url, e.source_url, NULL
       FROM events e LEFT JOIN venues v ON v.id = e.venue_id WHERE e.id IN (SELECT id FROM _decode_0024);
DROP TABLE _decode_0024;
