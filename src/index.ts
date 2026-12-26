// ExpoGraph の Worker の入口。
//   fetch     : 公開 REST API・iCal・MCP・llms.txt・一覧ページ
//   scheduled : 毎時の巡回（期限の来たソースだけを少しずつ処理する）
import type { Env } from "./env";
import { handleApi, json } from "./api/routes";
import { handleMcp } from "./mcp";
import { runScheduledCrawl, crawlSource, crawlBudget, SITEMAP_CRON } from "./ingest/crawl";
import { relayPlan, relayIngest, relayOutline, RelayError } from "./ingest/relay";
import type { SourceRow } from "./db";
import { reclassifyStale } from "./ingest/reclassify";

async function handleAdmin(req: Request, env: Env, url: URL): Promise<Response> {
  if (!env.ADMIN_TOKEN) return json({ error: { status: 404, message: "not found" } }, 404);
  if (req.headers.get("Authorization") !== `Bearer ${env.ADMIN_TOKEN}`) return json({ error: { status: 401, message: "unauthorized" } }, 401);
  if (req.method === "POST" && url.pathname === "/admin/crawl") {
    const id = url.searchParams.get("source");
    if (id) {
      const s = await env.DB.prepare("SELECT * FROM sources WHERE id = ?1").bind(id).first<SourceRow>();
      if (!s) return json({ error: { status: 404, message: "source not found" } }, 404);
      // 手動実行では内容ハッシュの一致による省略も、ページごとの条件付き取得もしない
      return json(await crawlSource(env, { ...s, content_hash: null, etag: null, last_modified: null }, { budget: { remaining: crawlBudget(env) }, force: true, allowPartial: true }));
    }
    return json(await runScheduledCrawl(env));
  }
  if (req.method === "GET" && url.pathname === "/admin/feedback") {
    const status = url.searchParams.get("status") ?? "new";
    const rows = await env.DB.prepare("SELECT * FROM feedback WHERE status = ?1 ORDER BY created_at DESC LIMIT 200").bind(status).all();
    return json({ items: rows.results });
  }
  if (req.method === "POST" && url.pathname === "/admin/reclassify") {
    const limit = Math.max(1, Math.min(2000, Number(url.searchParams.get("limit")) || 500));
    return json(await reclassifyStale(env, limit));
  }
  if (req.method === "GET" && url.pathname === "/admin/usage") return json(await usageReport(env, url));
  return json({ error: { status: 404, message: "not found" } }, 404);
}

