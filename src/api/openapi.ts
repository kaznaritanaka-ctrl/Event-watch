// OpenAPI 3.1 定義。MCP のツール定義もこの API を写したものになっている。
export function openApiSpec(base: string) {
  const searchParams = [
    { name: "area", in: "query", description: "エリア ID または名称（例: jp-kansai、関西、jp-27、大阪、jp-27127）。下位のエリアを含む", schema: { type: "string" } },
    { name: "pref", in: "query", description: "都道府県コード（JIS X 0401、カンマ区切り可。例: 27,28）", schema: { type: "string" } },
    { name: "near", in: "query", description: "中心の緯度経度（例: 34.69,135.50）", schema: { type: "string" } },
    { name: "radius_km", in: "query", description: "near からの半径（km、既定 10）", schema: { type: "number" } },
    { name: "genre", in: "query", description: "ジャンル ID または名称（カンマ区切り可。例: business.manufacturing,academic）。下位ジャンルを含む", schema: { type: "string" } },
    { name: "audience", in: "query", schema: { type: "string", enum: ["general", "business", "academic"] } },
    { name: "free", in: "query", description: "true で無料のものだけ", schema: { type: "boolean" } },
    { name: "from", in: "query", description: "この日以降に終わるもの（YYYY-MM-DD、既定は今日）", schema: { type: "string", format: "date" } },
    { name: "to", in: "query", description: "この日までに始まるもの（YYYY-MM-DD）", schema: { type: "string", format: "date" } },
    { name: "starts_from", in: "query", description: "開始日がこの日以降のもの（YYYY-MM-DD）。from/to が期間の重なりで見るのに対し、こちらは開始日そのもので見るので、長期開催の開催中イベントは含まれない", schema: { type: "string", format: "date" } },
    { name: "starts_to", in: "query", description: "開始日がこの日以前のもの（YYYY-MM-DD）", schema: { type: "string", format: "date" } },
    { name: "sort", in: "query", description: "並び順。start = 開始日順（既定）。ending = 終了日が近い順（会期終了が迫ったものから。長期開催が上位に居座るのを避けたいときに）", schema: { type: "string", enum: ["start", "ending"] } },
    { name: "q", in: "query", description: "名称・会場・主催者のキーワード（空白区切りで AND）", schema: { type: "string" } },
    { name: "min_confidence", in: "query", description: "照合度（confidence）の下限（0〜1）。0.9 以上は会場と主催者など複数のサイトで確認できたもの", schema: { type: "number" } },
    { name: "updated_since", in: "query", description: "この日時より後に追加・変更されたもの（ISO 8601）。差分同期用。中止も含む", schema: { type: "string", format: "date-time" } },
    { name: "attendance_mode", in: "query", description: "開催形態（カンマ区切り可）: offline（現地）/ online / mixed（ハイブリッド）/ in_person（= offline,mixed）/ all。area・pref・near を指定したときの既定は in_person（オンラインのみの催しを含めない）。オンラインも含めるなら all", schema: { type: "string" } },
    { name: "include_cancelled", in: "query", schema: { type: "boolean" } },
    { name: "pending", in: "query", description: "保留中のイベントの扱い。exclude（既定）/ include / only。保留は 2 種類: 会場未定（pref_code が null）と、会期が 1 年を超えていて別のサイトで確認できていないもの（hold_reason が long_period）", schema: { type: "string", enum: ["exclude", "include", "only"] } },
    { name: "station", in: "query", description: "最寄り駅の名前（例: 桜木町、国際展示場）。会場の公式アクセス案内に載っている駅で絞る。同じ名前の駅が別の府県・路線にあるときは line か pref で区別する（応答の query.station_matches に候補）", schema: { type: "string" } },
    { name: "line", in: "query", description: "路線（部分一致。例: 阪神、JR大阪環状線）", schema: { type: "string" } },
    { name: "max_walk_minutes", in: "query", description: "駅からの徒歩分数の上限（分、上限ちょうどを含む）。station と一緒なら、その駅からの分数で判定する。公式に徒歩分数が無い経路は含めない（直線距離から推定しない）", schema: { type: "integer", minimum: 0, maximum: 120 } },
    { name: "covered", in: "query", description: "true で、駅直結か屋根の下（雨にぬれず）を歩いて行ける経路がある会場だけ", schema: { type: "boolean" } },
    { name: "limit", in: "query", description: "件数（1〜100、既定 20）", schema: { type: "integer" } },
    { name: "cursor", in: "query", description: "前の応答の next_cursor", schema: { type: "string" } },
  ];
  const eventSchema = {
    type: "object",
    properties: {
      id: { type: "string" },
      name: { type: "string" },
      summary: { type: "string", description: "ExpoGraph が書いた短い要約（日時・会場・主催）" },
      status: { type: "string", enum: ["scheduled", "cancelled", "postponed"] },
      start_date: { type: "string", format: "date" },
      end_date: { type: "string", format: "date" },
      start_time: { type: ["string", "null"], description: "HH:MM（日本時間）。null は終日" },
      end_time: { type: ["string", "null"] },
      all_day: { type: "boolean" },
      timezone: { type: "string", const: "Asia/Tokyo" },
      start: { type: "string", description: "ISO 8601（時刻があれば +09:00 付き）" },
      end: { type: "string" },
      venue: { type: ["object", "null"], description: "会場の代表座標と精度。transit_url は出発地を含まない公共交通経路リンク。", properties: { transit_url: { type: ["string", "null"], format: "uri" }, geo_precision: { type: ["string", "null"] } } },
      hall: { type: ["string", "null"] },
      pref_code: { type: ["string", "null"] },
      organizer: { type: ["object", "null"] },
      genres: { type: "array", items: { type: "object", properties: { id: { type: "string" }, name: { type: "string" } } } },
      audience: { type: ["string", "null"] },
      admission: { type: "string", enum: ["free", "paid", "registration", "invitation", "unknown"] },
      attendance_mode: { type: "string", enum: ["offline", "online", "mixed"] },
      url: { type: ["string", "null"], description: "公式ページ" },
      ticket_url: { type: ["string", "null"], description: "チケットの購入先（公式ページが schema.org の offers などで示したときだけ）。購入は利用者のエージェントが行う" },
      registration_url: { type: ["string", "null"], description: "事前申込・来場登録の受付先（無料の登録制、勉強会の申込ページなど）" },
      offers: {
        type: ["object", "null"],
        description: "価格・受付状況・販売期間（分かった項目だけ）",
        properties: {
          price_min: { type: "number" },
          price_max: { type: "number" },
          currency: { type: "string", description: "ISO 4217（JPY など）" },
          availability: { type: "string", enum: ["available", "limited", "sold_out", "presale", "ended"], description: "available 受付中 / limited 残りわずか / sold_out 満席・完売 / presale 受付前 / ended 受付終了" },
          sales_start: { type: "string", format: "date" },
          sales_end: { type: "string", format: "date" },
        },
      },
      source_url: { type: "string", description: "取得元のページ（一次情報）" },
      fetched_at: { type: "string", format: "date-time" },
      confidence: { type: "number", minimum: 0, maximum: 1, description: "照合度（confidence）は日時・会場を正しく読み取れているかの目安で、内容の真偽や催しの質を表すものではありません。1 つのサイトだけなら読み取り方により 0.5〜0.95、会場と主催者など別々のサイトで同じ日程を確認できたものは 0.9 以上です（source_count は確認できた情報源の数）。" },
      source_count: { type: "integer" },
      access_match: { type: "object", description: "station・line・max_walk_minutes・covered で絞ったときだけ。当てはまった経路のうち徒歩分数が短いもの: station, lines, pref_code, exit, destination, walk_minutes（null は未確認、「すぐ」は walk_text に記録）, walk_text, direct_connection, covered, step_free, source_url, checked_at" },
      updated_at: { type: "string", format: "date-time" },
      links: { type: "object" },
    },
  };
  return {
    openapi: "3.1.0",
    info: {
      title: "ExpoGraph API",
      version: "0.1.0",
      description:
        "日本全国の技術系の展示会・学会・テックイベントを、エージェントが扱いやすい形で返す公開 API。すべての応答に出典 URL（source_url）・取得日時（fetched_at）・照合度（confidence）を含む。情報の正確性は保証しないため、参加前に公式ページで確認すること。",
    },
    servers: [{ url: base }],
    paths: {
      "/v1/events": {
        get: {
          operationId: "searchEvents",
          summary: "イベントを検索する",
          parameters: searchParams,
          responses: {
            "200": {
              description: "検索結果。Accept: application/ld+json または format=jsonld で schema.org の ItemList",
              content: { "application/json": { schema: { type: "object", properties: { items: { type: "array", items: eventSchema }, next_cursor: { type: ["string", "null"] }, query: { type: "object" } } } } },
            },
          },
        },
      },
      "/v1/events.ics": { get: { operationId: "searchEventsIcal", summary: "検索結果を iCalendar で返す", parameters: [...searchParams, { name: "ical_mode", in: "query", schema: { type: "string", enum: ["all_days", "first_day"] } }], responses: { "200": { description: "text/calendar" } } } },
      "/v1/events/{id}": {
        get: {
          operationId: "getEvent",
          summary: "イベントの詳細（出典と変更履歴付き）",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }, { name: "format", in: "query", schema: { type: "string", enum: ["json", "jsonld"] } }],
          responses: { "200": { description: "詳細", content: { "application/json": { schema: eventSchema } } }, "404": { description: "見つからない" } },
        },
      },
      "/v1/events/{id}.ics": { get: { operationId: "getEventIcal", summary: "1 件を iCalendar で返す", parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }], responses: { "200": { description: "text/calendar" } } } },
      "/v1/events/{id}/share.txt": { get: { operationId: "getEventSharePacket", summary: "おすすめパケット（他の人に勧めるための、事実だけの紹介文テキスト）", parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }], responses: { "200": { description: "text/plain" }, "404": { description: "見つからない" } } } },
      "/v1/venues": { get: { operationId: "listVenues", summary: "会場を探す", parameters: [{ name: "venue_id", in: "query", schema: { type: "string" }, description: "会場IDの完全一致" }, { name: "q", in: "query", schema: { type: "string" } }, { name: "pref", in: "query", schema: { type: "string" } }], responses: { "200": { description: "会場の一覧。access は駅別経路、transit_url は Google マップの公共交通経路リンク（目的地不明なら null）" } } } },
      "/v1/venues/{id}/events": { get: { operationId: "venueEvents", summary: "会場の予定", parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }, ...searchParams], responses: { "200": { description: "イベントの一覧" } } } },
      "/v1/organizers": { get: { operationId: "listOrganizers", summary: "主催者を探す", parameters: [{ name: "q", in: "query", schema: { type: "string" } }], responses: { "200": { description: "主催者の一覧" } } } },
      "/v1/organizers/{id}/events": { get: { operationId: "organizerEvents", summary: "主催者の予定", parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }, ...searchParams], responses: { "200": { description: "イベントの一覧" } } } },
      "/v1/taxonomy/areas": { get: { operationId: "listAreas", summary: "エリアの分類体系（バージョン付き）", parameters: [{ name: "parent", in: "query", schema: { type: "string" } }], responses: { "200": { description: "エリア" } } } },
      "/v1/taxonomy/genres": { get: { operationId: "listGenres", summary: "ジャンルの分類体系（バージョン付き）", parameters: [{ name: "parent", in: "query", schema: { type: "string" } }], responses: { "200": { description: "ジャンル" } } } },
      "/v1/feedback": {
        post: {
          operationId: "sendFeedback",
          summary: "要望・訂正依頼を送る（会場の追加、日付の誤り、掲載の停止など）",
          description: "利用者が頼んだときだけ使う。個人を特定できる情報は書かない。送信元ごと・1 日あたりの件数に上限がある。",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["kind", "message"],
                  properties: {
                    kind: { type: "string", enum: ["add_venue", "add_source", "fix_event", "remove_event", "feature", "bug", "other"] },
                    message: { type: "string", maxLength: 2000 },
                    event_id: { type: "string" },
                    url: { type: "string", format: "uri" },
                  },
                },
              },
            },
          },
          responses: { "201": { description: "受付番号" }, "400": { description: "入力の誤り" }, "429": { description: "本日の受付数の上限" } },
        },
      },
      "/v1/watches": {
        post: {
          operationId: "createWatch",
          summary: "保存検索（ウォッチ）を作り、iCal 購読 URL を発行する",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    name: { type: "string" },
                    query: { type: "object", description: "searchEvents と同じ条件（area, genre, q など）" },
                    ical_mode: { type: "string", enum: ["all_days", "first_day"], description: "会期の長い展示会を毎日の終日予定にするか、初日だけにするか" },
                  },
                },
              },
            },
          },
          responses: { "201": { description: "ウォッチの ID・秘密のトークン・iCal URL" } },
        },
      },
      "/v1/watches/{id}/changes": {
        get: {
          operationId: "getWatchChanges",
          summary: "ウォッチ条件に合うイベントの新着・変更・中止",
          security: [{ watchToken: [] }],
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }, { name: "since", in: "query", schema: { type: "string", format: "date-time" } }],
          responses: { "200": { description: "変更の一覧" }, "401": { description: "トークンが違う" } },
        },
      },
      "/w/{token}.ics": { get: { operationId: "watchIcal", summary: "ウォッチの iCal 購読フィード", parameters: [{ name: "token", in: "path", required: true, schema: { type: "string" } }], responses: { "200": { description: "text/calendar" } } } },
      "/v1/sources": { get: { operationId: "listSources", summary: "巡回しているソースと未対応のソース（網羅率の確認用）", responses: { "200": { description: "ソースの一覧" } } } },
    },
    components: { securitySchemes: { watchToken: { type: "http", scheme: "bearer", description: "POST /v1/watches が返す token" } } },
  };
}
