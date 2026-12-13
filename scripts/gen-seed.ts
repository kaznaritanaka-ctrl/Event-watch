// data/*.json から D1 の種データ（migrations/0002_seed.sql）を作る。
// 実行: npm run seed:gen
import { readFileSync, writeFileSync } from "node:fs";

const read = (p: string) => JSON.parse(readFileSync(new URL(`../data/${p}`, import.meta.url), "utf8"));
const q = (v: unknown): string => {
  if (v === undefined || v === null) return "NULL";
  if (typeof v === "number") return String(v);
  return `'${String(v).replace(/'/g, "''")}'`;
};
const now = "2026-12-13T00:00:00Z";
const lines: string[] = ["-- 自動生成: scripts/gen-seed.ts（data/*.json を編集して npm run seed:gen で作り直す）", ""];

for (const a of read("areas.json").areas) {
  lines.push(`INSERT INTO areas (id, name, name_en, level, parent_id, code) VALUES (${[a.id, a.name, a.name_en, a.level, a.parent_id, a.code].map(q).join(", ")});`);
}
for (const g of read("genres.json").genres) {
  lines.push(`INSERT INTO genres (id, name, name_en, parent_id, schema_type) VALUES (${[g.id, g.name, g.name_en, g.parent_id, g.schema_type].map(q).join(", ")});`);
}
const areaIds = new Set(read("areas.json").areas.map((a: any) => a.id));
for (const v of read("venues.json").venues) {
  const area = areaIds.has(`jp-${v.city_code}`) ? `jp-${v.city_code}` : `jp-${v.pref_code}`;
  lines.push(
    `INSERT INTO venues (id, name, aliases, address, lat, lng, geo_precision, pref_code, city_code, area_id, venue_type, default_genres, url, calendar_urls, created_at, updated_at) VALUES (${[
      v.id, v.name, JSON.stringify(v.aliases ?? []), v.address, v.lat, v.lng, v.geo_precision ?? "approx", v.pref_code, v.city_code, area, v.venue_type,
      JSON.stringify(v.default_genres ?? []), v.url, JSON.stringify(v.calendar_urls ?? []), now, now,
    ].map(q).join(", ")});`,
  );
}
for (const o of read("organizers.json").organizers) {
  lines.push(
    `INSERT INTO organizers (id, name, aliases, org_type, default_genres, url, schedule_urls, created_at, updated_at) VALUES (${[
      o.id, o.name, JSON.stringify(o.aliases ?? []), o.org_type, JSON.stringify(o.default_genres ?? []), o.url, JSON.stringify(o.schedule_urls ?? []), now, now,
    ].map(q).join(", ")});`,
  );
}
for (const s of read("sources.json").sources) {
  lines.push(
    `INSERT INTO sources (id, name, kind, url, venue_id, organizer_id, config, status, tos_status, frequency_hours, priority, notes) VALUES (${[
      s.id, s.name, s.kind, s.url, s.venue_id, s.organizer_id, JSON.stringify(s.config ?? {}), s.status ?? "active", s.tos_status ?? "unchecked",
      s.frequency_hours ?? 24, s.priority ?? 1, s.notes,
    ].map(q).join(", ")});`,
  );
}
writeFileSync(new URL("../migrations/0002_seed.sql", import.meta.url), lines.join("\n") + "\n");
console.log(`wrote ${lines.length - 2} statements`);
