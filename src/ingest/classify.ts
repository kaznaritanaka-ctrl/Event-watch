// キーワード辞書によるジャンル分類（LLM は使わない）。
import genresData from "../../data/genres.json";

export interface GenreDef {
  id: string;
  name: string;
  name_en?: string;
  parent_id?: string;
  schema_type?: string;
  keywords: string[];
}

export const GENRES: GenreDef[] = genresData.genres as GenreDef[];
export const GENRE_VERSION: string = genresData.version;
const BY_ID = new Map(GENRES.map((g) => [g.id, g]));

export function genreById(id: string): GenreDef | undefined {
  return BY_ID.get(id);
}

/** ジャンル ID とその子孫の ID */
export function expandGenre(id: string): string[] {
  const out = [id];
  for (const g of GENRES) if (g.parent_id === id) out.push(g.id);
  return out;
}

interface Hit {
  genre: string;
  start: number;
  end: number;
  weight: number;
}

const isAscii = (s: string) => /^[\x00-\x7F]+$/.test(s);
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// 辞書を正規表現にしておく（英字のキーワードは単語境界つき・大文字小文字を区別しない）
const MATCHERS: { genre: string; kw: string; re: RegExp }[] = GENRES.flatMap((g) =>
  g.keywords.map((kw) => {
    const k = kw.normalize("NFKC");
    const re = isAscii(k) ? new RegExp(`(?<![A-Za-z])${escapeRe(k)}(?![A-Za-z])`, "gi") : new RegExp(escapeRe(k), "g");
    return { genre: g.id, kw: k, re };
  }),
);

function findHits(text: string): Hit[] {
  const hits: Hit[] = [];
  for (const { genre, kw, re } of MATCHERS) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      hits.push({ genre, start: m.index, end: m.index + m[0].length, weight: Math.min(3, 1 + [...kw].length / 4) });
      if (m[0].length === 0) re.lastIndex++;
    }
  }
  // 長いキーワードに含まれる短いキーワードの当たりは捨てる（「年次大会」の中の「大会」など）
  return hits.filter(
    (h) => !hits.some((o) => o !== h && o.start <= h.start && o.end >= h.end && o.end - o.start > h.end - h.start && o.genre !== h.genre),
  );
}

export interface ClassifyInput {
  name: string;
  /** 会場ページのカテゴリ表示（「展示会」「学会」「concert」など）や説明の一部 */
  hints?: string[];
  venueGenres?: string[];
  organizerGenres?: string[];
}

export interface ClassifyResult {
  genres: string[];
  primary: string | null;
  audience: "general" | "business" | "academic" | null;
}

export function classify(input: ClassifyInput): ClassifyResult {
  const scores = new Map<string, number>();
  const add = (g: string, w: number) => scores.set(g, (scores.get(g) ?? 0) + w);

  const name = input.name.normalize("NFKC");
  for (const h of findHits(name)) add(h.genre, h.weight * 2);
  for (const hint of input.hints ?? []) for (const h of findHits(hint.normalize("NFKC"))) add(h.genre, h.weight * 1.5);
  // 主催者の性格は強い事前情報、会場の性格は弱い事前情報
  for (const g of input.organizerGenres ?? []) add(g, 2.5);
  for (const g of input.venueGenres ?? []) add(g, 0.5);

  // 子ジャンルの得点を親に足す
  for (const [g, s] of [...scores]) {
    const p = BY_ID.get(g)?.parent_id;
    if (p) add(p, s * 0.5);
  }

  const tops = [...scores].filter(([g]) => !BY_ID.get(g)?.parent_id).sort((a, b) => b[1] - a[1]);
  if (tops.length === 0 || tops[0][1] < 1) {
    // 題名から分類できないとき（コンサートの題名がアーティスト名だけ、など）は、会場の既定ジャンル（Zepp なら音楽、美術館なら美術）にする
    const fallback = (input.venueGenres ?? []).filter((g) => BY_ID.has(g));
    if (fallback.length === 0) return { genres: [], primary: null, audience: null };
    return { genres: fallback, primary: fallback[0], audience: "general" };
  }

  const best = tops[0][1];
  // 1 位と僅差の大分類は併記する（学会併設展示など）
  const chosenTops = tops.filter(([, s]) => s >= best * 0.75 && s >= 2).map(([g]) => g);
  if (chosenTops.length === 0) chosenTops.push(tops[0][0]);

  const genres: string[] = [];
  for (const top of chosenTops) {
    genres.push(top);
    const subs = [...scores].filter(([g, s]) => BY_ID.get(g)?.parent_id === top && s >= 2).sort((a, b) => b[1] - a[1]);
    for (const [g] of subs.slice(0, 3)) genres.push(g);
  }
  const primary = genres.find((g) => BY_ID.get(g)?.parent_id) ?? genres[0];

  let audience: ClassifyResult["audience"] = null;
  if (chosenTops[0] === "business") audience = "business";
  else if (chosenTops[0] === "academic") audience = "academic";
  else if (chosenTops[0] !== "tech") audience = "general";
  return { genres, primary, audience };
}

/** 本サービスの対象（技術系の展示会・学会・テックイベント）か */
export function isTechFocus(genres: string[]): boolean {
  return genres.some((g) => g === "business" || g === "academic" || g === "tech" || g.startsWith("business.") || g.startsWith("academic.") || g.startsWith("tech."));
}
