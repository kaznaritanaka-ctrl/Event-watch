// イベントの版履歴（Issue #134 P0、migrations/0020）。events を書き換えるのと同じ batch で版を追記し、
// 片方だけが残らないようにする。版は内容が変わったときだけ増やす（同じ内容の再巡回では増えない）。
import { ulid } from "../lib/ids";

export type VersionType = "created" | "updated" | "cancelled" | "postponed" | "merged";

/** events の今の行から版を 1 件追記する文。events を変える文の後に、同じ batch に入れる */
export function versionStmt(db: D1Database, eventId: string, type: VersionType, at: string, merged?: { ids: string[]; firstSeen: string }): D1PreparedStatement {
  // 最初に見つけた日時は、これまでの版と（まとめたときは）消した側のうち最も古いものを引き継ぐ
  return db
    .prepare(
      `INSERT INTO event_versions (id, event_id, version, change_type, recorded_at, first_seen_at, name, start_date, end_date, start_time, end_time,
         venue_id, venue_name, venue_address, hall, pref_code, attendance_mode, status, hold_reason, url, source_url, merged_from)
       SELECT ?1, e.id, COALESCE((SELECT MAX(version) FROM event_versions w WHERE w.event_id = e.id), 0) + 1, ?2, ?3,
         MIN(e.created_at, COALESCE((SELECT MIN(first_seen_at) FROM event_versions w WHERE w.event_id = e.id), e.created_at), COALESCE(?6, e.created_at)),
         e.name, e.start_date, e.end_date, e.start_time, e.end_time, e.venue_id, COALESCE(v.name, e.venue_name), v.address, e.hall, e.pref_code,
         e.attendance_mode, e.status, e.hold_reason, e.url, e.source_url, ?5
       FROM events e LEFT JOIN venues v ON v.id = e.venue_id WHERE e.id = ?4`,
    )
    .bind(ulid(), type, at, eventId, merged ? JSON.stringify(merged.ids) : null, merged?.firstSeen ?? null);
}

export interface EventVersionRow {
  event_id: string;
  version: number;
  change_type: string;
  recorded_at: string;
  first_seen_at: string;
  name: string;
  start_date: string;
  end_date: string;
  start_time: string | null;
  end_time: string | null;
  venue_id: string | null;
  venue_name: string | null;
  venue_address: string | null;
  pref_code: string | null;
  status: string;
  hold_reason: string | null;
  url: string | null;
  source_url: string | null;
}

/**
 * ある時点（asOf、ISO 8601）でシステムが知っていた状態。その時点までに記録された最新の版を返す。
 * 初回の観測より前なら null（後から分かったことを過去に混ぜない）。
 */
export async function eventAsOf(db: D1Database, eventId: string, asOf: string): Promise<EventVersionRow | null> {
  return db
    .prepare("SELECT * FROM event_versions WHERE event_id = ?1 AND recorded_at <= ?2 ORDER BY version DESC LIMIT 1")
    .bind(eventId, asOf)
    .first<EventVersionRow>();
}

/**
 * ある時点で知っていた、期間 [from, to] に重なるイベント（内部の検証用。REST・MCP にはまだ出さない）。
 * その時点の版で会期と地域を絞る。中止の催しも status 付きで返す。
 */
export async function eventsAsOf(db: D1Database, asOf: string, from: string, to: string): Promise<EventVersionRow[]> {
  return (
    await db
      .prepare(
        `SELECT v.* FROM event_versions v
         WHERE v.version = (SELECT MAX(w.version) FROM event_versions w WHERE w.event_id = v.event_id AND w.recorded_at <= ?1)
           AND v.start_date <= ?3 AND v.end_date >= ?2
         ORDER BY v.start_date, v.event_id`,
      )
      .bind(asOf, from, to)
      .all<EventVersionRow>()
  ).results;
}

/** 取得元ごとの観測の比較に使う値（正規化したもの）。並びを固定して JSON にする */
export function observationSnapshot(ev: {
  name: string;
  start_date: string;
  end_date: string;
  start_time: string | null;
  end_time: string | null;
  venue_id: string | null;
  venue_name: string | null;
  status: string;
  url: string | null;
}): string {
  return JSON.stringify([ev.name, ev.start_date, ev.end_date, ev.start_time, ev.end_time, ev.venue_id, ev.venue_name, ev.status, ev.url]);
}
