-- PR 19 でインテックス大阪の読み取り設定を変えたので、中継取得ですぐ読み直す（以後は設定変更時に seed が自動で next_fetch_at を空にする）
UPDATE sources SET next_fetch_at = NULL WHERE id = 's-intex-osaka';
