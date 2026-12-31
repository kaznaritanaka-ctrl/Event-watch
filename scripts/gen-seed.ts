// data/*.json から D1 の種データ（seed/seed.sql）を作る。
// 何度流しても同じ結果になるよう、すべて upsert（ON CONFLICT DO UPDATE）にする。
// マイグレーションの後に毎回流すので、会場やソースを足したときに新しいマイグレーションを書かなくてよい。
// 巡回の状態（etag や次回の巡回時刻など）の列は種データに含めないので、上書きされない。
// 実行: npm run seed:gen
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const read = (p: string) => JSON.parse(readFileSync(new URL(`../data/${p}`, import.meta.url), "utf8"));
const q = (v: unknown): string => {
  if (v === undefined || v === null) return "NULL";
  if (typeof v === "number") return String(v);
  return `'${String(v).replace(/'/g, "''")}'`;
};
const now = "2026-12-13T00:00:00Z";
/** src/lib/station.ts の normStation と同じ（node --experimental-strip-types で直接動かすため、ここに写しを置く。一致はテストで確かめる） */
export function normStation(name: string): string {
  return name.normalize("NFKC").replace(/\([^)]*\)/g, "").replace(/\s+/g, "").replace(/駅$/, "").trim();
}

/** INSERT ... ON CONFLICT(id) DO UPDATE。created_at は最初の値を残す */
function upsert(table: string, cols: string[], values: unknown[]): string {
  let sets = cols.filter((c) => c !== "id" && c !== "created_at").map((c) => `${c} = excluded.${c}`).join(", ");
  // 巡回先の URL や読み取り設定を変えたら、次の巡回（中継取得を含む）を待たずにすぐ読み直す
  // ページが前回と同じでも新しい設定で読み直すよう、内容のハッシュと ETag も空にする
  if (table === "sources") {
    const changed = "sources.url IS NOT excluded.url OR sources.config IS NOT excluded.config";
    sets = `next_fetch_at = CASE WHEN ${changed} THEN NULL ELSE sources.next_fetch_at END, content_hash = CASE WHEN ${changed} THEN NULL ELSE sources.content_hash END, etag = CASE WHEN ${changed} THEN NULL ELSE sources.etag END, last_modified = CASE WHEN ${changed} THEN NULL ELSE sources.last_modified END, moved_to = CASE WHEN ${changed} THEN NULL ELSE sources.moved_to END, unchanged_streak = CASE WHEN ${changed} THEN 0 ELSE sources.unchanged_streak END, ${sets}`;
    // 人が URL を書き換えたら、自動で採った移転先と、確認待ちの理由を外す（人の判断を優先する）
    const urlChanged = "sources.url IS NOT excluded.url";
    sets = `url_override = CASE WHEN ${urlChanged} THEN NULL ELSE sources.url_override END, review_reason = CASE WHEN ${urlChanged} THEN NULL ELSE sources.review_reason END, review_detail = CASE WHEN ${urlChanged} THEN NULL ELSE sources.review_detail END, review_since = CASE WHEN ${urlChanged} THEN NULL ELSE sources.review_since END, ${sets}`;
  }
  return `INSERT INTO ${table} (${cols.join(", ")}) VALUES (${values.map(q).join(", ")}) ON CONFLICT(id) DO UPDATE SET ${sets};`;
}

