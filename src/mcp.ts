// リモート MCP サーバー（Streamable HTTP、状態を持たない JSON 応答）。
// REST API の薄いラッパーで、各ツールは同じ Worker の REST エンドポイントを内部で呼ぶだけにしている。
import type { Env } from "./env";
import { handleApi, CORS_HEADERS, baseUrl, FEEDBACK_KINDS } from "./api/routes";
import { toSummaryLine } from "./api/format";
import { recordUsage } from "./lib/usage";

const SUPPORTED_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
/**
 * 1 件の .ics から VEVENT より前（カレンダーの見出し）を取り、名前を ExpoGraph にする。
 * 元の名前は催し名なので長いと折り返し（CRLF + 空白で始まる続きの行）になる。続きの行ごと置き換えないと、
 * 催し名の切れ端が見出しに残る。
 */
export function calendarHead(ics: string): string {
  return ics.slice(0, ics.indexOf("BEGIN:VEVENT")).replace(/X-WR-CALNAME:[^\r\n]*(?:\r?\n[ \t][^\r\n]*)*/, "X-WR-CALNAME:ExpoGraph");
}

const SERVER_INFO = { name: "expograph", title: "ExpoGraph – Events in Japan", version: "0.1.0" };

const INSTRUCTIONS = `ExpoGraph は日本全国の技術系の展示会・学会・テックイベントを返します（いまは近畿が厚く、ほかの地域は会場ごとに順に増やしている）。
手順: 1) 利用者の言葉を list_areas / list_genres で ID にする（エリアは「関西」「大阪」など名称でも可） 2) search_events で要約を取る 3) 必要なものだけ get_event で詳細を見る 4) get_ics で iCal にして利用者のカレンダーへ、継続して受け取るなら create_watch。
旅行・出張の滞在日程で探すときは、プロンプト plan_trip_events の手順（滞在中に開催しているもの＝from/to、滞在中に始まるもの＝starts_from/starts_to の2通りの検索）を使う。
イベントを他の人に勧めるときは、プロンプト recommend_event の手順で、事実は get_share_packet（おすすめパケット）で取り、「なぜ相手に合うか」の理由は相手を知る立場から自分の言葉で添える。理由を ExpoGraph のデータから作らない。
誰かと一緒に行くイベントを探すときは、プロンプト plan_joint_events の手順を使う。互いの空き日の確認はエージェント同士の側（接続の共有ルールの範囲）で行い、ExpoGraph は候補を返すだけにする。
載っていない会場の追加や誤りの訂正を利用者が望んだら、内容を確認してから send_feedback で送る。
日時は Asia/Tokyo。start_time が無いものは終日（会期）です。各イベントの source_url（一次情報）を利用者に示してください。照合度（confidence）は日時・会場を正しく読み取れているかの目安で、内容の真偽や催しの質を表すものではありません。1 つのサイトだけなら読み取り方により 0.5〜0.95、会場と主催者など別々のサイトで同じ日程を確認できたものは 0.9 以上です（source_count は確認できた情報源の数）。
English: ExpoGraph returns trade shows, academic conferences and tech events across Japan. Map the user's words to IDs with list_areas / list_genres (area names work in Japanese and English), search with search_events, fetch details with get_event only when needed, and use get_ics to hand events to the user's calendar. For a trip with fixed dates, combine two searches: from/to (events overlapping the stay) and starts_from/starts_to (events starting during the stay) — see the plan_trip_events prompt. Dates/times are Asia/Tokyo; always show each event's source_url. Guides in other languages: /llms.en.txt (English), /llms.ko.txt (한국어), /llms.zh-Hant.txt (繁體中文), /llms.zh-Hans.txt (简体中文) on this origin.`;

interface Tool {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: Record<string, unknown>;
  call: (args: any, ctx: Ctx) => Promise<{ text: string; structured?: unknown; isError?: boolean }>;
}

interface Ctx {
  env: Env;
  /** 元の要求（利用統計でクライアントの種類を見るため） */
  req: Request;
  base: string;
  api: (path: string, init?: RequestInit) => Promise<{ status: number; body: any; text: string }>;
}

