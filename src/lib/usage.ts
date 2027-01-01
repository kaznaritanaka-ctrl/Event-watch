// 利用統計（個人を特定しない集計）。Cloudflare Workers Analytics Engine に書く。
//
// 記録するもの: どの経路（REST API・MCP・Web・iCal）で、どんな条件（キーワード・ジャンル・府県など）で検索され、
// どのイベントが取得・閲覧・カレンダー登録されたか。クライアントは「Claude」「ブラウザ」などの大まかな種類だけを残す。
// 記録しないもの: IP アドレス、User-Agent の原文、Cookie や端末の識別子、アカウント。
// 検索キーワードは正規化し、メールアドレス・URL・長い数字の並び（電話番号など）を伏せてから 60 文字までに切る。
//
// データポイントの並び（クエリを書くときの対応表）
//   index1 : kind
//   blob1  : kind      search / hit / event_view / event_share / calendar_add / calendar_request / ical_feed / mcp_tool / page_view
//   blob2  : channel   api / mcp / web / ical / txt
//   blob3  : client    claude / chatgpt / cursor / vscode / other_ai / browser / bot / script / self / other
//   blob4  : q         正規化した検索キーワード
//   blob5  : genre
//   blob6  : place     pref / area / near のいずれか（例 "pref:13"）
//   blob7  : venue_id
//   blob8  : event_id
//   blob9  : tool      MCP のツール名。page_view ではページの種類（region / month / month_txt / month_csv / llms）
//   double1: 件数（検索結果の件数など）
//   double2: 1（数え上げ用）
import type { Env } from "../env";

export type UsageKind = "search" | "hit" | "event_view" | "event_share" | "calendar_add" | "calendar_request" | "ical_feed" | "mcp_tool" | "page_view";
export type Channel = "api" | "mcp" | "web" | "ical" | "txt";

export interface UsagePoint {
  kind: UsageKind;
  channel: Channel;
  q?: string | null;
  genre?: string | null;
  place?: string | null;
  venueId?: string | null;
  eventId?: string | null;
  tool?: string | null;
  count?: number;
}

/** 1 回の要求で書くデータポイントの上限（Analytics Engine の上限 250 より十分小さく） */
const MAX_POINTS = 25;

export function clientFamily(ua: string | null | undefined): string {
  const s = (ua ?? "").toLowerCase();
  if (!s) return "other";
  // 自前の巡回・試験（ExpoGraphBot など）。利用の数から外せるように分ける
  if (/expograph/.test(s)) return "self";
  if (/claude|anthropic/.test(s)) return "claude";
  if (/chatgpt|openai/.test(s)) return "chatgpt";
  if (/cursor/.test(s)) return "cursor";
  if (/vscode|visual studio code|copilot/.test(s)) return "vscode";
  if (/gemini|perplexity|mcp|langchain|llamaindex|agent/.test(s)) return "other_ai";
  if (/bot|crawler|spider|slurp|facebookexternalhit|preview/.test(s)) return "bot";
  if (/curl|wget|python|node|axios|go-http|java\/|okhttp|httpie|postman|deno|bun/.test(s)) return "script";
  if (/mozilla|applewebkit|gecko/.test(s)) return "browser";
  return "other";
}

/** 検索キーワードを集計向けに整える。個人に結びつきやすい部分は伏せる */
export function sanitizeQuery(q: string | null | undefined): string {
  if (!q) return "";
  return q
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "[email]")
    .replace(/https?:\/\/\S+/g, "[url]")
    .replace(/\d[\d\s-]{6,}\d/g, "[num]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
}

export function channelOf(req: Request, fallback: Channel): Channel {
  return req.headers.get("X-ExpoGraph-Via") === "mcp" ? "mcp" : fallback;
}

export function placeOf(p: { pref?: string | null; area?: string | null; near?: string | null }): string {
  if (p.pref) return `pref:${p.pref}`.slice(0, 40);
  if (p.area) return `area:${p.area}`.slice(0, 40);
  if (p.near) return "near";
  return "";
}

/** 書き込みの失敗で本来の応答を壊さない。バインディングが無い環境（テスト・手元）では何もしない */
export function recordUsage(env: Env, req: Request, points: UsagePoint[]): void {
  const ds = env.USAGE;
  if (!ds || !points.length) return;
  const client = clientFamily(req.headers.get("User-Agent"));
  for (const pt of points.slice(0, MAX_POINTS)) {
    try {
      ds.writeDataPoint({
        indexes: [pt.kind],
        blobs: [
          pt.kind,
          pt.channel,
          client,
          sanitizeQuery(pt.q),
          (pt.genre ?? "").slice(0, 40),
          (pt.place ?? "").slice(0, 40),
          (pt.venueId ?? "").slice(0, 60),
          (pt.eventId ?? "").slice(0, 60),
          (pt.tool ?? "").slice(0, 40),
        ],
        doubles: [pt.count ?? 0, 1],
      });
    } catch (e) {
      console.warn("usage: writeDataPoint failed", (e as Error).message);
    }
  }
}
