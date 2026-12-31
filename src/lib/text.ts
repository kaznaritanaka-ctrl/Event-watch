// 名称の正規化と類似度。
export function nfkc(s: string): string {
  return s.normalize("NFKC");
}

const NAMED_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/**
 * HTML の文字参照（&amp; や &#8217; など）を文字に戻す。
 * 名前を HTML の属性や JSON-LD から読むと符号化されたまま残ることがあり、「AAA LIVE &amp; TALK」のように表示されていた。
 * 「&amp;#8217;」のように二重に符号化されたものも戻すため、2 回まで繰り返す。知らない名前の参照はそのまま残す。
 */
export function decodeEntities(s: string): string {
  for (let i = 0; i < 2 && s.includes("&"); i++) {
    const next = s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,6});/gi, (m, e: string) => {
      if (e[0] !== "#") return NAMED_ENTITIES[e.toLowerCase()] ?? m;
      const cp = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1));
      if (!Number.isFinite(cp) || cp < 0x20 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return m;
      return String.fromCodePoint(cp);
    });
    if (next === s) break;
    s = next;
  }
  return s;
}

export function cleanText(s: string | null | undefined): string {
  if (!s) return "";
  return nfkc(decodeEntities(s)).replace(/[​-‍﻿]/g, "").replace(/\s+/g, " ").trim();
}

/**
 * 重複判定用の正規化名。
 * 「第◯回」「20XX」「【告知】」などの告知文言・回次・年を除き、記号と空白を落として小文字にする。
 */
export function normalizeName(name: string): string {
  let s = nfkc(name).toLowerCase();
  s = s.replace(/【[^】]*】|\[[^\]]*\]|〈[^〉]*〉|《[^》]*》/g, " ");
  s = s.replace(/第\s*\d+\s*回/g, " ");
  s = s.replace(/(19|20)\d{2}\s*年?(度)?/g, " ");
  s = s.replace(/(令和|平成)\s*\d+\s*年(度)?/g, " ");
  s = s.replace(/\b\d+(st|nd|rd|th)\b/g, " ");
  s = s.replace(/(開催決定|開催のお知らせ|のお知らせ|開催中|終了しました|中止|延期)/g, " ");
  s = s.replace(/[\s\p{P}\p{S}]+/gu, "");
  return s;
}

function bigrams(s: string): Map<string, number> {
  const m = new Map<string, number>();
  if (s.length < 2) {
    if (s) m.set(s, 1);
    return m;
  }
  for (let i = 0; i < s.length - 1; i++) {
    const g = s.slice(i, i + 2);
    m.set(g, (m.get(g) ?? 0) + 1);
  }
  return m;
}

/** 文字 bigram の Dice 係数（0〜1） */
export function nameSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const A = bigrams(a);
  const B = bigrams(b);
  let inter = 0;
  let total = 0;
  for (const [g, c] of A) {
    total += c;
    const d = B.get(g);
    if (d) inter += Math.min(c, d);
  }
  for (const c of B.values()) total += c;
  return total === 0 ? 0 : (2 * inter) / total;
}

/** 片方がもう片方を含むか（短すぎる名前は除く） */
export function containsName(a: string, b: string): boolean {
  if (a.length < 4 || b.length < 4) return false;
  return a.includes(b) || b.includes(a);
}

export function truncate(s: string, n: number): string {
  const chars = [...s];
  return chars.length <= n ? s : chars.slice(0, n - 1).join("") + "…";
}