const searchProps = {
  near: { type: "string", description: "中心の緯度,経度（例: 34.70,135.35）。座標のある会場のみ" },
  radius_km: { type: "number", minimum: 0, description: "near からの半径（km、既定10）。near と一緒に指定" },
  area: { type: "string", description: "エリア ID または名称（例: jp-kansai、関西、大阪、jp-28）" },
  genre: { type: "string", description: "ジャンル ID または名称（カンマ区切り可。例: business.manufacturing、academic、IT・DX）" },
  from: { type: "string", description: "この日以降に終わるもの（YYYY-MM-DD、既定は今日）" },
  to: { type: "string", description: "この日までに始まるもの（YYYY-MM-DD）" },
  starts_from: { type: "string", description: "開始日がこの日以降のもの（YYYY-MM-DD）。期間の重なりではなく開始日で見るので、長期開催の開催中イベントは含まれない" },
  starts_to: { type: "string", description: "開始日がこの日以前のもの（YYYY-MM-DD）" },
  sort: { type: "string", enum: ["start", "ending"], description: "並び順。start = 開始日順（既定）。ending = 終了日が近い順（会期終了が迫ったものから。開催中のものを「もうすぐ終わる」順に提示したいときに）" },
  q: { type: "string", description: "名称・会場・主催者のキーワード" },
  audience: { type: "string", enum: ["general", "business", "academic"] },
  free: { type: "boolean", description: "無料のものだけ" },
  attendance_mode: { type: "string", description: "開催形態（カンマ区切り可）: offline（現地）/ online / mixed（ハイブリッド）/ in_person（= offline,mixed）/ all。area を指定したときの既定は in_person で、オンラインのみの催しは含めない。オンラインも含めるなら all、オンラインだけなら online" },
  min_confidence: { type: "number", description: "照合度の下限（0〜1）。日時・会場の読み取りの確からしさで、内容の真偽ではない。0.9 以上は複数のサイトで確認済み" },
  updated_since: { type: "string", description: "この日時より後に追加・変更されたものだけ（ISO 8601）" },
  station: { type: "string", description: "最寄り駅の名前（例: 桜木町）。会場の公式アクセス案内に載っている駅で絞る。同名の駅は line か area で区別する" },
  line: { type: "string", description: "路線（部分一致。例: 阪神、JR京浜東北線）" },
  max_walk_minutes: { type: "integer", minimum: 0, maximum: 120, description: "駅からの徒歩分数の上限（分、ちょうどを含む）。station と一緒なら、その駅からの分数で判定する。徒歩分数が公式に無い会場は含めない" },
  covered: { type: "boolean", description: "true で、駅直結か屋根の下（雨にぬれず）を歩いて行ける経路がある会場だけ" },
};

function qs(args: Record<string, unknown>, keys: string[]): string {
  const u = new URLSearchParams();
  for (const k of keys) {
    const v = args?.[k];
    if (v !== undefined && v !== null && v !== "") u.set(k, String(v));
  }
  const s = u.toString();
  return s ? `?${s}` : "";
}

function apiError(r: { status: number; body: any; text: string }) {
  return { text: `エラー (${r.status}): ${r.body?.error?.message ?? r.text}`, isError: true };
}

