// 巡回の失敗の切り分けと、収集先の自動更新の判断。
// 取得できなかった理由を、一時的なもの（サーバーの不調・メンテナンス・接続の失敗）と、
// 恒久的な変化（ページが無い・拒否・移転・構造の変化）に分けて残す。
// 収集先の URL は、同じサイトの中で、新しい先から催しが取れて、前回と同じ催しが見つかるときだけ自動で書き換える。
// 別のサイトへの転送・トップページへの転送・催しが減る転送は、誤った先を巡回しかねないので人の確認に回す。
import type { HttpStatusErrorLike } from "./source-status-types";

export type FailureKind = "temporary" | "maintenance" | "network" | "gone" | "blocked" | "client_error" | "other";

/** 一時的な失敗（そのまま読み直し続ける）。7 日以上続いたら人の確認に回す */
export const TEMPORARY_KINDS: ReadonlySet<FailureKind> = new Set(["temporary", "maintenance", "network"]);
/** 一時的な失敗が何日続いたら人の確認に回すか */
export const LONG_OUTAGE_DAYS = 7;

/** メンテナンス中の表示（503 のときや、200 で中身が案内だけのとき）として扱う例外 */
export class MaintenanceError extends Error {
  constructor() {
    super("メンテナンス中の表示（一時的な停止として扱う）");
  }
}

export function classifyFailure(e: unknown): FailureKind {
  if (e instanceof MaintenanceError) return "maintenance";
  const status = (e as HttpStatusErrorLike)?.status;
  if (typeof status === "number" && status > 0) {
    if (status === 401 || status === 403 || status === 451) return "blocked";
    if (status === 404 || status === 410) return "gone";
    if (status === 408 || status === 425 || status === 429 || status >= 500) return "temporary";
    if (status >= 400) return "client_error";
  }
  const msg = String((e as Error)?.message ?? e);
  if (/fetch failed|network|connection|socket|timed? ?out|ECONN|ENOTFOUND|EAI_AGAIN|UND_ERR|aborted|^HTTP 0\b/i.test(msg) || (e as Error)?.name === "TypeError") return "network";
  return "other";
}

/**
 * メンテナンス中・一時停止の案内ページか。本文の中で「メンテナンス」に触れるだけのお知らせ一覧を誤って拾わないよう、
 * 題名にあるときか、本文がごく短いときだけにする
 */
export function looksLikeMaintenance(html: string): boolean {
  const re = /メンテナンス(中|作業|のため|を実施)|システム(停止|メンテナンス)|一時(的に)?(停止|休止|ご利用いただけません)|ただいま(アクセスが集中|混み合|メンテナンス)|under maintenance|maintenance mode|temporarily unavailable|service unavailable/i;
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "";
  if (re.test(title)) return true;
  const text = html
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text.length < 1500 && re.test(text);
}

/** 同じサイトか（http→https と www の有無の違いは同じとみなす） */
export function sameSite(a: string, b: string): boolean {
  try {
    const h = (u: string) => new URL(u).hostname.toLowerCase().replace(/^www\./, "");
    return h(a) === h(b);
  } catch {
    return false;
  }
}

/** サイトのトップ（パスが / か、index.html などだけ） */
export function isTopPage(u: string): boolean {
  try {
    const p = new URL(u).pathname.replace(/\/(index\.(html?|php|aspx?))?$/i, "/");
    return p === "/" || p === "";
  } catch {
    return false;
  }
}

export interface MoveJudgement {
  /** 自動で書き換えてよい */
  apply: boolean;
  /** 人の確認に回す理由（apply のときは undefined） */
  review?: "moved_other_site" | "moved_to_top" | "moved_few_events";
  evidence: string;
}

/**
 * 移転先を自動で採るかどうか。
 * 一覧の変更には直近と今回の双方の半数以上、最低2件の一致を求める。
 */
export function judgeMove(oldUrl: string, newUrl: string, count: number, lastCount: number | null, overlap: number): MoveJudgement {
  const evidence = `件数 ${count}（前回 ${lastCount ?? "記録なし"}）、前回と同じ催し ${overlap} 件`;
  if (!sameSite(oldUrl, newUrl) || (oldUrl.startsWith("https:") && !newUrl.startsWith("https:"))) return { apply: false, review: "moved_other_site", evidence };
  // http→https・www の付け外し・末尾の / だけの違いは同じページとみなし、催しが取れれば採る
  const bare = (u: string) => u.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "");
  if (bare(oldUrl) === bare(newUrl)) return count >= 1 ? { apply: true, evidence } : { apply: false, review: "moved_few_events", evidence };
  if (isTopPage(newUrl) && !isTopPage(oldUrl)) return { apply: false, review: "moved_to_top", evidence };
  const enough = count >= 1 && (lastCount === null || lastCount < 5 || count * 2 >= lastCount);
  const known = !!lastCount && overlap >= 2 && overlap * 2 >= Math.max(count, lastCount);
  if (!enough || !known) return { apply: false, review: "moved_few_events", evidence };
  return { apply: true, evidence };
}

const LIST_WORDS = /イベント|催し|催事|行事|展示会|見本市|カレンダー|スケジュール|開催予定|event|calendar|schedule/i;

/**
 * 404 になった一覧の代わりの候補を、同じサイトのトップページのリンクから探す（多くて limit 件）。
 * リンクの文字か URL に一覧らしい語があるもの。元の URL の最後の区切りと同じ語を含むものを先にする
 */
export function listCandidates(topHtml: string, topUrl: string, oldUrl: string, limit = 3): string[] {
  const seen = new Set<string>();
  const out: { url: string; score: number }[] = [];
  const lastSeg = (() => {
    try {
      return new URL(oldUrl).pathname.split("/").filter(Boolean).pop()?.replace(/\.(html?|php|aspx?)$/i, "").toLowerCase() ?? "";
    } catch {
      return "";
    }
  })();
  for (const m of topHtml.matchAll(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    let abs: string;
    try {
      abs = new URL(m[1], topUrl).toString();
    } catch {
      continue;
    }
    if (!/^https?:/.test(abs) || !sameSite(abs, oldUrl) || abs === oldUrl || isTopPage(abs) || seen.has(abs)) continue;
    const text = m[2].replace(/<[^>]+>/g, "").trim();
    if (!LIST_WORDS.test(text) && !LIST_WORDS.test(new URL(abs).pathname)) continue;
    seen.add(abs);
    out.push({ url: abs, score: lastSeg && abs.toLowerCase().includes(lastSeg) ? 1 : 0 });
  }
  return out
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((c) => c.url);
}
