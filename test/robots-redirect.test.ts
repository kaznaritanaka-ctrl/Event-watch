// robots.txt の転送のたどり方（RFC 9309 2.3.1.2: 少なくとも 5 回たどる。たどれなければ「無い」とみなす）
import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb } from "../scripts/sqlite-d1";
import { Fetcher, ROBOTS_MAX_REDIRECTS } from "../src/ingest/fetcher";

const ORIGIN = "https://robots.example";
const PAGE = `${ORIGIN}/private/x`;
const RULES = "User-agent: *\nDisallow: /private/\n";

type Reply = { status: number; location?: string; body?: string } | "error";

function server(routes: Record<string, Reply>, log: string[]) {
  return async (input: Request | string) => {
    const url = typeof input === "string" ? input : input.url;
    log.push(url);
    const r = routes[url];
    if (r === "error") throw new Error("connection refused");
    if (!r) return new Response("page", { status: 200, headers: { "content-type": "text/html" } });
    return new Response(r.body ?? null, { status: r.status, headers: r.location ? { location: r.location } : {} });
  };
}

/** robots.txt から n 回転送して最後に規則を返す道筋 */
function chain(n: number, last: Reply): Record<string, Reply> {
  const routes: Record<string, Reply> = {};
  let from = `${ORIGIN}/robots.txt`;
  for (let i = 1; i <= n; i++) {
    const to = `${ORIGIN}/r${i}.txt`;
    routes[from] = { status: 302, location: to };
    from = to;
  }
  routes[from] = last;
  return routes;
}

let db: D1Database;
beforeEach(() => {
  db = createTestDb();
});
const fetcherFor = (routes: Record<string, Reply>, log: string[]) =>
  new Fetcher({ db, contactUrl: "https://expograph.example/about", fetchFn: server(routes, log), budget: { remaining: 45 }, sleep: async () => {}, minIntervalMs: 0 });

describe("robots.txt の転送", () => {
  it(`${ROBOTS_MAX_REDIRECTS} 回までの転送はたどって、転送先の規則を守る`, async () => {
    const log: string[] = [];
    const r = await fetcherFor(chain(ROBOTS_MAX_REDIRECTS, { status: 200, body: RULES }), log).get(PAGE);
    expect(r.disallowed).toBe(true);
    expect(log).toContain(`${ORIGIN}/r${ROBOTS_MAX_REDIRECTS}.txt`);
    expect(log).not.toContain(PAGE);
  });

  it("転送が多すぎるときは robots.txt が無いとみなして読む（全面禁止にしない）", async () => {
    const log: string[] = [];
    const r = await fetcherFor(chain(ROBOTS_MAX_REDIRECTS + 1, { status: 200, body: RULES }), log).get(PAGE);
    expect(r.disallowed).toBe(false);
    expect(r.status).toBe(200);
    expect(log).not.toContain(`${ORIGIN}/r${ROBOTS_MAX_REDIRECTS + 1}.txt`);
    const row = await db.prepare("SELECT status, body FROM robots_cache WHERE origin = ?1").bind(ORIGIN).first<{ status: number; body: string | null }>();
    expect(row).toEqual({ status: 302, body: null });
  });

  it("転送先（Location）が無い 3xx も robots.txt が無いとみなす", async () => {
    const log: string[] = [];
    const r = await fetcherFor({ [`${ORIGIN}/robots.txt`]: { status: 302 } }, log).get(PAGE);
    expect(r.disallowed).toBe(false);
    expect(log).toContain(PAGE);
  });

  it("接続できないときは従来どおり全面禁止", async () => {
    const log: string[] = [];
    const r = await fetcherFor({ [`${ORIGIN}/robots.txt`]: "error" }, log).get(`${ORIGIN}/open`);
    expect(r.disallowed).toBe(true);
    expect(log).not.toContain(`${ORIGIN}/open`);
  });
});