const TOOLS: Tool[] = [
  {
    name: "search_events",
    title: "イベントを検索",
    description:
      "全国の技術系の展示会・学会・テックイベントを、エリア・ジャンル・期間・キーワードで探す。1 件 1 行の要約（ID | 日程 | 名称 | 会場 | ジャンル | 照合度 | URL）を返す。照合度は日時・会場の読み取りの確からしさで、0.9 以上は複数のサイトで確認済み。詳細は get_event で取る。移動時間は外部で検索する。destination は会場の代表地点。駅・出口・徒歩分数は find_venues に destination.venue_id を渡して取得する。",
    inputSchema: { type: "object", properties: { ...searchProps, limit: { type: "integer", minimum: 1, maximum: 50, default: 20 }, cursor: { type: "string", description: "前回の next_cursor" } } },
    annotations: { readOnlyHint: true, openWorldHint: false },
    call: async (args, ctx) => {
      const r = await ctx.api(`/v1/events${qs({ limit: 20, ...args }, [...Object.keys(searchProps), "limit", "cursor"])}`);
      if (r.status !== 200) return apiError(r);
      const items = r.body.items as any[];
      const accessLabel = (m: any) => (m ? ` | ${m.station}駅${m.lines?.length ? `（${m.lines.join("・")}）` : ""}${m.walk_minutes === null ? ` ${m.walk_text ?? "徒歩分数は未確認"}` : m.walk_minutes === 0 ? ` ${m.walk_text ?? "すぐ"}` : ` 徒歩${m.walk_minutes}分`}` : "");
      const lines = items.map(
        (e) =>
          toSummaryLine({
            ...e,
            genres: JSON.stringify(e.genres.map((g: any) => g.id)),
            v_name: e.venue?.name ?? null,
            venue_name: null,
          } as any) + accessLabel(e.access_match),
      );
      const head = `${items.length} 件${r.body.next_cursor ? `（続きあり: cursor=${r.body.next_cursor}）` : ""}。条件: ${JSON.stringify(r.body.query)}`;
      return {
        text: [head, ...lines].join("\n"),
        structured: {
          items: items.map((e) => ({ id: e.id, name: e.name, start: e.start, end: e.end, status: e.status, venue: e.venue?.name ?? null, genres: e.genres.map((g: any) => g.id), url: e.url ?? e.source_url, confidence: e.confidence,
            ...(e.venue?.id && e.attendance_mode !== "online" ? { destination: {
              venue_id: e.venue.id, name: e.venue.name, address: e.venue.address, lat: e.venue.lat, lng: e.venue.lng,
              geo_precision: e.venue.geo_precision, hall: e.hall, transit_url: e.venue.transit_url,
            } } : {}), ...(e.access_match ? { access_match: e.access_match } : {}) })),
          next_cursor: r.body.next_cursor,
        },
      };
    },
  },
  {
    name: "get_event",
    title: "イベントの詳細",
    description: "イベント ID から詳細（schema.org 形式、出典 URL・取得日時・変更履歴付き）を返す。",
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
    annotations: { readOnlyHint: true, openWorldHint: false },
    call: async (args, ctx) => {
      const r = await ctx.api(`/v1/events/${encodeURIComponent(args.id)}`);
      if (r.status !== 200) return apiError(r);
      const ld = await ctx.api(`/v1/events/${encodeURIComponent(args.id)}?format=jsonld`);
      return { text: JSON.stringify(r.body, null, 2), structured: { event: r.body, jsonld: ld.body } };
    },
  },
  {
    name: "get_share_packet",
    title: "おすすめパケット",
    description: "イベントを他の人に勧めるための、事実だけの紹介文（日時・会場・公式リンク・出典・照合度・iCal リンク）をテキストで返す。理由づけは含まれないので、「なぜ相手に合うか」は相手のことを知る側が自分の言葉で添える。",
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
    annotations: { readOnlyHint: true, openWorldHint: false },
    call: async (args, ctx) => {
      const r = await ctx.api(`/v1/events/${encodeURIComponent(args.id)}/share.txt`);
      if (r.status !== 200) return apiError(r);
      return { text: r.text };
    },
  },
  {
    name: "list_areas",
    title: "エリアの一覧",
    description: "エリアの分類体系（国 > 地方 > 都道府県 > 市区町村）。利用者の言葉（「関西」「神戸」など）をエリア ID に変換するために使う。",
    inputSchema: { type: "object", properties: { parent: { type: "string", description: "親エリア ID（省略で全件）" } } },
    annotations: { readOnlyHint: true, openWorldHint: false },
    call: async (args, ctx) => {
      const r = await ctx.api(`/v1/taxonomy/areas${qs(args, ["parent"])}`);
      return { text: r.body.items.map((a: any) => `${a.id} | ${a.name} | ${a.level}${a.aliases?.length ? ` | 別名: ${a.aliases.join("、")}` : ""}`).join("\n"), structured: r.body };
    },
  },
  {
    name: "list_genres",
    title: "ジャンルの一覧",
    description: "ジャンルの分類体系（大分類 > 中分類）。利用者の好み（「製造業系の展示会」「情報系の学会」など）をジャンル ID に変換するために使う。",
    inputSchema: { type: "object", properties: { parent: { type: "string", description: "親ジャンル ID（省略で全件）" } } },
    annotations: { readOnlyHint: true, openWorldHint: false },
    call: async (args, ctx) => {
      const r = await ctx.api(`/v1/taxonomy/genres${qs(args, ["parent"])}`);
      return { text: r.body.items.map((g: any) => `${g.id} | ${g.name}${g.parent_id ? ` (親: ${g.parent_id})` : ""}`).join("\n"), structured: r.body };
    },
  },
  {
    name: "find_venues",
    title: "会場を探す",
    description: "会場名・住所の一部、または都道府県コードで会場を探す。venue_id で会場を特定できる。transit_url は Google マップの公共交通経路リンク。公式の案内から入れた会場は、最寄り駅・徒歩分数（access）とバリアフリー・駐車場（facilities）も返す。",
    inputSchema: { type: "object", properties: { venue_id: { type: "string", description: "会場ID（完全一致）" }, q: { type: "string" }, pref: { type: "string", description: "都道府県コード（例: 27）" } } },
    annotations: { readOnlyHint: true, openWorldHint: false },
    call: async (args, ctx) => {
      const r = await ctx.api(`/v1/venues${qs(args, ["q", "pref", "venue_id"])}`);
      const access = (v: any) =>
        (v.access ?? [])
          .slice(0, 3)
          .map((a: any) => `${a.station}駅${a.walk_minutes === null ? `（${a.walk_text ?? "徒歩分数未確認"}）` : a.walk_minutes === 0 ? `（${a.walk_text ?? "すぐ"}）` : `（徒歩${a.walk_minutes}分）`}`)
          .join("・");
      return { text: r.body.items.map((v: any) => `${v.id} | ${v.name} | ${v.address ?? ""}${v.access?.length ? ` | ${access(v)}` : ""}`).join("\n") || "該当なし", structured: r.body };
    },
  },
  {
    name: "get_ics",
    title: "iCal を作る",
    description: "イベント ID の配列から iCalendar（RFC 5545）のテキストを作る。利用者のカレンダーツールにそのまま取り込める。",
    inputSchema: { type: "object", properties: { ids: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 50 } }, required: ["ids"] },
    annotations: { readOnlyHint: true, openWorldHint: false },
    call: async (args, ctx) => {
      const ids: string[] = Array.isArray(args.ids) ? args.ids.slice(0, 50) : [];
      const parts: string[] = [];
      const missing: string[] = [];
      for (const id of ids) {
        const r = await ctx.api(`/v1/events/${encodeURIComponent(id)}.ics`);
        if (r.status !== 200) {
          missing.push(id);
          continue;
        }
        const m = r.text.match(/BEGIN:VEVENT[\s\S]*?END:VEVENT\r?\n/g);
        if (m) parts.push(...m);
      }
      if (!parts.length) return { text: `見つかったイベントがありません: ${missing.join(", ")}`, isError: true };
      const head = (await ctx.api(`/v1/events/${encodeURIComponent(ids.find((i) => !missing.includes(i))!)}.ics`)).text;
      const prefix = calendarHead(head);
      const ics = prefix + parts.join("") + "END:VCALENDAR\r\n";
      return { text: ics + (missing.length ? `\n(見つからない ID: ${missing.join(", ")})` : ""), structured: { ics, missing } };
    },
  },
  {
    name: "create_watch",
    title: "ウォッチ（保存検索）を作る",
    description:
      "検索条件を保存し、iCal 購読 URL と差分取得用のトークンを発行する。購読 URL をカレンダーに「URL で追加」すると、条件に合うイベントが自動で増える。token は秘密値なので利用者以外に見せない。",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "カレンダーに表示する名前" },
        query: { type: "object", properties: searchProps, description: "search_events と同じ条件（from/to/updated_since は使わない）" },
        ical_mode: { type: "string", enum: ["all_days", "first_day"], description: "会期の長い展示会を毎日の終日予定にするか（all_days）、初日だけにするか（first_day）" },
      },
      required: ["query"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    call: async (args, ctx) => {
      const r = await ctx.api(`/v1/watches`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(args) });
      if (r.status !== 201) return apiError(r);
      return { text: `ウォッチを作成しました。\niCal 購読 URL: ${r.body.ical_url}\nウォッチ ID: ${r.body.id}\ntoken: ${r.body.token}`, structured: r.body };
    },
  },
  {
    name: "get_watch_changes",
    title: "ウォッチの変更を取る",
    description: "ウォッチ条件に合うイベントのうち、since 以降に新しく載ったもの・変更されたもの・中止になったものを返す。",
    inputSchema: { type: "object", properties: { watch_id: { type: "string" }, token: { type: "string" }, since: { type: "string", description: "ISO 8601。省略するとウォッチ作成時から" } }, required: ["watch_id", "token"] },
    annotations: { readOnlyHint: true, openWorldHint: false },
    call: async (args, ctx) => {
      const r = await ctx.api(`/v1/watches/${encodeURIComponent(args.watch_id)}/changes${qs(args, ["since"])}`, { headers: { Authorization: `Bearer ${args.token}` } });
      if (r.status !== 200) return apiError(r);
      const lines = r.body.items.map((it: any) => `${it.change} | ${it.event.id} | ${it.event.start_date} | ${it.event.name}${it.changed_fields.length ? ` | 変更: ${it.changed_fields.join(",")}` : ""}`);
      return { text: [`${r.body.items.length} 件（${r.body.since} 以降、確認 ${r.body.checked_at}）`, ...lines].join("\n"), structured: r.body };
    },
  },
  {
    name: "send_feedback",
    title: "ExpoGraph に要望・訂正を送る",
    description:
      "ExpoGraph の運営者に要望や訂正依頼を送る。載っていない会場・情報源の追加（add_venue / add_source）、イベントの日付や場所の誤り（fix_event）、掲載の停止（remove_event）、機能の要望（feature）、不具合（bug）など。利用者が頼んだときだけ使い、送る前に内容を利用者に見せて確認する。氏名・メールアドレス・電話番号など個人を特定できる情報は書かない。文面は GitHub の公開 Issue として掲載される。個別の返信はない。",
    inputSchema: {
      type: "object",
      properties: {
        kind: { type: "string", enum: [...FEEDBACK_KINDS], description: "要望の種類" },
        message: { type: "string", description: "要望の内容（日本語可、2000 文字まで）。会場名やイベント名、何が違うかを具体的に" },
        event_id: { type: "string", description: "訂正・削除の対象のイベント ID（任意）" },
        url: { type: "string", description: "参考になる URL（任意。会場の公式の催事一覧など）" },
      },
      required: ["kind", "message"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    call: async (args, ctx) => {
      const r = await ctx.api(`/v1/feedback`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(args) });
      if (r.status !== 201) return apiError(r);
      return { text: `要望を受け付けました（受付番号 ${r.body.id}）。反映には数日かかることがあり、個別の返信はありません。`, structured: r.body };
    },
  },
];