/** 利用統計の要約（Analytics Engine の SQL API を読む）。days は 1〜90 */
async function usageReport(env: Env, url: URL): Promise<unknown> {
  if (!env.CF_ACCOUNT_ID || !env.CF_ANALYTICS_TOKEN) {
    return { error: "CF_ACCOUNT_ID と CF_ANALYTICS_TOKEN（Account Analytics: Read）を Worker のシークレットに設定すると読めます" };
  }
  const days = Math.max(1, Math.min(90, Number(url.searchParams.get("days")) || 30));
  const since = `timestamp > NOW() - INTERVAL '${days}' DAY`;
  const queries: Record<string, string> = {
    by_kind_channel: `SELECT blob1 AS kind, blob2 AS channel, SUM(_sample_interval) AS n FROM expograph_usage WHERE ${since} GROUP BY kind, channel ORDER BY n DESC`,
    by_client: `SELECT blob3 AS client, SUM(_sample_interval) AS n FROM expograph_usage WHERE ${since} GROUP BY client ORDER BY n DESC`,
    top_keywords: `SELECT blob4 AS q, SUM(_sample_interval) AS n FROM expograph_usage WHERE ${since} AND blob1 = 'search' AND blob4 != '' GROUP BY q ORDER BY n DESC LIMIT 50`,
    top_genres: `SELECT blob5 AS genre, SUM(_sample_interval) AS n FROM expograph_usage WHERE ${since} AND blob1 = 'search' AND blob5 != '' GROUP BY genre ORDER BY n DESC LIMIT 30`,
    top_places: `SELECT blob6 AS place, SUM(_sample_interval) AS n FROM expograph_usage WHERE ${since} AND blob1 = 'search' AND blob6 != '' GROUP BY place ORDER BY n DESC LIMIT 30`,
    top_events: `SELECT blob8 AS event_id, blob1 AS kind, SUM(_sample_interval) AS n FROM expograph_usage WHERE ${since} AND blob8 != '' GROUP BY event_id, kind ORDER BY n DESC LIMIT 50`,
    mcp_tools: `SELECT blob9 AS tool, SUM(_sample_interval) AS n FROM expograph_usage WHERE ${since} AND blob1 = 'mcp_tool' GROUP BY tool ORDER BY n DESC`,
  };
  const out: Record<string, unknown> = { days };
  for (const [k, sql] of Object.entries(queries)) {
    const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID}/analytics_engine/sql`, {
      method: "POST",
      headers: { Authorization: `Bearer ${env.CF_ANALYTICS_TOKEN}` },
      body: sql,
    });
    out[k] = r.ok ? ((await r.json()) as { data?: unknown }).data : { error: r.status, message: (await r.text()).slice(0, 300) };
  }
  return out;
}

/** 中継取得（NAS など国内の端末から）。RELAY_TOKEN が未設定なら存在しないものとして扱う */
async function handleRelay(req: Request, env: Env, url: URL): Promise<Response> {
  if (!env.RELAY_TOKEN) return json({ error: { status: 404, message: "not found" } }, 404);
  if (req.headers.get("Authorization") !== `Bearer ${env.RELAY_TOKEN}`) return json({ error: { status: 401, message: "unauthorized" } }, 401);
  try {
    if (req.method === "GET" && url.pathname === "/relay/plan") return json({ items: await relayPlan(env, { all: url.searchParams.get("all") === "1" }) });
    if (req.method === "POST" && url.pathname === "/relay/ingest") {
      const len = Number(req.headers.get("Content-Length") ?? "0");
      if (len > 30_000_000) return json({ error: { status: 413, message: "too large" } }, 413);
      // Content-Length がない場合も実際の受信バイト数で制限する。
      const reader = req.body?.getReader();
      const decoder = new TextDecoder();
      let size = 0;
      let text = "";
      if (reader) {
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > 30_000_000) {
              void reader.cancel().catch(() => {});
              return json({ error: { status: 413, message: "too large" } }, 413);
            }
            text += decoder.decode(value, { stream: true });
          }
        } finally {
          reader.releaseLock();
        }
      }
      text += decoder.decode();
      return json(await relayIngest(env, JSON.parse(text)));
    }
  } catch (e) {
    if (e instanceof RelayError) return json({ error: { status: e.status, message: e.message } }, e.status);
    if (e instanceof SyntaxError) return json({ error: { status: 400, message: "JSON が不正です" } }, 400);
    throw e;
  }
  return json({ error: { status: 404, message: "not found" } }, 404);
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname.startsWith("/relay/")) return handleRelay(req, env, url);
    // 中継で受け取ったページの骨組み（会場の公開ページの構造だけ。パーサーの設定を決めるため）
    // 保存したページの構造と生データが読めるので、中継トークンか管理トークンが必要
    const m = url.pathname.match(/^\/v1\/sources\/([\w-]+)\/relay-outline$/);
    if (m && req.method === "GET") {
      const tokens = [env.RELAY_TOKEN, env.ADMIN_TOKEN].filter((t): t is string => !!t);
      if (tokens.length === 0) return json({ error: { status: 404, message: "not found" } }, 404);
      const auth = req.headers.get("Authorization");
      if (!tokens.some((t) => auth === `Bearer ${t}`)) return json({ error: { status: 401, message: "unauthorized" } }, 401);
      return json({ items: await relayOutline(env, m[1], { select: url.searchParams.get("select") ?? undefined, url: url.searchParams.get("url") ?? undefined }) });
    }
    if (url.pathname === "/mcp") return handleMcp(req, env);
    if (url.pathname.startsWith("/admin/")) return handleAdmin(req, env, url);
    const res = await handleApi(req, env);
    return res ?? json({ error: { status: 404, message: "not found" } }, 404);
  },

  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    // 自治体のイベント情報集約サイト（sitemap）は別の Cron で回し、通常の巡回の枠を使わない（サブリクエストの上限は 1 回の実行ごと）
    const only = controller.cron === SITEMAP_CRON ? "sitemap" : "regular";
    ctx.waitUntil(
      runScheduledCrawl(env, { only })
        // ジャンルの分類体系を変えたあと、保存済みのイベントを少しずつ分類し直す（終われば何もしない）
        .then(() => (only === "regular" ? reclassifyStale(env, 300) : undefined))
        .then(() => undefined),
    );
  },
} satisfies ExportedHandler<Env>;
