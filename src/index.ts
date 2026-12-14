// ExpoGraph の Worker の入口。
//   fetch     : 公開 REST API・iCal・MCP・llms.txt・一覧ページ
//   scheduled : 毎時の巡回（期限の来たソースだけを少しずつ処理する）
import type { Env } from "./env";
import { handleApi, json } from "./api/routes";
import { handleMcp } from "./mcp";
import { runScheduledCrawl, crawlSource } from "./ingest/crawl";
import type { SourceRow } from "./db";

async function handleAdmin(req: Request, env: Env, url: URL): Promise<Response> {
  if (!env.ADMIN_TOKEN) return json({ error: { status: 404, message: "not found" } }, 404);
  if (req.headers.get("Authorization") !== `Bearer ${env.ADMIN_TOKEN}`) return json({ error: { status: 401, message: "unauthorized" } }, 401);
  if (req.method === "POST" && url.pathname === "/admin/crawl") {
    const id = url.searchParams.get("source");
    if (id) {
      const s = await env.DB.prepare("SELECT * FROM sources WHERE id = ?1").bind(id).first<SourceRow>();
      if (!s) return json({ error: { status: 404, message: "source not found" } }, 404);
      // 手動実行では内容ハッシュの一致による省略をしない
      return json(await crawlSource(env, { ...s, content_hash: null, etag: null, last_modified: null }, { budget: { remaining: 45 } }));
    }
    return json(await runScheduledCrawl(env));
  }
  if (req.method === "GET" && url.pathname === "/admin/feedback") {
    const status = url.searchParams.get("status") ?? "new";
    const rows = await env.DB.prepare("SELECT * FROM feedback WHERE status = ?1 ORDER BY created_at DESC LIMIT 200").bind(status).all();
    return json({ items: rows.results });
  }
  return json({ error: { status: 404, message: "not found" } }, 404);
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === "/mcp") return handleMcp(req, env);
    if (url.pathname.startsWith("/admin/")) return handleAdmin(req, env, url);
    const res = await handleApi(req, env);
    return res ?? json({ error: { status: 404, message: "not found" } }, 404);
  },

  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runScheduledCrawl(env).then(() => undefined));
  },
} satisfies ExportedHandler<Env>;
