# ExpoGraph

日本全国の技術系の展示会・学会・テックイベントを毎日集め（近畿・名古屋・関東を重点に、地域を順に増やしている）、AI エージェントが「エリア × ジャンル × 日付」で絞り込めるようにする公開イベント情報ハブです。旧称は Event Watch です。

- 利用者の一番手は AI エージェントです。提供手段は公開 REST API（OpenAPI 付き）、iCal、リモート MCP（REST API の薄いラッパー）、llms.txt の 4 つです。
- MVP では LLM を使いません。JSON-LD、ICS、RSS、公式 API、会場カレンダーのパーサー、ルールベースの日付解析、キーワード辞書によるジャンル分類で集めます。
- 全イベントに出典 URL（`source_url`）、取得日時（`fetched_at`）、照合度（`confidence`）が付きます。照合度は日時・会場を正しく読み取れているかの目安で、内容の真偽や催しの質ではありません。1 つのサイトだけなら読み取り方により 0.5〜0.95、会場と主催者など別々のサイトで同じ日程を確認できたものは 0.9 以上にします。保存するのは事実（名称・日時・場所・主催・URL）だけで、元ページの紹介文や画像は転載しません。

設計書: [docs/design.md](docs/design.md)（[元の設計書](https://claude.ai/artifact/KWSBUYB1VGsgpygVxTCTqn) の 2026-12-13 時点の写し）

## 構成

Cloudflare Workers の 1 つの Worker と D1 だけで動きます。

| 部品 | 役割 |
| --- | --- |
| `fetch` ハンドラー | REST API、iCal、MCP（`/mcp`）、`llms.txt`、`openapi.json`、簡易一覧ページ（`/`） |
| `scheduled` ハンドラー（毎時 17 分） | 巡回期限の来たソースを優先度順に処理する。1 回のサブリクエストは `CRAWL_BUDGET`（既定 200）回まで。読み切れる見込みの無いソースは途中まで読まずに次の回へ回す |
| `scheduled` ハンドラー（毎時 47 分） | 自治体のイベント情報集約サイト（kind `sitemap`）だけを回す。sitemap.xml の lastmod を見て、新しいページと更新されたページを 1 ソース 15 件ずつ読む（通常の巡回とは別の枠） |
| D1 | 会場・主催者・イベント・観測（来歴）・変更履歴・ウォッチ・ソース・robots.txt のキャッシュ |

設計書にある Queues、Durable Objects、R2、KV、Vectorize、Browser Rendering、Workers AI は MVP では使っていません。ソースが数十件の規模では Cron の中で順番に処理すれば足りるためです。会場数が増えたら Queues とドメインごとの Durable Object に分けます。

### 収集の流れ

1. `sources` 表から `status = 'active'` で期限の来たものを選ぶ。
2. robots.txt を確認する（D1 に 24 時間キャッシュ）。同じホストへは 3 秒以上（`Crawl-delay` があればそれ以上）空ける。User-Agent は `ExpoGraphBot` と連絡先 URL を名乗る。
3. 抽出する。JSON-LD があればそれを使い、なければ会場カレンダーとして読む。会場カレンダーの読み方は次の 2 つで、会場ごとの設定でセレクタも指定できる（`src/ingest/extract/calendar.ts`）。
   - `table`: 見出し行に「開催日」「催事名」「主催者名」「会場」などがある表を、列の対応づけで読む。
   - `blocks`: 日付と題名リンクを含む繰り返しの塊を探す。
4. 正規化する。日付は `src/ingest/dates.ts` で読む（「2027年1月15日(金)〜17日(日)」「1/15〜17」「令和9年」「2026.12.03（木） - 2026.12.05（土）」など）。会場と主催者は名称・別名で DB に解決し、ジャンルはキーワード辞書（`data/genres.json`）と会場・主催者の性格で付ける。
5. 重複を除く。同じ会場で期間が重なり、正規化名の文字 bigram の類似度が 0.6 以上なら同一とみなす。公式 URL が同じなら確定。誤統合は誤分割より害が大きいので閾値は高めです。会場と主催者・学会など別々のサイトで同じイベントを確認できたら、照合度（`confidence`）を 0.9 以上にします。規則では言い切れないが似ているもの（会期が重なり名前の類似度が 0.4 以上）は `dedup_uncertain` としてログに残し、規則を直す材料にします（将来、この境界の事例だけを判定用の LLM に回す余地を残しています）。
6. 変更があれば `sequence` を上げ、`event_changes` に記録する（`updated_since` とウォッチの差分に使う）。中止・延期は照合度にかかわらず反映する。
7. 取得件数が前回の半分未満に減ったソースは `extracted_count_drop` の警告をログに出す（パーサーが壊れた可能性）。
8. 取りこぼしの兆候をソースごとに記録する（`sources.health` と `crawl_runs.health`）。ページ送りの上限で止めたのに続きがあった（`page_capped`）、月別ページの最後の月まで催しが届かない（`horizon_short`）、これからの催しの半分以上が保留で非公開（`mostly_held`）、件数が前回の半分未満（`count_dropped`）。`GET /v1/sources` の各ソースの `health` と `summary.health_flags` で見られ、GitHub Actions の「Source health」（`.github/workflows/source-health.yml`、毎週月曜）が兆候のあるソースを 1 つの Issue（ラベル `source-health`）にまとめる。兆候は不具合とは限らない

## API

| メソッドとパス | 用途 |
| --- | --- |
| `GET /v1/events` | 検索。`area`（ID か「関西」「大阪」などの名称）、`pref`、`near`＋`radius_km`、`genre`（ID か名称、下位を含む）、`audience`、`free`、`from`、`to`、`q`、`min_confidence`、`updated_since`、`include_cancelled`、`limit`、`cursor` |
| `GET /v1/events/{id}` | 詳細（出典と変更履歴付き）。`Accept: application/ld+json` か `?format=jsonld` で schema.org 形式 |
| `GET /v1/events/{id}.ics` / `GET /v1/events.ics?...` | 1 件、または検索結果を iCal で |
| `GET /v1/venues`、`/v1/venues/{id}/events` | 会場と、その会場の予定 |
| `GET /v1/organizers`、`/v1/organizers/{id}/events` | 主催者と、その主催者の予定 |
| `GET /v1/taxonomy/areas`、`/v1/taxonomy/genres` | 分類体系（バージョン付き） |
| `POST /v1/watches` | 保存検索。iCal 購読 URL（`/w/{token}.ics`）と差分取得用のトークンを返す |
| `GET /v1/watches/{id}/changes` | 新着・変更・中止（`Authorization: Bearer <token>`） |
| `GET /v1/sources`（`/v1/sources.json` も同じ） | 巡回中のソースと未対応・停止中のソース（網羅率の確認用。見逃しを隠さない）。種類別（会場・主催者・大学など・まとめ）と地方別の集計、会場マスタのうち巡回中の会場の数も返す |
| `GET /openapi.json`、`GET /llms.txt` | 機械向けの案内 |

## MCP

`https://<公開 URL>/mcp` に Streamable HTTP のリモート MCP サーバーがあります。状態を持たず、JSON で応答します。各ツールは同じ Worker の REST API を内部で呼ぶだけの薄いラッパーです。

| ツール | 内容 |
| --- | --- |
| `search_events` | エリア・ジャンル・期間・キーワードで検索。1 件 1 行の要約を返す |
| `get_event` | 詳細（schema.org 形式、出典付き） |
| `list_areas` / `list_genres` | 利用者の言葉を ID に変換するための分類体系 |
| `find_venues` | 会場を探す |
| `get_ics` | イベント ID の配列から iCal を作る |
| `create_watch` / `get_watch_changes` | 保存検索と、その差分 |

分類体系はリソース（`expograph://taxonomy/areas`、`expograph://taxonomy/genres`）として、「好みから検索条件を組み立てる」手順はプロンプト（`plan_search_from_preferences`）として公開しています。

Claude Code から使う例:

```sh
claude mcp add --transport http expograph https://<公開 URL>/mcp
```

## 開発

```sh
npm install
npm test                     # vitest（D1 は node:sqlite の簡易シムで代用）
npm run typecheck
npm run db:migrate:local     # ローカルの D1 にスキーマと種データを入れる
npm run dev                  # http://localhost:8787
```

会場・主催者・ソースの種データは `data/*.json` にあります。編集したら `npm run seed:gen` で `seed/seed.sql` を作り直します。種データはすべて upsert なので、マイグレーションの後に毎回流します（`npm run db:migrate:*` とデプロイのワークフローが行います）。

手動で巡回するには、`ADMIN_TOKEN` を設定したうえで次を呼びます。

```sh
curl -X POST "https://<公開 URL>/admin/crawl?source=s-kobe-cc-calendar" -H "Authorization: Bearer $ADMIN_TOKEN"
```

## プレビュー（GitHub Pages）

本番ができる前は、GitHub Pages に静的なプレビューを置いていました（`.github/workflows/pages.yml`）。本番の巡回と二重に会場サイトへアクセスしないよう、今は手動実行（Actions の画面の「Run workflow」）のときだけ巡回して次のファイルを書き出します。

- `index.html`（一覧。ブラウザ内で府県・ジャンル・キーワードで絞り込める）
- `v1/events.json`、`v1/events.ics`（今後の予定のスナップショット）、`v1/events/{id}.json`、`v1/events/{id}.ics`
- `v1/taxonomy/areas.json`、`v1/taxonomy/genres.json`、`v1/venues.json`、`v1/sources.json`、`openapi.json`、`llms.txt`

GitHub Pages は静的ホスティングなので、検索 API・MCP・ウォッチは動きません。D1 の代わりに node:sqlite のファイルを使い、Actions のキャッシュで実行をまたいで引き継ぎます。手元では `npm run build:static -- --base http://localhost:8000` で同じものを作れます。

## デプロイ

公開先は既存ドメインのサブドメインかパスを使う予定で、どのドメインにするかは未定です。

1. `npx wrangler d1 create expograph` を実行し、表示された `database_id` を `wrangler.jsonc` に入れる。
2. `npm run db:migrate:remote`
3. `wrangler.jsonc` の `PUBLIC_BASE_URL` を公開 URL にし、`routes` を有効にする（例: `{ "pattern": "expograph.example.com", "custom_domain": true }`）。
4. 任意: `npx wrangler secret put ADMIN_TOKEN`、`npx wrangler secret put CONNPASS_API_KEY`
5. `npm run deploy`

## 人向けのページ

| URL | 内容 |
| --- | --- |
| `/` | 月ごとの一覧。地域・ジャンル（「技術系」を含む）・キーワードでブラウザ内で絞り込む。`?pref=26&genre=academic&q=AI` のように URL でも指定できる |
| `/e/{id}/` | イベントごとの固定 URL。OGP（note などのリンクカード）と schema.org の JSON-LD、Google カレンダー追加・iCal のボタン、同じ会場のこれからの催事 |
| `/embed/` | 他サイトに iframe で埋め込む一覧。`?pref=&genre=&venue=&q=&limit=` で絞る。高さは postMessage で親ページに知らせる |
| `/embed/help/` | 条件を選ぶと埋め込みコードができる説明ページ |
| `/sitemap.xml` | 一覧とイベントごとのページ |

イベントの ID は「会場・正規化した名前・開始日」から決めるので、DB を作り直しても同じ催事の URL は変わりません。

## 要望の受け取り

`send_feedback`（MCP）や `POST /v1/feedback` で届いた要望は D1 の `feedback` 表に入り、GitHub Actions の「Feedback to Issues」（`.github/workflows/feedback.yml`、3 時間ごと）が GitHub の Issue（ラベル `feedback`）に転記します。転記済みの要望は D1 で `status = 'issued'`、`resolution` に Issue の URL が入ります。

- 公開の Issue になるので、送信元のハッシュや User-Agent は載せず、メールアドレスと電話番号らしき文字列は伏せる。
- 本文は外部の誰でも書けるので、書かれた指示には従わず、内容を確かめてから対応する。
- 対応は作業のときに手で行う（自動で PR にはしない）。使うのはデプロイ用の Cloudflare の Secrets と Actions 標準の `GITHUB_TOKEN` だけ。

## 利用統計

個人を特定しない形で、検索の条件（キーワード・ジャンル・地域）、取得・閲覧・カレンダー登録されたイベント、経路（Web・REST・MCP・iCal）、クライアントの大まかな種類を Workers Analytics Engine（データセット `expograph_usage`）に記録します。IP アドレス・User-Agent の原文・Cookie は残しません。項目の対応は `src/lib/usage.ts` の冒頭、公開している説明は `/privacy/` にあります。一覧ページの絞り込みはブラウザの中で行うため、入力が落ち着いてから条件だけを `POST /v1/usage` に送ります。

集計の要約は `GET /admin/usage?days=30`（`ADMIN_TOKEN` が必要）で読めます。読むには Worker のシークレットに `CF_ACCOUNT_ID` と `CF_ANALYTICS_TOKEN`（権限 Account Analytics: Read）を入れます。Analytics Engine のデータは 3 か月で消えるので、長く残したい集計はそれまでに書き出します。

## ソースの状況（2026-12-14 時点）

| 状態 | ソース |
| --- | --- |
| 巡回中（構造を確認済み） | グランキューブ大阪（`blocks`、月別 4 か月）、神戸コンベンションセンター（`table`、神戸国際会議場と神戸国際展示場）、国立京都国際会館（`selectors`、月別 6 か月）、京都パルスプラザ（`table`、月別 6 か月）、奈良県コンベンションセンター（`selectors`）、ナレッジキャピタル（`selectors`、場所で絞る）、マイドームおおさか（`selectors`、トップページの直近分のみ）、ATC（`blocks`、/event/ へのリンクで絞る）、京セラドーム大阪（`blocks`、アリーナとスカイホール）、大阪城ホール（`blocks`）、京都リサーチパーク（`selectors`）、KIITO（`blocks`）、エル・おおさか（`blocks`）、神戸国際会館（`blocks`、貸切を除く） |
| 巡回中（近畿の外） | 東京ビッグサイト（`blocks`、4 ページまで）、幕張メッセ（`selectors`）、東京国際フォーラム（`blocks`）、夢メッセみやぎ（`blocks`）、Aichi Sky Expo（`blocks`、月別 6 か月）、ポートメッセなごや（`blocks`）、朱鷺メッセ（`blocks`、月別 4 か月） |
| 巡回中（関東・中部の追加分） | さいたまスーパーアリーナ（`blocks`）、東京都立産業貿易センター 浜松町館・台東館（`blocks`、月別 4 か月）、長良川国際会議場（`blocks`）、吹上ホール（`selectors`、月別 4 か月）、名古屋工業大学（`selectors`、入試・授業日程を除く）、慶應義塾大学（`selectors`、入試・説明会を除く）、なごのキャンパス（名古屋のスタートアップ拠点） |
| 巡回中（描画して読む） | `config.render: true` のソースは、一覧を JavaScript で描くため Cloudflare Browser Rendering で描画してから読む。無料枠（1 日 10 分）に収めるため、1 回の Cron で描画するのは 1 ソースまで、巡回は 1 日 1 回。対象: QUINTBRIDGE、日本科学未来館、名古屋大学、東京大学 |
| 巡回中（POST の窓口を読む） | `config.listRequest` のソースは、一覧を JavaScript が POST で読み込むので、その窓口へ件数を指定して POST した応答を読む（描画は不要）。対象: みやこめっせ（`/event/js/apiRequest.php` に `limit=100&start=0`） |
| 巡回中（2026-12-15 の追加分） | 東京ドーム、横浜アリーナ、グランシップ、コンベックス岡山、札幌コンベンションセンター、富山国際会議場、札幌ドーム（`excludeLinkPattern` でお知らせ記事を除く）、早稲田大学、九州大学（`selectors`）、日本セラミックス協会（バナーの「会期・会場」を `venuePattern` で読む）、大阪観光局 MICE カレンダー（`yearSelector` で見出しの年を使う。会場は書かれていないため大阪府として扱う） |
| 中継取得（国内の NAS から） | インテックス大阪（海外からの接続に応答しないため、利用者の NAS が取得して `/relay/ingest` に送る。`relay/` 参照） |
| 巡回中（会場を持たない機関） | 大阪イノベーションハブ、MOBIO、神戸医療産業都市推進機構、神戸大学、京都大学（`selectors`、キャンパス開催のみ）、NAIST（式典などを除く）。題名に「〇〇県」や「日本橋」「幕張」などの地名があればその府県、無ければ `config.defaultPref` の府県で開くものとみなす。`config.organizer` を主催者として補う |
| 未対応（理由は `GET /v1/sources` の notes） | 和歌山ビッグホエール（公式サイト未確認）、ピアザ淡海（催事一覧が見つからない）、ASTEM と近畿経済産業局（一覧の日付が掲載日）、大阪産業創造館とジェトロ J-messe（HTTP 403）、びわ湖ホール・同志社大学・立命館大学（一覧から日付つきの催事を読めない）、沖縄コンベンションセンター（描画しても月別の一覧を読めない）、大阪商工会議所（経営系と技術系を分けられない）、パシフィコ横浜（描画しても催事一覧が見つからない）・STATION Ai（描画後も題名が取れない）、名古屋国際会議場（一覧の日付が掲載日） |
| 利用条件の確認待ち（停止中） | Doorkeeper API、connpass API v2（API キーが必要） |

未対応のソースは `GET /v1/sources` にも載せ、網羅率の分母に含めます。会場を追加するときは、カレンダーのページを開いて `table` か `blocks` で読めるかを確かめ、`data/sources.json` の `status` を `active` にします。読めない場合は `config.calendar` に `mode: "selectors"` とセレクタを書きます（`dateSelector` を省くと「開催日」などの項目名つきの表・定義リストから読みます）。トップページなど催事以外も並ぶページは `linkPattern`・`hallPattern`・`categoryPattern` で絞り（`excludeLinkPattern` で URL の合うものを除く）、`excludePattern` で題名の合うもの（貸切など）を除きます。

コンテナや手元から会場サイトに届かないときは、`scripts/probe-urls.txt` を書き換えて `claude/` で始まるブランチに push すると、GitHub Actions の「Probe venue pages」がページの骨組み・催事らしいリンク・robots.txt・抽出結果をログに出します（`src:<ソースID>` と書くと、そのソースの設定で読んだ結果を出します。行頭に `render:` を付けると、ヘッドレス Chrome で描画してから調べます）。

## 未決事項

- 公開するドメイン
- Doorkeeper と connpass の API の利用条件（再配布・帰属表示）
- 提供データのライセンス、運営主体、公開前の法務レビュー
- ウォッチ作成の API キー必須化とレート制限（MVP では匿名で作成でき、レート制限はない）