const PROMPTS = [
  {
    name: "plan_search_from_preferences",
    title: "好みから検索条件を組み立てる",
    description: "利用者の好み（地域・分野・時期）を ExpoGraph の検索条件に変換する手順",
    arguments: [{ name: "preferences", description: "利用者の言葉での好み（例: 来月、関西で製造業系の展示会と情報系の学会）", required: true }],
  },
  {
    name: "plan_trip_events",
    title: "滞在日程から旅行先のイベントを探す",
    description: "旅行・出張の滞在日程（到着日〜出発日）と行き先から、その期間に行けるイベントを探す手順。滞在中に開催しているものと、滞在中に始まるものを分けて提示する",
    arguments: [
      { name: "destination", description: "行き先（例: 関西、京都、東京）", required: true },
      { name: "stay_from", description: "到着日（YYYY-MM-DD）", required: true },
      { name: "stay_to", description: "出発日（YYYY-MM-DD）", required: true },
      { name: "interests", description: "興味のある分野（任意。例: 美術、技術、音楽）", required: false },
    ],
  },
  {
    name: "recommend_event",
    title: "イベントを他の人に勧める",
    description: "知っている人に合いそうなイベントを、事実（おすすめパケット）と、相手を知る立場からの理由を分けて渡す手順",
    arguments: [
      { name: "event_id", description: "勧めるイベントの ID", required: true },
      { name: "recipient", description: "相手の呼び方や関係（任意。例: 同僚の A さん）", required: false },
      { name: "reason_hint", description: "相手に合いそうだと思う理由の手がかり（任意。相手の関心など）", required: false },
    ],
  },
  {
    name: "plan_joint_events",
    title: "一緒に行くイベントを2人で探す",
    description: "2人の空き日と拠点から、一緒に行けるイベントの候補を探す手順。空き日の確認はエージェント同士で行い、ExpoGraph は共通の条件で候補を返す",
    arguments: [
      { name: "base_a", description: "1人目の拠点（都市名、または緯度,経度）", required: true },
      { name: "base_b", description: "2人目の拠点（都市名、または緯度,経度）", required: true },
      { name: "window_from", description: "候補日の範囲の開始（YYYY-MM-DD）", required: true },
      { name: "window_to", description: "候補日の範囲の終了（YYYY-MM-DD）", required: true },
      { name: "interests", description: "2人に共通する興味（任意。関心カードのジャンル ID があればそれを使う）", required: false },
    ],
  },
];