/** data/*.json から seed.sql の中身を作る（テストで、コミット済みの seed.sql と同じかを確かめる） */
export function buildSeedSql(): string {
  const lines: string[] = ["-- 自動生成: scripts/gen-seed.ts（data/*.json を編集して npm run seed:gen で作り直す）", ""];
  for (const a of read("areas.json").areas) {
    lines.push(upsert("areas", ["id", "name", "name_en", "level", "parent_id", "code"], [a.id, a.name, a.name_en, a.level, a.parent_id, a.code]));
  }
  for (const g of read("genres.json").genres) {
    lines.push(upsert("genres", ["id", "name", "name_en", "parent_id", "schema_type"], [g.id, g.name, g.name_en, g.parent_id, g.schema_type]));
  }
  const areaIds = new Set(read("areas.json").areas.map((a: any) => a.id));
  for (const v of read("venues.json").venues) {
    const area = areaIds.has(`jp-${v.city_code}`) ? `jp-${v.city_code}` : `jp-${v.pref_code}`;
    lines.push(upsert("venues", ["id", "name", "aliases", "address", "lat", "lng", "geo_precision", "pref_code", "city_code", "area_id", "venue_type", "default_genres", "url", "calendar_urls", "created_at", "updated_at"], [
        v.id, v.name, JSON.stringify(v.aliases ?? []), v.address, v.lat, v.lng, v.geo_precision ?? "approx", v.pref_code, v.city_code, area, v.venue_type,
        JSON.stringify(v.default_genres ?? []), v.url, JSON.stringify(v.calendar_urls ?? []), now, now,
      ]));
  }
  // 会場のアクセス情報（#163）。経路の ID は会場・駅・路線・出口から作り、データから消えた経路は消す
  const prefOf = new Map(read("venues.json").venues.map((v: any) => [v.id, v.pref_code]));
  const tri = (x: unknown) => (x === true || x === 1 ? 1 : x === false || x === 0 ? 0 : null);
  const access = read("venue-access.json").venues;
  const managed = access.map((a: any) => q(a.venue_id)).join(", ");
  lines.push(`DELETE FROM venue_access_routes WHERE venue_id NOT IN (${managed});`);
  lines.push(`DELETE FROM venue_facilities WHERE venue_id NOT IN (${managed});`);
  lines.push(`UPDATE venues SET access_url = NULL WHERE access_url IS NOT NULL AND id NOT IN (${managed});`);
  for (const a of access) {
    lines.push(`UPDATE venues SET access_url = ${q(a.access_url)} WHERE id = ${q(a.venue_id)};`);
    const ids: string[] = [];
    for (const r of a.routes ?? []) {
      const id = [a.venue_id, normStation(r.station), (r.lines ?? []).join("・"), r.exit ?? "", r.destination ?? ""].join("|");
      ids.push(id);
      lines.push(upsert("venue_access_routes", ["id", "venue_id", "station", "station_norm", "lines", "pref_code", "exit", "destination", "walk_minutes", "walk_text", "direct_connection", "covered", "step_free", "note", "source_url", "checked_at"], [
          id, a.venue_id, r.station, normStation(r.station), JSON.stringify(r.lines ?? []), r.pref_code ?? prefOf.get(a.venue_id), r.exit, r.destination, r.walk_minutes, r.walk_text,
          tri(r.direct), tri(r.covered), tri(r.step_free), r.note, r.source_url, r.checked_at ?? a.checked_at,
        ]));
    }
    lines.push(`DELETE FROM venue_access_routes WHERE venue_id = ${q(a.venue_id)}${ids.length ? ` AND id NOT IN (${ids.map(q).join(", ")})` : ""};`);
    const f = a.facilities;
    if (!f) lines.push(`DELETE FROM venue_facilities WHERE venue_id = ${q(a.venue_id)};`);
    if (f) {
      const cols = ["venue_id", "elevator", "wheelchair_rental", "accessible_toilet", "accessible_parking_spaces", "parking_available", "parking_capacity", "notes", "source_urls", "checked_at"];
      const vals = [a.venue_id, tri(f.elevator), tri(f.wheelchair_rental), tri(f.accessible_toilet), f.accessible_parking_spaces, tri(f.parking_available), f.parking_capacity, f.notes, JSON.stringify(f.source_urls ?? []), f.checked_at ?? a.checked_at];
      lines.push(`INSERT INTO venue_facilities (${cols.join(", ")}) VALUES (${vals.map(q).join(", ")}) ON CONFLICT(venue_id) DO UPDATE SET ${cols.slice(1).map((c) => `${c} = excluded.${c}`).join(", ")};`);
    }
  }
  for (const o of read("organizers.json").organizers) {
    lines.push(upsert("organizers", ["id", "name", "aliases", "org_type", "default_genres", "url", "schedule_urls", "created_at", "updated_at"], [
        o.id, o.name, JSON.stringify(o.aliases ?? []), o.org_type, JSON.stringify(o.default_genres ?? []), o.url, JSON.stringify(o.schedule_urls ?? []), now, now,
      ]));
  }
  for (const s of read("sources.json").sources) {
    lines.push(upsert("sources", ["id", "name", "kind", "url", "venue_id", "organizer_id", "config", "status", "tos_status", "frequency_hours", "priority", "notes"], [
        s.id, s.name, s.kind, s.url, s.venue_id, s.organizer_id, JSON.stringify(s.config ?? {}), s.status ?? "active", s.tos_status ?? "unchecked",
        s.frequency_hours ?? 24, s.priority ?? 1, s.notes,
      ]));
  }
  return lines.join("\n") + "\n";
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const sql = buildSeedSql();
  mkdirSync(new URL("../seed/", import.meta.url), { recursive: true });
  writeFileSync(new URL("../seed/seed.sql", import.meta.url), sql);
  console.log(`wrote ${sql.split("\n").filter((l) => l.startsWith("INSERT")).length} statements`);
}
