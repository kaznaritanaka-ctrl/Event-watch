// llms.txt（サイトを読みに来た LLM 向けの案内）
export function llmsTxt(base: string): string {
  return `# ExpoGraph

> 日本全国の技術系の展示会・学会・テックイベントを毎日集め（いまは近畿が厚く、ほかの地域は会場ごとに増やしている）、AI エージェントが「エリア × ジャンル × 日付」で絞り込めるようにした公開データ。すべての項目に出典 URL・取得日時・照合度が付く。

ExpoGraph は利用者のカレンダーには書き込まない。イベントを探して渡すところまでを担い、登録は利用者のエージェントが行う（iCal の購読 URL も発行できる）。情報の正確性は保証しないので、参加前に source_url / url の公式ページで確認すること。

他の言語の案内: [English](${base}/llms.en.txt) · [한국어](${base}/llms.ko.txt) · [繁體中文](${base}/llms.zh-Hant.txt) · [简体中文](${base}/llms.zh-Hans.txt)

## Web 閲覧だけで探す場合

MCP や REST API を使えなければ、地域・月別の TXT を直接開く。例は関西の2027年1月。
- [関西の月別一覧（TXT）](${base}/events/kansai/2027-01.txt)
- [同じ一覧（CSV）](${base}/events/kansai/2027-01.csv)

地域・月別の HTML は ${base}/events/ から選択。${base}/events/{region}/{YYYY-MM}/ は100件ずつ。続きは「次のページ」をたどる。\n全件の URL は ${base}/events/{region}/{YYYY-MM}.txt または .csv。region は hokkaido, tohoku, kanto, chubu, kansai, chugoku, shikoku, kyushu。対象月に会期が重なる催事とオンライン開催を含み、中止は除く。現地参加なら開催形式と会場を確認する。

## 使い方の要点

- まず分類体系で、利用者の言葉を ID にする: エリアは「関西」「大阪」などの名称でも受け付ける。
- 検索は 1 件あたりの情報が少ない要約から始め、必要なものだけ詳細を取る。
- 毎日すべてを取り直さず、updated_since で差分を取る。中止（status=cancelled）も差分に含まれる。
- 日時は Asia/Tokyo。start_time が null のものは終日（会期）として扱う。
- 照合度（confidence）は日時・会場を正しく読み取れているかの目安で、内容の真偽や催しの質ではない。会場と主催者など別々のサイトで同じ日程を確認できたものは 0.9 以上（source_count は確認できた情報源の数）。
- 移動時間は外部の経路探索サービスで確認する。イベントを venue.id ごとにまとめ、/v1/venues?venue_id=...（MCP は find_venues）で駅・路線・出口を取得。座標は会場の代表点で、入口とは限らない。出発地は ExpoGraph に送らない。駅まで検索した場合のみ公式の徒歩分数を加算し、不明なら未確認とする。会場までの検索では徒歩を二重加算しない。venue.transit_url は Google マップで公共交通の経路を開くリンク。
- 駅から探すときは station（駅名）・line（路線）・max_walk_minutes（徒歩分数の上限）・covered（駅直結か屋根の下で行ける）を使う。会場の公式アクセス案内にある経路だけで判定し、該当した駅・路線・徒歩分数を access_match で返す。徒歩分数が公式に無い会場は max_walk_minutes では出ない。アクセス情報がある会場はまだ一部（/v1/venues の access で確認できる）。
- 申し込み・購入は利用者のエージェントが行う。公式ページが示していれば ticket_url（購入先）・registration_url（事前申込・来場登録先）・offers（価格・受付状況 availability・販売期間）を返す（JSON-LD では schema.org の offers）。無ければ url の公式ページで確かめる。

## API

- [OpenAPI 定義](${base}/openapi.json): REST API の全仕様
- [イベント検索](${base}/v1/events?area=jp-kansai&genre=business&limit=20): area, pref, genre, from, to, starts_from, starts_to（開始日そのもので絞る）, sort（start = 開始日順が既定 / ending = 終了日が近い順。開催中のものを「もうすぐ終わる」順に並べたいときに）, q, attendance_mode（offline / online / mixed / in_person / all。area・pref 指定時の既定は in_person でオンラインのみの催しを除く）, min_confidence, updated_since, pending（会場未定、または会期 1 年超で未確認のため保留中のもの: include / only）, cursor
- [iCal で検索結果を取る](${base}/v1/events.ics?area=jp-kansai&genre=academic): カレンダーにそのまま読み込める
- [エリア一覧](${base}/v1/taxonomy/areas)
- [ジャンル一覧](${base}/v1/taxonomy/genres)
- [会場一覧](${base}/v1/venues)
- [巡回中のソースと未対応のソース](${base}/v1/sources): 網羅していない会場も隠さず載せている

## MCP

- リモート MCP サーバー: ${base}/mcp （Streamable HTTP）
- ツール: search_events, get_event, get_share_packet, list_areas, list_genres, find_venues, get_ics, create_watch, get_watch_changes, send_feedback
- プロンプト: plan_search_from_preferences, plan_trip_events（滞在日程で探す）, recommend_event（他の人に勧める）, plan_joint_events（一緒に行くイベントを2人で探す）
- 接続の手順（クライアントごと）: ${base}/connect/
- MCP は REST API の薄いラッパーで、同じ結果を返す。

## 要望・訂正

- 載っていない会場の追加、日付などの誤り、掲載の停止は send_feedback（MCP）か POST ${base}/v1/feedback で送る。本文は JSON: {"kind": "add_venue|add_source|fix_event|remove_event|feature|bug|other", "message": "…", "event_id": "任意", "url": "任意"}
- 利用者が頼んだときだけ送り、送る前に内容を見せる。氏名・連絡先などの個人情報は書かない。

## 例: 「来月、関西の製造業系の展示会をカレンダーに入れて」

1. list_genres で「製造・ものづくり」の ID（business.manufacturing）を確かめる
2. search_events(area="関西", genre="business.manufacturing", from=来月1日, to=来月末日)
3. 選んだイベントを get_ics でまとめて iCal にし、利用者のカレンダーツールで取り込む。継続して受け取りたいなら create_watch で購読 URL を作る

## 例: 「1月10日〜20日に関西を旅行する。お勧めのイベントは？」（滞在日程で探す）

滞在日程の質問には、検索を2通り組み合わせ、結果を分けて提示する。

1. 滞在中に開催しているもの: GET ${base}/v1/events?area=jp-kansai&from=2027-01-10&to=2027-01-20&sort=ending — from/to は期間の重なりで見るので、滞在前から始まっている長期の展示・特別展も含まれる。sort=ending で終了日が近い順に返るので、その順のまま「滞在中に終わってしまうもの」として提示する
2. 滞在中に始まるもの: GET ${base}/v1/events?area=jp-kansai&starts_from=2027-01-10&starts_to=2027-01-20 — 開始日が滞在期間内にあるものだけ。初日や会期の短い催しを拾う
3. 両方に同じイベントがあれば 2 を優先し、重複させない。提示は「滞在中いつでも行けるもの（開催中）」と「滞在中に始まるもの」に分け、各イベントに日程・会場・公式リンクを付ける
4. MCP が使える場合は、同じ手順をプロンプト plan_trip_events として用意してある

## 他のエージェント・他の人に渡すとき

ExpoGraph は事実だけを持ち、個人の関心や予定は持たない。関心や空き日は各エージェントの側にあり、誰と何を共有するかはエージェント同士の取り決め（接続の共有ルール）で決める。ExpoGraph 側は受け渡しの形だけを用意する。

### おすすめパケット（イベントを勧める）

- GET ${base}/v1/events/{id}/share.txt（MCP では get_share_packet）: 日時・会場・公式リンク・出典・照合度・iCal リンクをまとめた、事実だけの紹介文
- 「なぜ相手に合うか」の理由はパケットに含まれない。相手の関心を知る側が自分の言葉で添える（手順は MCP プロンプト recommend_event）
- 事実の側はパケットの文面と出典リンクを書き換えずに渡す

### 関心カード（関心をジャンル ID で表す）

関心は文章でなく、分類体系の ID で交換すると、そのまま検索条件に使える。小さな JSON で表す。

\`\`\`json
{ "version": 1, "updated": "2026-12-26", "genres": ["business.robotics", "art"], "areas": ["jp-kansai"], "notes": "週末のみ" }
\`\`\`

- genres / areas は GET ${base}/v1/taxonomy/genres と /v1/taxonomy/areas の ID を使う
- updated（作成・更新した日）は必ず入れる。古いカードは現在の関心と限らない前提で扱う
- notes は自由文。個人を特定する情報は入れない
- ExpoGraph はカードを保存しない。カードは各エージェントが保持し、共有するかどうかはエージェント同士の取り決めで決める

### ウォッチの共有

- create_watch の応答にある changes_url と token を相手のエージェントに渡すと、相手も変更（新規・変更・中止）を読める。iCal 購読 URL（ical_url）も同じ token を含む
- token は「持つ者が使える」資格情報として扱い、渡す相手と用途を限る
- token が漏れたと思ったら POST ${base}/v1/watches/{id}/rotate-token（Authorization: Bearer <現在の token>）で再発行する。旧 token は即時に無効になるので、共有している相手には新しい token を渡し直す
- 購読をやめる側は、URL と token を捨てるだけでよい（サーバー側の手続きは要らない）

### 一緒に行くイベントを2人で探す

- 手順は MCP プロンプト plan_joint_events にある。要点: 空き日の確認はエージェント同士で行い（個別の予定表は送らず、共有可能な共通の候補日だけを検索条件として ExpoGraph に送る）、拠点が離れていれば中点の緯度経度で near 検索し、候補は両方に同じものを提示する

## Optional

- [データの方針](${base}/llms.txt): 事実（名称・日時・場所・主催・URL）だけを保存し、元ページの紹介文や画像は転載しない。掲載の停止・訂正の依頼にはすぐ対応する。
`;
}
