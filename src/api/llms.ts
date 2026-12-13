// llms.txt（サイトを読みに来た LLM 向けの案内）
export function llmsTxt(base: string): string {
  return `# ExpoGraph

> 近畿圏（大阪・京都・兵庫・奈良・滋賀・和歌山）の技術系の展示会・学会・テックイベントを毎日集め、AI エージェントが「エリア × ジャンル × 日付」で絞り込めるようにした公開データ。すべての項目に出典 URL・取得日時・信頼度が付く。

ExpoGraph は利用者のカレンダーには書き込まない。イベントを探して渡すところまでを担い、登録は利用者のエージェントが行う（iCal の購読 URL も発行できる）。情報の正確性は保証しないので、参加前に source_url / url の公式ページで確認すること。

## 使い方の要点

- まず分類体系で、利用者の言葉を ID にする: エリアは「関西」「大阪」などの名称でも受け付ける。
- 検索は 1 件あたりの情報が少ない要約から始め、必要なものだけ詳細を取る。
- 毎日すべてを取り直さず、updated_since で差分を取る。中止（status=cancelled）も差分に含まれる。
- 日時は Asia/Tokyo。start_time が null のものは終日（会期）として扱う。

## API

- [OpenAPI 定義](${base}/openapi.json): REST API の全仕様
- [イベント検索](${base}/v1/events?area=jp-kansai&genre=business&limit=20): area, pref, genre, from, to, q, min_confidence, updated_since, cursor
- [iCal で検索結果を取る](${base}/v1/events.ics?area=jp-kansai&genre=academic): カレンダーにそのまま読み込める
- [エリア一覧](${base}/v1/taxonomy/areas)
- [ジャンル一覧](${base}/v1/taxonomy/genres)
- [会場一覧](${base}/v1/venues)
- [巡回中のソースと未対応のソース](${base}/v1/sources): 網羅していない会場も隠さず載せている

## MCP

- リモート MCP サーバー: ${base}/mcp （Streamable HTTP）
- ツール: search_events, get_event, list_areas, list_genres, find_venues, get_ics, create_watch, get_watch_changes
- MCP は REST API の薄いラッパーで、同じ結果を返す。

## 例: 「来月、関西の製造業系の展示会をカレンダーに入れて」

1. list_genres で「製造・ものづくり」の ID（business.manufacturing）を確かめる
2. search_events(area="関西", genre="business.manufacturing", from=来月1日, to=来月末日)
3. 選んだイベントを get_ics でまとめて iCal にし、利用者のカレンダーツールで取り込む。継続して受け取りたいなら create_watch で購読 URL を作る

## Optional

- [データの方針](${base}/llms.txt): 事実（名称・日時・場所・主催・URL）だけを保存し、元ページの紹介文や画像は転載しない。掲載の停止・訂正の依頼にはすぐ対応する。
`;
}
