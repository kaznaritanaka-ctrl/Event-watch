// ジャンルの分類体系を変えたときに、保存済みのイベントを新しい辞書で分類し直す。
// 再巡回ではジャンルを「足し合わせ」で更新するため、体系を変えても古い分類が残る。
// 分類体系の版（GENRE_VERSION）が違うイベントを少しずつ選び、観測の抽出結果から分類をやり直して上書きする。
import type { Env } from "../env";
import { classify, GENRE_VERSION } from "./classify";
import { allVenues, allOrganizers, parseJsonArray } from "../db";

interface Row {
  id: string;
  name: string;
  venue_id: string | null;
  organizer_id: string | null;
  obs: string | null;
}

interface Obs {
  extracted: string | null;
  config: string | null;
}

const safe = (s: string | null | undefined): any => {
  try {
    return s ? JSON.parse(s) : {};
  } catch {
    return {};
  }
};

export interface ReclassifyResult {
  version: string;
  processed: number;
  changed: number;
  remaining: boolean;
}

/** 版の違うイベントを最大 limit 件分類し直す */
export async function reclassifyStale(env: Pick<Env, "DB">, limit = 300): Promise<ReclassifyResult> {
  const db = env.DB;
  const rows = (
    await db
      .prepare(
        `SELECT e.id, e.name, e.venue_id, e.organizer_id, e.genres,
           (SELECT json_group_array(json_object('extracted', o.extracted, 'config', s.config))
              FROM observations o JOIN sources s ON s.id = o.source_id WHERE o.event_id = e.id) AS obs
         FROM events e WHERE e.genre_version IS NULL OR e.genre_version != ?1 LIMIT ?2`,
      )
      .bind(GENRE_VERSION, limit + 1)
      .all<Row & { genres: string }>()
  ).results;
  const remaining = rows.length > limit;
  const batch = rows.slice(0, limit);
  if (batch.length === 0) return { version: GENRE_VERSION, processed: 0, changed: 0, remaining: false };

  const venues = new Map((await allVenues(db)).map((v) => [v.id, parseJsonArray(v.default_genres)]));
  const organizers = new Map((await allOrganizers(db)).map((o) => [o.id, parseJsonArray(o.default_genres)]));

  let changed = 0;
  const stmts: D1PreparedStatement[] = [];
  for (const r of batch) {
    const cls = reclassifyOne(r, venues, organizers);
    if (JSON.stringify(cls.genres) !== r.genres) changed++;
    stmts.push(
      db
        .prepare("UPDATE events SET genres = ?2, primary_genre = ?3, audience = COALESCE(?4, audience), genre_version = ?5 WHERE id = ?1")
        .bind(r.id, JSON.stringify(cls.genres), cls.primary, cls.audience, GENRE_VERSION),
    );
  }
  for (let i = 0; i < stmts.length; i += 100) await db.batch(stmts.slice(i, i + 100));
  return { version: GENRE_VERSION, processed: batch.length, changed, remaining };
}

/** 1 件の分類。観測ごとに分類して、ジャンルは和集合（巡回時の足し合わせと同じ）にする */
export function reclassifyOne(
  r: Row,
  venues: Map<string, string[]>,
  organizers: Map<string, string[]>,
): { genres: string[]; primary: string | null; audience: string | null } {
  const venueGenres = (r.venue_id && venues.get(r.venue_id)) || [];
  const organizerGenres = (r.organizer_id && organizers.get(r.organizer_id)) || [];
  const obs = (safe(r.obs) as Obs[] | Record<string, never>) ?? [];
  const list = Array.isArray(obs) && obs.length ? obs : [{ extracted: null, config: null }];
  const genres: string[] = [];
  let primary: string | null = null;
  let audience: string | null = null;
  for (const o of list) {
    const raw = safe(o.extracted);
    const cfg = safe(o.config);
    const cls = classify({
      name: r.name,
      hints: [...(Array.isArray(raw.hints) ? raw.hints : []), raw.hall ?? ""].filter((h: unknown) => typeof h === "string" && h),
      venueGenres,
      organizerGenres,
      fallbackGenres: cfg.category === "aggregator" ? ["lifestyle"] : [],
    });
    for (const g of cls.genres) if (!genres.includes(g)) genres.push(g);
    primary ??= cls.primary;
    audience ??= cls.audience;
  }
  return { genres, primary, audience };
}
