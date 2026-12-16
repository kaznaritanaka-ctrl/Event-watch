// GitHub Pages 用の静的プレビューを作る。
// 公開ドメインが決まるまでの間、巡回 → 保存 → 静的ファイルの書き出しを GitHub Actions の中で行う。
//
//   npx tsx scripts/build-static.ts --db .cache/expograph.sqlite --out _site --base https://<user>.github.io/<repo> [--no-crawl]
//
// 書き出すもの: index.html、e/{id}/index.html（イベントごとのページ）、embed/（埋め込み）、sitemap.xml、public/ の中身、llms.txt、openapi.json、v1/events.json、v1/events.ics、
// v1/events/{id}.json と .ics、v1/taxonomy/{areas,genres}.json、v1/venues.json、v1/sources.json
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createSqliteD1 } from "./sqlite-d1";
import worker from "../src/index";
import { crawlSource } from "../src/ingest/crawl";
import { searchEvents, getEvent, type EventWithVenue } from "../src/api/search";
import { toEventJson } from "../src/api/format";
import { buildIcal } from "../src/api/ical";
import { renderListPage } from "../src/web/list";
import { renderEventPage } from "../src/web/event";
import { renderEmbedPage, renderEmbedHelp } from "../src/web/embed";
import { renderConnectPage } from "../src/web/connect";
import { sitemapXml } from "../src/api/routes";
import { allVenues } from "../src/db";
import { cpSync, existsSync } from "node:fs";
import type { Env } from "../src/env";
import type { SourceRow } from "../src/db";

function arg(name: string, def?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : def;
}

const dbPath = arg("db", ":memory:")!;
const out = arg("out", "_site")!;
const base = (arg("base") ?? "http://localhost:8000").replace(/\/$/, "");
const crawl = !process.argv.includes("--no-crawl");

if (dbPath !== ":memory:") mkdirSync(dirname(dbPath), { recursive: true });
const env: Env = { DB: createSqliteD1(dbPath), PUBLIC_BASE_URL: base, CONTACT_URL: "https://github.com/kaznaritanaka-ctrl/event-watch" };

function write(path: string, body: string) {
  const p = join(out, path);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, body);
}

async function api(path: string): Promise<string> {
  const res = await worker.fetch(new Request(new URL(base).origin + path), env);
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res.text();
}

async function main() {
  if (crawl) {
    const sources = (await env.DB.prepare("SELECT * FROM sources WHERE status = 'active' AND tos_status != 'ng' ORDER BY priority, id").all<SourceRow>()).results;
    for (const s of sources) {
      // Actions の中では Workers のサブリクエスト上限が無いので、ソースごとに予算を持たせる
      // 集約サイト（sitemap）は 1 ページずつ 3 秒空けて読むので、ここでは少しずつにする（20 分の時間切れを避ける。DB は実行をまたいで残る）
      const r = await crawlSource(env, s, { budget: { remaining: s.kind === "sitemap" ? 8 : 40 } });
      console.log(`${s.id}: ${r.outcome} extracted=${r.extracted} created=${r.store?.created ?? 0} updated=${r.store?.updated ?? 0}${r.message ? ` (${r.message})` : ""}`);
    }
  }

  // 30 日前に終わったものから先の予定まで（中止も含む）
  const from = new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10);
  const items: EventWithVenue[] = [];
  let cursor: string | undefined;
  do {
    const r = await searchEvents(env.DB, { from, include_cancelled: "true", limit: "100", cursor });
    items.push(...r.items);
    cursor = r.next_cursor ?? undefined;
  } while (cursor);
  const today = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
  const upcoming = items.filter((e) => e.end_date >= today);
  const generatedAt = new Date().toISOString();
  const host = new URL(base).host;

  const staticPreview = { generatedAt: new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 16).replace("T", " ") + " JST" };
  write("index.html", renderListPage(upcoming, base, { staticPreview }));
  write("embed/index.html", renderEmbedPage(upcoming, base));
  write("embed/help/index.html", renderEmbedHelp(base, (await allVenues(env.DB)).map((v) => ({ id: v.id, name: v.name }))));
  write("connect/index.html", renderConnectPage(base));
  write("sitemap.xml", sitemapXml(base, upcoming));
  write("robots.txt", `User-agent: *\nAllow: /\nDisallow: /embed/\nSitemap: ${base}/sitemap.xml\n`);
  if (existsSync("public")) cpSync("public", out, { recursive: true });
  write(
    "v1/events.json",
    JSON.stringify({ generated_at: generatedAt, note: "静的プレビューのスナップショット。検索 API は公開ドメインの決定後に提供する。", count: upcoming.length, items: upcoming.map((e) => toEventJson(e, base)) }, null, 2),
  );
  write("v1/events.ics", buildIcal(upcoming, { calName: "ExpoGraph（全国のイベントカレンダー）", base, host }));
  for (const e of items) {
    const full = (await getEvent(env.DB, e.id))!;
    write(`v1/events/${e.id}.json`, JSON.stringify(toEventJson(full, base), null, 2));
    write(`v1/events/${e.id}.ics`, buildIcal([full], { calName: full.name, base, host }));
    // イベントごとのページ（固定 URL）。同じ会場のこれからの催事も載せる
    const related = full.venue_id ? upcoming.filter((r) => r.venue_id === full.venue_id) : [];
    write(`e/${e.id}/index.html`, renderEventPage(full, base, { staticPreview, related }));
  }
  write("v1/taxonomy/areas.json", await api("/v1/taxonomy/areas"));
  write("v1/taxonomy/genres.json", await api("/v1/taxonomy/genres"));
  write("v1/venues.json", await api("/v1/venues"));
  write("v1/sources.json", await api("/v1/sources"));
  write("openapi.json", await api("/openapi.json"));
  const llms = await api("/llms.txt");
  write(
    "llms.txt",
    llms.replace(
      /^(# ExpoGraph\n)/,
      `$1\n> プレビュー版: これは ${generatedAt} 時点の静的なスナップショットです。検索 API・MCP・ウォッチはまだ動いていません。データは ${base}/v1/events.json と ${base}/v1/events.ics から取れます。\n`,
    ),
  );
  write(".nojekyll", "");
  console.log(`wrote ${items.length} events (${upcoming.length} upcoming) to ${out}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
