// LLM 抽出の試作の採点。正解データ（test/fixtures/llm/*.gold.json）と出力を突き合わせる。
import type { RawEvent } from "../types";
import { normalizeName, nameSimilarity, containsName } from "../../lib/text";

export interface GoldEvent {
  name: string;
  start_date: string;
  end_date: string;
}

export interface Score {
  gold: number;
  predicted: number;
  /** 名前で対応が付いた件数 */
  matched: number;
  /** 対応が付いたうち、開始日・終了日が正解と同じ件数 */
  startCorrect: number;
  endCorrect: number;
  /** 正解は複数日なのに 1 日として出したもの（終了日の取りこぼし） */
  endDropped: number;
  recall: number;
  precision: number;
  missing: string[];
  extra: string[];
  wrongDates: { name: string; gold: string; got: string }[];
}

const sameName = (a: string, b: string) => {
  const na = normalizeName(a);
  const nb = normalizeName(b);
  return na === nb || nameSimilarity(na, nb) >= 0.7 || containsName(na, nb);
};

/** 正解 1 件に出力 1 件を対応させる。同じ名前が複数あるときは開始日が近いものを選ぶ */
export function scoreEvents(pred: RawEvent[], gold: GoldEvent[]): Score {
  const used = new Set<number>();
  const s: Score = { gold: gold.length, predicted: pred.length, matched: 0, startCorrect: 0, endCorrect: 0, endDropped: 0, recall: 0, precision: 0, missing: [], extra: [], wrongDates: [] };
  for (const g of gold) {
    let best = -1;
    let bestGap = Infinity;
    pred.forEach((p, i) => {
      if (used.has(i) || !sameName(p.name, g.name)) return;
      const gap = Math.abs(Date.parse(p.start ?? "") - Date.parse(g.start_date)) || 0;
      if (gap < bestGap) {
        best = i;
        bestGap = gap;
      }
    });
    if (best < 0) {
      s.missing.push(`${g.start_date} ${g.name}`);
      continue;
    }
    used.add(best);
    s.matched++;
    const p = pred[best];
    if (p.start === g.start_date) s.startCorrect++;
    if (p.end === g.end_date) s.endCorrect++;
    if (g.end_date !== g.start_date && p.end === p.start) s.endDropped++;
    if (p.start !== g.start_date || p.end !== g.end_date) s.wrongDates.push({ name: g.name, gold: `${g.start_date}~${g.end_date}`, got: `${p.start}~${p.end}` });
  }
  pred.forEach((p, i) => {
    if (!used.has(i)) s.extra.push(`${p.start} ${p.name}`);
  });
  s.recall = gold.length ? s.matched / gold.length : 1;
  s.precision = pred.length ? s.matched / pred.length : 1;
  return s;
}