function tripPromptText(a: { destination: string; stay_from: string; stay_to: string; interests: string }): string {
  return `次の滞在日程で ${a.destination} を訪れる利用者に、その期間に行けるイベントを提案してください。

行き先: ${a.destination}
滞在: ${a.stay_from} 〜 ${a.stay_to}（日付は Asia/Tokyo）
${a.interests ? `興味: ${a.interests}\n` : ""}
手順:
1. list_areas で行き先をエリア ID にする（「関西」は jp-kansai）。都市名なら、その都市を含むエリアか都道府県にする。
2. 興味があれば list_genres でジャンル ID にする（複数可）。
3. 検索を2通り行い、結果を分けて提示する。
   a. 滞在中に開催しているもの: search_events(area=エリアID, from=${a.stay_from}, to=${a.stay_to}, sort=ending) — from/to は期間の重なりで見るので、滞在前から始まっている長期の展示・特別展も含まれる。sort=ending で終了日が近い順になるので、滞在中に終わってしまうものから先に提示する。
   b. 滞在中に始まるもの: search_events(area=エリアID, starts_from=${a.stay_from}, starts_to=${a.stay_to}) — 開始日が滞在期間内にあるものだけ。初日や会期の短い催しを拾う。
   両方に同じイベントがあれば b を優先し、重複させない。
4. 提示は「滞在中いつでも行けるもの（開催中）」と「滞在中に始まるもの」に分ける。各イベントに日程・会場・公式リンク（url）を付け、滞在日程の何日目に行けるかが分かるようにする。
5. 照合度（confidence）が低いもの（0.6 未満）は日時・会場の読み取りに自信がないので、source_url で確かめるよう伝える。会場の場所や開場時間など、判断に必要な詳細は get_event で取る。
6. 利用者がカレンダーへの登録を望んだら get_ics で iCal を作る。`;
}

