-- PR 40 で電子情報通信学会・情報処理学会の読み取り設定を変えたが、ページが前回と同じだったため内容のハッシュで読み飛ばされた。
-- 以後は設定を変えると seed がハッシュも空にする。今回の分はここで空にして、次の中継で読み直す。
UPDATE sources SET content_hash = NULL, etag = NULL, last_modified = NULL, next_fetch_at = NULL WHERE id IN ('s-ieice', 's-ipsj');
