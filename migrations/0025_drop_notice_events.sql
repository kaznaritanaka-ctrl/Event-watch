-- 催しではない告知（休館・休廊・工事のための休止、クラウドファンディングの呼びかけ）を消す（2027-01-02）。
-- 申請前のテストで、池田市民文化会館の「設備点検のため休廊」や福知山市の「クラウドファンディングを実施します」が
-- 製造業の展示会として検索に出た。巡回側（src/ingest/notice.ts）は今後これらを保存しない。ここでは既にあるものを片付ける。
-- 条件は notice.ts の題名の判定を LIKE で近づけたもの（取りこぼしは巡回のたびに増えず、会期が過ぎれば検索から消える）。

CREATE TABLE _notice (event_id TEXT PRIMARY KEY);
INSERT INTO _notice (event_id)
SELECT id FROM events
 WHERE name LIKE '%点検のため%休%' OR name LIKE '%点検のため%閉館%'
    OR name LIKE '%工事のため%休%' OR name LIKE '%工事のため%閉館%'
    OR name LIKE '%改修のため%休%' OR name LIKE '%修繕のため%休%' OR name LIKE '%整備のため%休%'
    OR name LIKE '%メンテナンスのため%休%'
    OR name LIKE '%休館のお知らせ%' OR name LIKE '%休館日のお知らせ%' OR name LIKE '%休廊のお知らせ%'
    OR name LIKE '%休園のお知らせ%' OR name LIKE '%休業のお知らせ%' OR name LIKE '%閉館のお知らせ%'
    OR name IN ('休館', '休館日', '臨時休館', '臨時休館日', '休廊', '休園', '休園日', '【休館】', '【臨時休館】', '【休館日】')
    OR name LIKE '休館 %' OR name LIKE '休館日 %' OR name LIKE '臨時休館 %' OR name LIKE '休廊 %'
    OR name LIKE '【休館】%' OR name LIKE '【臨時休館】%' OR name LIKE '【休館日】%'
    OR name LIKE '%クラウドファンディングを実施%' OR name LIKE '%クラウドファンディングの実施%'
    OR name LIKE '%クラウドファンディングを開始%' OR name LIKE '%クラウドファンディングの募集%'
    OR name LIKE '%クラウドファンディングを募集%';

UPDATE feedback SET event_id = NULL WHERE event_id IN (SELECT event_id FROM _notice);
DELETE FROM observation_versions WHERE event_id IN (SELECT event_id FROM _notice);
DELETE FROM observations WHERE event_id IN (SELECT event_id FROM _notice);
DELETE FROM event_versions WHERE event_id IN (SELECT event_id FROM _notice);
DELETE FROM event_changes WHERE event_id IN (SELECT event_id FROM _notice);
DELETE FROM event_aliases WHERE event_id IN (SELECT event_id FROM _notice);
DELETE FROM events WHERE id IN (SELECT event_id FROM _notice);

DROP TABLE _notice;