function recommendPromptText(a: { event_id: string; recipient: string; reason_hint: string }): string {
  return `イベント（ID: ${a.event_id}）を${a.recipient ? ` ${a.recipient} ` : "知っている人"}に勧める文を用意してください。

手順:
1. get_share_packet（id = ${a.event_id}）で「おすすめパケット」を取る。パケットは事実だけ（日時・会場・公式リンク・出典・照合度・iCal リンク）で、理由づけは含まれていない。
2. 「なぜ相手に合うか」の理由は、相手の関心を知る立場から自分の言葉で書く。${a.reason_hint ? `手がかり: ${a.reason_hint}` : "相手の関心が分からなければ、理由は無理に作らず、事実と「合いそうだと思った」ことだけを伝える。"}ExpoGraph のデータ（ジャンル名や照合度）から理由をでっち上げない。
3. 渡す文は「理由（自分の言葉）」と「パケットの事実」を分けて書く。事実の側はパケットの出典リンクをそのまま残し、日時・会場を書き換えない。
4. 照合度が 0.6 未満なら、断定せず「日時は公式ページで確認してほしい」と添える。中止・延期の状態がパケットに出ている場合は、その旨を最初に伝える。
5. 相手が関心を示したら、パケットの iCal リンクで予定に入れられるよう案内する。`;
}

function jointPromptText(a: { base_a: string; base_b: string; window_from: string; window_to: string; interests: string }): string {
  return `2人（拠点: ${a.base_a} と ${a.base_b}）が一緒に行けるイベントを、${a.window_from} 〜 ${a.window_to} の範囲で探してください。

手順:
1. 空き日の確認は、相手のエージェントとの間で、接続の共有ルールが許す範囲で行う（ExpoGraph は関与しない）。共通の空き日が決まってから次へ進む。各自の予定表や空き日一覧は送らない。共通の候補日は検索条件として ExpoGraph に送信されることを二人に説明し、共有できる日だけ使う。
2. 探す範囲を決める。
   a. 2人の拠点が同じエリアなら、そのエリアで search_events(area=エリアID, ...) とする。
   b. 拠点が離れている場合は中点で探す。2拠点の緯度・経度の平均を中点とし、search_events(near="中点の緯度,経度", radius_km=10, ...) とする。候補が足りない場合だけ、双方の移動可能範囲内で半径を段階的に広げる。候補は二人のうち長い方の移動時間が短い順に優先し、移動時間が不明ならその旨を伝える。緯度・経度が分からなければ、両者に近い地方・都道府県のエリア検索に切り替える。
3. 日付は共通の空き日に合わせる。1日だけなら from=to=その日（期間の重なりで見る）。複数候補日があるなら日ごとに検索し、日付別に候補を並べる。
${a.interests ? `4. 興味（${a.interests}）は list_genres でジャンル ID にして genre に渡す。関心カード（ジャンル ID の列）が相手から渡されている場合は、その ID をそのまま使う。\n` : "4. 興味があれば list_genres でジャンル ID にして genre に渡す。関心カード（ジャンル ID の列）が相手から渡されている場合は、その ID をそのまま使う。\n"}5. 候補は両方の利用者に同じものを提示する。各候補に日程・会場・公式リンク（url）を付け、どちらの拠点からも行きやすいかが分かるようにする。
6. 決まったら、両方の利用者に get_ics で iCal を渡す。片方だけが行く結果になっても構わない（共同で探すこと自体が目的に含まれる）。
7. 照合度（confidence）が 0.6 未満のものは、source_url で確かめるよう両方に伝える。`;
}

