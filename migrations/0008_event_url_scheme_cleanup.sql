-- 監査対応（B-2）: スキーム検証が無かった時期に取り込んだ、http(s) 以外のイベント URL を一度だけ掃除する
-- mergeInto は null の項目を上書きしないため、再保存だけでは既存行に残った値が消えない
-- 相対 URL も自サイト基準で解決されて誤ったリンクになっていたので、対象に含める
UPDATE events SET url = NULL WHERE url IS NOT NULL AND url NOT LIKE 'http://%' AND url NOT LIKE 'https://%';
