// LLM（Workers AI）で、描画したページの文字から催事を読む試作。
// 規則（セレクタ）で読めないページ用。要素の class に意味が無い（マリンメッセ福岡の「sd appear」など）、日程の書き方がまちまち、など。
// ここは指示文・出力の形・出力の検証だけを持ち、モデルの呼び出しは呼ぶ側（scripts/llm-proto/run.ts、将来は巡回）が行う。
// LLM の出力はそのまま正としない。形と日付を確かめて RawEvent に写し、会場の照合・分類・重複判定は既存の normalizeEvent に任せる。
import type { RawEvent } from "../types";
import { cleanText } from "../../lib/text";

/** 1 件の出力の形。Workers AI の JSON Mode（response_format: json_schema）にそのまま渡す */
export const EVENT_SCHEMA = {
  type: "object",
  properties: {
    events: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string", description: "催事名。ページの表記のまま" },
          start_date: { type: "string", description: "開始日 YYYY-MM-DD" },
          end_date: { type: "string", description: "終了日 YYYY-MM-DD。1 日だけなら start_date と同じ" },
          date_text: { type: "string", description: "日程の原文" },
          venue_text: { type: ["string", "null"], description: "会場・館の表記（無ければ null）" },
          organizer: { type: ["string", "null"], description: "主催者名（電話番号などは除く。無ければ null）" },
          category: { type: ["string", "null"], description: "ページの分類の表示（展示会等・コンサート など）" },
          audience: { type: ["string", "null"], description: "対象の表示（一般・関係者 など）" },
        },
        required: ["name", "start_date", "end_date", "date_text"],
      },
    },
  },
  required: ["events"],
} as const;

export interface LlmEvent {
  name: string;
  start_date: string;
  end_date: string;
  date_text?: string;
  venue_text?: string | null;
  organizer?: string | null;
  category?: string | null;
  audience?: string | null;
}

export interface PromptContext {
  /** 年を補う基準日（YYYY-MM-DD、日本時間） */
  refDate: string;
  /** 会場名（「マリンメッセ福岡A館」など）。ページがどの会場の一覧かを伝える */
  venueName: string;
}

const WEEKDAYS = "日月火水木金土";

/** 基準日の曜日（「2026-12-26（土）」）。年の無い日付の年を曜日で確かめさせるために渡す */
function withWeekday(ymd: string): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  return `${ymd}（${WEEKDAYS[d.getUTCDay()]}）`;
}

/** システムとユーザーの指示文。出力は JSON だけにさせる */
export function buildMessages(pageText: string, ctx: PromptContext): { role: "system" | "user"; content: string }[] {
  const system = [
    "あなたは会場の催事一覧ページから、催事を JSON に書き出す係です。",
    "ページに書いてあることだけを書き出し、推測で項目を足さないでください。",
    "出力は {\"events\": [...]} の JSON だけにしてください。説明の文は書かないでください。",
    "",
    "規則:",
    "- 1 つの催事は 1 件にまとめる。複数の日に公演がある催事は、最初の日を start_date、最後の日を end_date にする（終了日を落とさない）",
    "- 年の書いていない日付（「1.9(土)」など）は、基準日以降で最も近い年にする。曜日が書いてあれば、その曜日と合う年を選ぶ",
    "- 年の書いてある日付（「2028.1.29」）はその年にする",
    "- 「1022(金)」のように区切りが抜けた日付は、曜日と合う月日（10 月 22 日）として読む",
    "- 主催者は名前だけを書き、電話番号・受付時間・お問い合わせ先は書かない",
    "- ナビゲーション・お知らせ・ボタンの文字（「さらに10件を読み込む」など）は催事ではない",
  ].join("\n");
  const user = [
    `会場: ${ctx.venueName}`,
    `基準日: ${withWeekday(ctx.refDate)}`,
    "",
    "ページの文字:",
    "<<<",
    trimPageText(pageText),
    ">>>",
  ].join("\n");
  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}

/**
 * ページの文字から、催事の一覧の前後にある飾り（言語の切り替え・メニュー・フッター）を落とす。
 * 入力のトークンを減らすため。目印が見つからなければそのまま返す
 */
export function trimPageText(text: string): string {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  // 月の切り替え（「全て」「12月」…「9月以降」）の後から一覧が始まる。見つからなければ先頭から
  const monthTab = lines.findIndex((l) => /^\d{1,2}月以降$/.test(l));
  const start = monthTab >= 0 ? monthTab + 1 : 0;
  // 「さらに◯件を読み込む」やページ送りの記号で一覧が終わる
  let end = lines.findIndex((l, i) => i > start && /^(さらに\d+件を読み込む|keyboard_backspace)$/.test(l));
  if (end < 0) end = lines.length;
  return lines.slice(start, end).filter((l) => l !== "launch").join("\n");
}