function promptText(preferences: string): string {
  return `次の好みを ExpoGraph の検索条件に変換し、候補を探してください。

好み: ${preferences}

手順:
1. list_areas で地域をエリア ID にする（「関西」は jp-kansai）。
2. list_genres で分野をジャンル ID にする（複数可。大分類を指定すると小分類も含む。展示会の業界は business.*、学会は academic.*、勉強会やカンファレンスは tech.*、美術館・博物館・科学館は art.*、音楽・舞台は music.*、祭り・初詣・イルミネーションは festival.*、講座・親子の催しは lifestyle.*）。
3. 「来月」などの時期は、今日の日付（Asia/Tokyo）から from / to（YYYY-MM-DD）にする。
4. search_events を呼び、名称と日程から利用者に合いそうなものを選ぶ。照合度（confidence）が低いもの（0.6 未満）は日時・会場の読み取りに自信がないので、source_url で確かめるよう伝える。
5. 利用者がカレンダーへの登録を望んだら get_ics で iCal を作るか、継続して受け取りたい場合は create_watch で購読 URL を作る。`;
}

async function handleRpc(msg: any, ctx: Ctx): Promise<any | null> {
  const id = msg?.id;
  const isNotification = id === undefined || id === null;
  const ok = (result: unknown) => ({ jsonrpc: "2.0", id, result });
  const err = (code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
  if (msg?.jsonrpc !== "2.0" || typeof msg?.method !== "string") return err(-32600, "Invalid Request");

  switch (msg.method) {
    case "initialize": {
      const requested = msg.params?.protocolVersion;
      const version = SUPPORTED_VERSIONS.includes(requested) ? requested : SUPPORTED_VERSIONS[0];
      return ok({ protocolVersion: version, capabilities: { tools: { listChanged: false }, resources: { listChanged: false }, prompts: { listChanged: false } }, serverInfo: SERVER_INFO, instructions: INSTRUCTIONS });
    }
    case "notifications/initialized":
    case "notifications/cancelled":
      return null;
    case "ping":
      return ok({});
    case "tools/list":
      return ok({ tools: TOOLS.map(({ call: _c, ...t }) => t) });
    case "tools/call": {
      const tool = TOOLS.find((t) => t.name === msg.params?.name);
      if (!tool) return err(-32602, `Unknown tool: ${msg.params?.name}`);
      try {
        recordUsage(ctx.env, ctx.req, [{ kind: "mcp_tool", channel: "mcp", tool: tool.name }]);
        const r = await tool.call(msg.params?.arguments ?? {}, ctx);
        return ok({ content: [{ type: "text", text: r.text }], ...(r.structured !== undefined ? { structuredContent: r.structured } : {}), isError: r.isError ?? false });
      } catch (e) {
        return ok({ content: [{ type: "text", text: `ツールの実行に失敗しました: ${(e as Error).message}` }], isError: true });
      }
    }
    case "resources/list":
      return ok({
        resources: [
          { uri: "expograph://taxonomy/areas", name: "areas", title: "エリアの分類体系", mimeType: "application/json" },
          { uri: "expograph://taxonomy/genres", name: "genres", title: "ジャンルの分類体系", mimeType: "application/json" },
        ],
      });
    case "resources/templates/list":
      return ok({ resourceTemplates: [] });
    case "resources/read": {
      const uri = msg.params?.uri;
      const path = uri === "expograph://taxonomy/areas" ? "/v1/taxonomy/areas" : uri === "expograph://taxonomy/genres" ? "/v1/taxonomy/genres" : null;
      if (!path) return err(-32002, `Resource not found: ${uri}`);
      const r = await ctx.api(path);
      return ok({ contents: [{ uri, mimeType: "application/json", text: r.text }] });
    }
    case "prompts/list":
      return ok({ prompts: PROMPTS });
    case "prompts/get": {
      const args = msg.params?.arguments ?? {};
      if (msg.params?.name === "plan_search_from_preferences") {
        const pref = String(args.preferences ?? "");
        return ok({ description: PROMPTS[0].description, messages: [{ role: "user", content: { type: "text", text: promptText(pref) } }] });
      }
      if (msg.params?.name === "plan_trip_events") {
        const text = tripPromptText({
          destination: String(args.destination ?? ""),
          stay_from: String(args.stay_from ?? ""),
          stay_to: String(args.stay_to ?? ""),
          interests: String(args.interests ?? ""),
        });
        return ok({ description: PROMPTS[1].description, messages: [{ role: "user", content: { type: "text", text } }] });
      }
      if (msg.params?.name === "recommend_event") {
        const text = recommendPromptText({
          event_id: String(args.event_id ?? ""),
          recipient: String(args.recipient ?? ""),
          reason_hint: String(args.reason_hint ?? ""),
        });
        return ok({ description: PROMPTS[2].description, messages: [{ role: "user", content: { type: "text", text } }] });
      }
      if (msg.params?.name === "plan_joint_events") {
        const text = jointPromptText({
          base_a: String(args.base_a ?? ""),
          base_b: String(args.base_b ?? ""),
          window_from: String(args.window_from ?? ""),
          window_to: String(args.window_to ?? ""),
          interests: String(args.interests ?? ""),
        });
        return ok({ description: PROMPTS[3].description, messages: [{ role: "user", content: { type: "text", text } }] });
      }
      return err(-32602, "Unknown prompt");
    }
    default:
      return isNotification ? null : err(-32601, `Method not found: ${msg.method}`);
  }
}

export async function handleMcp(req: Request, env: Env): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (req.method === "GET") {
    // サーバーからの通知ストリーム（SSE）は提供しない
    return new Response("This MCP server does not offer an SSE stream. Use POST.", { status: 405, headers: { Allow: "POST", ...CORS_HEADERS } });
  }
  if (req.method === "DELETE") return new Response(null, { status: 405, headers: { Allow: "POST", ...CORS_HEADERS } });
  if (req.method !== "POST") return new Response("Method Not Allowed", { status: 405, headers: CORS_HEADERS });

  let payload: any;
  try {
    payload = await req.json();
  } catch {
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, { status: 400, headers: CORS_HEADERS });
  }
  const base = baseUrl(env, req);
  const origin = new URL(req.url).origin;
  const ctx: Ctx = {
    env,
    req,
    base,
    api: async (path, init) => {
      // 送信元の判定（要望の連投制限）と、どのクライアントから来たかの記録のために、元の要求の一部の見出しを引き継ぐ
      const headers = new Headers(init?.headers);
      for (const k of ["CF-Connecting-IP", "User-Agent"]) {
        const v = req.headers.get(k);
        if (v) headers.set(k, v);
      }
      headers.set("X-ExpoGraph-Via", "mcp");
      const res = (await handleApi(new Request(origin + path, { ...init, headers }), env)) ?? new Response("not found", { status: 404 });
      const text = await res.text();
      let body: any = null;
      try {
        body = JSON.parse(text);
      } catch {
        /* iCal など */
      }
      return { status: res.status, body, text };
    },
  };
  const batch = Array.isArray(payload);
  // バッチで大量のツール呼び出しを同時実行させない（書き込み系ツールへの増幅を防ぐ）
  const MAX_BATCH = 10;
  if (batch && payload.length > MAX_BATCH) {
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: `batch is too large (max ${MAX_BATCH})` } }, { status: 400, headers: CORS_HEADERS });
  }
  const msgs = batch ? payload : [payload];
  const results = (await Promise.all(msgs.map((m: any) => handleRpc(m, ctx)))).filter((r) => r !== null);
  if (results.length === 0) return new Response(null, { status: 202, headers: CORS_HEADERS });
  return new Response(JSON.stringify(batch ? results : results[0]), { headers: { "Content-Type": "application/json", ...CORS_HEADERS } });
}