/** モデルの返事から JSON を取り出す。前後の説明や ```json の囲み、<think>…</think>（推論するモデル）を除く */
export function parseModelJson(raw: unknown): unknown {
  if (raw && typeof raw === "object") return raw;
  if (typeof raw !== "string") return null;
  let s = raw.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) s = fence[1];
  const first = s.indexOf("{");
  const last = s.lastIndexOf("}");
  if (first < 0 || last <= first) return null;
  try {
    return JSON.parse(s.slice(first, last + 1));
  } catch {
    return null;
  }
}

export interface ValidationResult {
  events: RawEvent[];
  /** 採らなかった項目と理由（計測の記録用） */
  rejected: { item: unknown; reason: string }[];
}

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const isValidDate = (s: string) => YMD.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const addDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
const str = (v: unknown) => (typeof v === "string" ? cleanText(v) : "");

/**
 * 出力を確かめて RawEvent に写す。次のものは採らない:
 *   - 名前が無い・2 文字未満
 *   - 日付が YYYY-MM-DD でない、実在しない、終了日が開始日より前、終了日が欠けている
 *   - 基準日より 60 日以上前に終わったもの、2 年以上先に始まるもの（年の取り違え）
 *   - 同じ名前・同じ開始日の重複
 */
export function validateEvents(parsed: unknown, ctx: { refDate: string; sourceUrl: string }): ValidationResult {
  const out: ValidationResult = { events: [], rejected: [] };
  const items = (parsed as { events?: unknown })?.events;
  if (!Array.isArray(items)) {
    out.rejected.push({ item: parsed, reason: "events の配列が無い" });
    return out;
  }
  const seen = new Set<string>();
  const earliest = addDays(ctx.refDate, -60);
  const latest = addDays(ctx.refDate, 730);
  for (const it of items) {
    const name = str((it as LlmEvent)?.name);
    const start = str((it as LlmEvent)?.start_date);
    const end = str((it as LlmEvent)?.end_date);
    let reason = "";
    if (name.length < 2) reason = "名前が無い";
    else if (!isValidDate(start)) reason = "開始日が不正";
    else if (!end) reason = "終了日が無い";
    else if (!isValidDate(end)) reason = "終了日が不正";
    else if (end < start) reason = "終了日が開始日より前";
    else if (end < earliest) reason = "60 日以上前に終わっている";
    else if (start > latest) reason = "2 年以上先";
    if (reason) {
      out.rejected.push({ item: it, reason });
      continue;
    }
    const key = `${name}|${start}`;
    if (seen.has(key)) {
      out.rejected.push({ item: it, reason: "重複" });
      continue;
    }
    seen.add(key);
    const e = it as LlmEvent;
    const ev: RawEvent = { name, start, end, dateText: str(e.date_text) || undefined, sourceUrl: ctx.sourceUrl, extractor: "llm" };
    const venue = str(e.venue_text);
    if (venue) ev.venueName = venue.slice(0, 100);
    const org = str(e.organizer);
    if (org) ev.organizerName = org.slice(0, 100);
    const hints = [str(e.category), str(e.audience)].filter(Boolean);
    if (hints.length) ev.hints = hints;
    out.events.push(ev);
  }
  return out;
}

/** Workers AI の料金表（Neurons / 100 万トークン、公式の料金ページ 2026-12-23 更新） */
export const NEURONS_PER_M: Record<string, { input: number; output: number; jsonMode: boolean }> = {
  "@cf/meta/llama-3.1-8b-instruct": { input: 25608, output: 75147, jsonMode: true },
  "@cf/meta/llama-3.1-8b-instruct-fp8-fast": { input: 4119, output: 34868, jsonMode: false },
  "@cf/qwen/qwen3-30b-a3b-fp8": { input: 4625, output: 30475, jsonMode: false },
  "@cf/meta/llama-3.3-70b-instruct-fp8-fast": { input: 26668, output: 204805, jsonMode: true },
};

export function neuronsFor(model: string, inputTokens: number, outputTokens: number): number | null {
  const p = NEURONS_PER_M[model];
  if (!p) return null;
  return (inputTokens * p.input + outputTokens * p.output) / 1_000_000;
}
