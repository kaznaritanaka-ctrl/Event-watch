import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync } from "node:fs";
import { createTestDb } from "../scripts/sqlite-d1";
import worker from "../src/index";
import { USAGE_PER_SENDER_PER_DAY } from "../src/api/routes";
import { crawlSource, runScheduledCrawl } from "../src/ingest/crawl";
import type { Env } from "../src/env";
import type { SourceRow } from "../src/db";

const fx = (n: string) => readFileSync(new URL(`./fixtures/${n}`, import.meta.url), "utf8");
const noSleep = async () => {};

function fakeFetch(pages: Record<string, string>, log: string[] = []) {
  return async (input: Request | string) => {
    const url = typeof input === "string" ? input : input.url;
    log.push(url);
    if (url.endsWith("/robots.txt")) return new Response("User-agent: *\nDisallow: /private/\n", { status: 200 });
    const body = pages[url];
    if (body === undefined) return new Response("not found", { status: 404 });
    return new Response(body, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
  };
}

let env: Env;
const call = async (path: string, init?: RequestInit) => worker.fetch(new Request("http://test.local" + path, init), env);

beforeAll(async () => {
  env = { DB: createTestDb(), PUBLIC_BASE_URL: "https://expograph.example", CONTACT_URL: "https://expograph.example/about" };
  const kobe = await env.DB.prepare("SELECT * FROM sources WHERE id = 's-kobe-cc-calendar'").first<SourceRow>();
  // 4 か月分のページのうち、今月分だけ用意する（他は 404 → 抽出 0 件）
  const r = await crawlSource(env, kobe!, { fetchFn: fakeFetch({ "https://kobe-cc.jp/ja/visitors/upcoming-events/": fx("kobe-cc.html") }), budget: { remaining: 45 }, sleep: noSleep });
  expect(r.outcome).toBe("ok");
  expect(r.store?.created).toBe(3);
});

describe("巡回から保存まで", () => {
  it("会場は会場列から解決し、主催者は主催者 DB に解決する", async () => {
    const res = await call("/v1/events?from=2026-12-01&q=ポリマー");
    const body: any = await res.json();
    expect(body.items).toHaveLength(1);
    const e = body.items[0];
    expect(e.venue.id).toBe("v-kobe-exhibition");
    expect(e.organizer.id).toBe("o-spsj");
    expect(e.genres.map((g: any) => g.id)).toContain("academic");
    expect(e.source_url).toBe("https://kobe-cc.jp/ja/visitors/upcoming-events/");
    expect(e.confidence).toBeGreaterThan(0.7);
    expect(e.summary).toContain("2026年12月9日〜10日に神戸国際展示場で開催");
  });

  it("同じ内容を再取得しても重複しない（内容ハッシュが同じなら処理を省く）", async () => {
    const kobe = await env.DB.prepare("SELECT * FROM sources WHERE id = 's-kobe-cc-calendar'").first<SourceRow>();
    const r = await crawlSource(env, kobe!, { fetchFn: fakeFetch({ "https://kobe-cc.jp/ja/visitors/upcoming-events/": fx("kobe-cc.html") }), budget: { remaining: 45 }, sleep: noSleep });
    expect(r.outcome).toBe("not_modified");
    const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM events").first<number>("n");
    expect(n).toBe(3);
  });

  it("別のソースに同じイベントがあれば統合し、中止を反映する", async () => {
    const kobe = await env.DB.prepare("SELECT * FROM sources WHERE id = 's-kobe-cc-calendar'").first<SourceRow>();
    const changed = fx("kobe-cc.html").replace("第35回ポリマー材料フォーラム</a>", "【中止】第35回ポリマー材料フォーラム</a>");
    const r = await crawlSource(env, kobe!, { fetchFn: fakeFetch({ "https://kobe-cc.jp/ja/visitors/upcoming-events/": changed }), budget: { remaining: 45 }, sleep: noSleep });
    expect(r.store).toMatchObject({ created: 0, updated: 1 });
    const res = await call("/v1/events?from=2026-12-01&q=ポリマー&include_cancelled=true");
    const body: any = await res.json();
    expect(body.items).toHaveLength(1);
    expect(body.items[0].status).toBe("cancelled");
    // 中止は既定の検索から外れる
    const res2: any = await (await call("/v1/events?from=2026-12-01&q=ポリマー")).json();
    expect(res2.items).toHaveLength(0);
  });

  it("robots.txt で禁止されたページは取りに行かない", async () => {
    const log: string[] = [];
    const s = { ...(await env.DB.prepare("SELECT * FROM sources WHERE id = 's-gco-calendar'").first<SourceRow>())!, url: "https://www.gco.co.jp/private/event/", config: "{}" };
    const r = await crawlSource(env, s, { fetchFn: fakeFetch({}, log), budget: { remaining: 45 }, sleep: noSleep });
    expect(r.outcome).toBe("robots_disallowed");
    expect(log.filter((u) => !u.endsWith("robots.txt"))).toHaveLength(0);
  });

  it("Cron は active なソースだけを回し、未対応のソースは回さない", async () => {
    const log: string[] = [];
    await env.DB.prepare("UPDATE sources SET next_fetch_at = NULL").run();
    const out = await runScheduledCrawl(env, { fetchFn: fakeFetch({ "https://www.gco.co.jp/event/": fx("gco.html") }, log), sleep: noSleep });
    const active = (await env.DB.prepare("SELECT id FROM sources WHERE status = 'active'").all<{ id: string }>()).results.map((r) => r.id);
    expect(out.length).toBeGreaterThan(0);
    for (const o of out) expect(active).toContain(o.sourceId);
    expect(out.map((o) => o.sourceId)).toContain("s-gco-calendar");
    expect(log.some((u) => u.includes("intex") || u.includes("miyakomesse"))).toBe(false);
  });
});

describe("REST API", () => {
  it("エリア名とジャンル名で絞り込める", async () => {
    const body: any = await (await call("/v1/events?from=2026-12-01&area=関西&genre=学術・学会")).json();
    expect(body.query.area).toBe("jp-kansai");
    expect(body.items.length).toBeGreaterThan(0);
    for (const e of body.items) expect(e.genres.some((g: any) => g.id.startsWith("academic"))).toBe(true);
  });

  it("知らないエリアは 400 で一覧の場所を案内する", async () => {
    const res = await call("/v1/events?area=火星");
    expect(res.status).toBe(400);
    expect(((await res.json()) as any).error.message).toContain("/v1/taxonomy/areas");
  });

  it("ページングはカーソル方式", async () => {
    const p1: any = await (await call("/v1/events?from=2026-12-01&limit=2&include_cancelled=true")).json();
    expect(p1.items).toHaveLength(2);
    expect(p1.next_cursor).toBeTruthy();
    const p2: any = await (await call(`/v1/events?from=2026-12-01&limit=2&include_cancelled=true&cursor=${p1.next_cursor}`)).json();
    const ids = new Set([...p1.items, ...p2.items].map((e: any) => e.id));
    expect(ids.size).toBe(p1.items.length + p2.items.length);
  });

  it("詳細は出典と変更履歴を含み、JSON-LD でも取れる", async () => {
    const list: any = await (await call("/v1/events?from=2026-12-01&q=肺癌")).json();
    const id = list.items[0].id;
    const d: any = await (await call(`/v1/events/${id}`)).json();
    expect(d.sources[0].source_id).toBe("s-kobe-cc-calendar");
    expect(d.changes[0].change_type).toBe("created");
    const ld: any = await (await call(`/v1/events/${id}`, { headers: { Accept: "application/ld+json" } })).json();
    expect(ld["@type"]).toBe("EducationEvent");
    expect(ld.startDate).toBe("2026-12-03");
    expect(ld.location.geo.latitude).toBeCloseTo(34.67, 1);
  });

  it("iCal は終日イベントの DTEND を翌日にし、UID を固定する", async () => {
    const list: any = await (await call("/v1/events?from=2026-12-01&q=肺癌")).json();
    const id = list.items[0].id;
    const text = await (await call(`/v1/events/${id}.ics`)).text();
    expect(text).toContain("DTSTART;VALUE=DATE:20261203");
    expect(text).toContain("DTEND;VALUE=DATE:20261206");
    expect(text).toContain(`UID:${id}@expograph.example`);
    expect(text.split("\r\n").every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
  });

  it("ウォッチを作り、iCal 購読と差分取得ができる", async () => {
    const res = await call("/v1/watches", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "神戸の学会", query: { area: "兵庫", genre: "academic" }, ical_mode: "first_day" }) });
    expect(res.status).toBe(201);
    const w: any = await res.json();
    expect(w.ical_url).toMatch(/^https:\/\/expograph\.example\/w\/[0-9a-f]+\.ics$/);
    const icsText = await (await call(new URL(w.ical_url).pathname)).text();
    expect(icsText).toContain("X-WR-CALNAME:神戸の学会");
    const unauth = await call(`/v1/watches/${w.id}/changes`);
    expect(unauth.status).toBe(401);
    const ch: any = await (await call(`/v1/watches/${w.id}/changes?since=2000-01-01T00:00:00Z`, { headers: { Authorization: `Bearer ${w.token}` } })).json();
    expect(ch.items.length).toBeGreaterThan(0);
    expect(ch.items.map((i: any) => i.change)).toContain("cancelled");
  });

  it("ウォッチの条件が長すぎると 400、同じ送信元の作成が上限を超えると 429", async () => {
    const tooLong = await call("/v1/watches", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query: { q: "あ".repeat(201) } }) });
    expect(tooLong.status).toBe(400);
    const headers = { "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.99" };
    let last = 0;
    for (let i = 0; i < 21; i++) {
      const r = await call("/v1/watches", { method: "POST", headers, body: JSON.stringify({ query: { genre: "academic" } }) });
      last = r.status;
      if (i < 20) expect(last).toBe(201);
    }
    expect(last).toBe(429);
  });

  it("不正な % エンコードの URL は 500 ではなく 400 を返す", async () => {
    const res = await call("/v1/events/%E0%A4%A");
    expect(res.status).toBe(400);
  });

  it("llms.txt・OpenAPI・ソース一覧・一覧ページを返す", async () => {
    expect(await (await call("/llms.txt")).text()).toContain("https://expograph.example/mcp");
    // 多言語版の案内（英語・韓国語・繁体字・簡体字）も同じ案内を返す
    for (const [path, marker] of [["/llms.en.txt", "Events running during the stay"], ["/llms.ko.txt", "체류 중에 열리고 있는 것"], ["/llms.zh-Hant.txt", "停留期間正在舉辦的"], ["/llms.zh-Hans.txt", "停留期间正在举办的"]] as const) {
      const body = await (await call(path)).text();
      expect(body).toContain("https://expograph.example/mcp");
      expect(body).toContain("starts_from");
      expect(body).toContain(marker);
    }
    const spec: any = await (await call("/openapi.json")).json();
    expect(spec.paths["/v1/events"].get.operationId).toBe("searchEvents");
    const src: any = await (await call("/v1/sources")).json();
    expect(src.summary.unsupported).toBeGreaterThan(0);
    const srcJson: any = await (await call("/v1/sources.json")).json();
    expect(srcJson.summary.total).toBe(src.summary.total);
    expect(srcJson.by_category.venue.total).toBeGreaterThan(0);
    expect(srcJson.by_category.organizer.total).toBeGreaterThan(0);
    expect(srcJson.venues.total).toBeGreaterThanOrEqual(srcJson.venues.crawled);
    expect(srcJson.venues_by_region.kansai.active).toBeGreaterThan(0);
    expect(srcJson.items.find((i: any) => i.id === "s-jsme").category).toBe("organizer");
    expect(srcJson.items.find((i: any) => i.id === "s-kobe-u").category).toBe("institution");
    const html = await (await call("/?from=2026-12-01")).text();
    expect(html).toContain("第67回日本肺癌学会学術集会");
  });

  it("イベントごとのページに OGP と JSON-LD を付ける", async () => {
    const list: any = await (await call("/v1/events?from=2026-12-01&q=肺癌")).json();
    const id = list.items[0].id;
    expect(id).toMatch(/^[0-9a-z]{16}$/);
    const res = await call(`/e/${id}/`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain(`<meta property="og:url" content="https://expograph.example/e/${id}/">`);
    expect(html).toContain('<meta property="og:title" content="第67回日本肺癌学会学術集会 | ExpoGraph">');
    expect(html).toContain("2026年12月3日（木）〜5日（土）");
    expect(html).toContain('"@type":"');
    expect(html).toContain("calendar.google.com");
    const redirect = await call(`/e/${id}`);
    expect(redirect.status).toBe(301);
    expect((await call("/e/nonexistent/")).status).toBe(404);
  });

  it("埋め込み一覧とサイトマップ", async () => {
    const embed = await call("/embed/");
    expect(embed.status).toBe(200);
    expect(embed.headers.get("Content-Security-Policy")).toContain("frame-ancestors");
    expect(await (await call("/embed/help/")).text()).toContain("貼り付け用のコード");
    expect(await (await call("/sitemap.xml")).text()).toContain("<sitemapindex");
    expect(await (await call("/sitemap-events-1.xml")).text()).toContain("<urlset");
  });
});

describe("MCP", () => {
  const rpc = async (body: unknown) => call("/mcp", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify(body) });

  it("initialize と tools/list", async () => {
    const init: any = await (await rpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } })).json();
    expect(init.result.protocolVersion).toBe("2025-06-18");
    expect(init.result.serverInfo.name).toBe("expograph");
    const note = await rpc({ jsonrpc: "2.0", method: "notifications/initialized" });
    expect(note.status).toBe(202);
    const list: any = await (await rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" })).json();
    expect(list.result.tools.map((t: any) => t.name)).toEqual(["search_events", "get_event", "get_share_packet", "list_areas", "list_genres", "find_venues", "get_ics", "create_watch", "get_watch_changes", "send_feedback"]);
  });

  it("search_events は 1 件 1 行の要約を返し、get_ics で iCal にできる", async () => {
    const r: any = await (await rpc({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "search_events", arguments: { area: "関西", from: "2026-12-01", q: "肺癌" } } })).json();
    expect(r.result.isError).toBe(false);
    expect(r.result.content[0].text).toContain("第67回日本肺癌学会学術集会");
    const id = r.result.structuredContent.items[0].id;
    const ics: any = await (await rpc({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "get_ics", arguments: { ids: [id] } } })).json();
    expect(ics.result.structuredContent.ics).toMatch(/^BEGIN:VCALENDAR[\s\S]*BEGIN:VEVENT[\s\S]*END:VCALENDAR\r\n$/);
  });

  it("間違った入力はツールのエラーとして返す", async () => {
    const r: any = await (await rpc({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "search_events", arguments: { area: "火星" } } })).json();
    expect(r.result.isError).toBe(true);
    const u: any = await (await rpc({ jsonrpc: "2.0", id: 6, method: "nope" })).json();
    expect(u.error.code).toBe(-32601);
  });

  it("バッチが 11 件を超えると 400", async () => {
    const batch = Array.from({ length: 11 }, (_, i) => ({ jsonrpc: "2.0", id: i + 1, method: "tools/list" }));
    const res = await rpc(batch);
    expect(res.status).toBe(400);
  });

  it("リソースとプロンプト", async () => {
    const res: any = await (await rpc({ jsonrpc: "2.0", id: 7, method: "resources/read", params: { uri: "expograph://taxonomy/genres" } })).json();
    expect(JSON.parse(res.result.contents[0].text).items.length).toBeGreaterThan(10);
    const p: any = await (await rpc({ jsonrpc: "2.0", id: 8, method: "prompts/get", params: { name: "plan_search_from_preferences", arguments: { preferences: "来月の関西の製造業の展示会" } } })).json();
    expect(p.result.messages[0].content.text).toContain("来月の関西の製造業の展示会");
  });

  it("滞在日程のプロンプト（plan_trip_events）は2通りの検索手順を返す", async () => {
    const list: any = await (await rpc({ jsonrpc: "2.0", id: 9, method: "prompts/list" })).json();
    expect(list.result.prompts.map((x: any) => x.name)).toContain("plan_trip_events");
    const p: any = await (await rpc({ jsonrpc: "2.0", id: 10, method: "prompts/get", params: { name: "plan_trip_events", arguments: { destination: "関西", stay_from: "2027-01-10", stay_to: "2027-01-20" } } })).json();
    const text = p.result.messages[0].content.text;
    expect(text).toContain("関西");
    expect(text).toContain("from=2027-01-10");
    expect(text).toContain("starts_from=2027-01-10");
    expect(text).toContain("starts_to=2027-01-20");
  });
});

describe("要望の受付と接続手順", () => {
  const post = (body: unknown, headers: Record<string, string> = {}) =>
    call("/v1/feedback", { method: "POST", headers: { "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.9", ...headers }, body: JSON.stringify(body) });

  it("REST で受け付け、生の IP は保存しない", async () => {
    const r = await post({ kind: "add_venue", message: "大阪産業創造館のセミナーも載せてほしい", url: "https://www.sansokan.jp/events/" });
    expect(r.status).toBe(201);
    const row: any = await env.DB.prepare("SELECT * FROM feedback ORDER BY created_at DESC LIMIT 1").first();
    expect(row).toMatchObject({ kind: "add_venue", via: "rest", status: "new", url: "https://www.sansokan.jp/events/" });
    expect(JSON.stringify(row)).not.toContain("203.0.113.9");
  });

  it("入力の誤りは 400", async () => {
    expect((await post({ kind: "spam", message: "あいうえおかきくけこ" })).status).toBe(400);
    expect((await post({ kind: "other", message: "短" })).status).toBe(400);
    expect((await post({ kind: "other", message: "x".repeat(2001) })).status).toBe(400);
    expect((await post({ kind: "other", message: "URL が壊れている", url: "javascript:alert(1)" })).status).toBe(400);
  });

  it("同じ送信元からは 1 日 20 件まで", async () => {
    const ip = { "CF-Connecting-IP": "198.51.100.7" };
    for (let i = 0; i < 20; i++) expect((await post({ kind: "other", message: `連投のテスト ${i}` }, ip)).status).toBe(201);
    expect((await post({ kind: "other", message: "21 件目のテスト" }, ip)).status).toBe(429);
  });

  it("MCP の send_feedback から送ると via=mcp で残る", async () => {
    const r: any = await (
      await call("/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json", "User-Agent": "test-agent/1.0" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "send_feedback", arguments: { kind: "fix_event", message: "肺癌学会の会期が 1 日ずれている" } } }),
      })
    ).json();
    expect(r.result.isError).toBe(false);
    const row: any = await env.DB.prepare("SELECT * FROM feedback WHERE kind = 'fix_event'").first();
    expect(row).toMatchObject({ via: "mcp", client: "test-agent/1.0" });
  });

  it("接続手順のページに MCP の URL とコピペ文がある", async () => {
    const r = await call("/connect/");
    expect(r.status).toBe(200);
    const body = await r.text();
    expect(body).toContain("claude mcp add --transport http expograph https://expograph.example/mcp");
    expect(body).toContain("https://expograph.example/llms.txt");
    expect(body).toContain("send_feedback");
    expect((await call("/connect")).status).toBe(301);
  });
});

describe("選んだイベントをカレンダーに登録", () => {
  it("一覧にチェックボックスと「カレンダーに登録」があり、一括購読のリンクは無い", async () => {
    // 開始日を固定して呼ぶ（既定は当日になるため、フィクスチャの会期を過ぎると一覧が空になり日付依存で落ちる）
    const body = await (await call("/?from=2026-12-01")).text();
    expect(body).toContain('class="pick-box"');
    expect(body).toContain("カレンダーに登録");
    expect(body).not.toContain("iCal で購読");
    // 検索条件は localStorage にだけ保存する（Cookie は使わない）
    expect(body).toContain('id="f-save"');
    expect(body).toContain("localStorage");
    expect(body).not.toContain("document.cookie");
    // 全国の地方・都道府県を選べる
    expect(body).toContain('value="r-kanto"');
    expect(body).toContain('value="13"');
  });

  it("ids で選んだものだけを 1 つの .ics にし、ダウンロードさせる", async () => {
    const list: any = await (await call("/v1/events?from=2026-01-01&limit=3")).json();
    const ids = list.items.slice(0, 2).map((e: any) => e.id);
    const r = await call(`/v1/events.ics?ids=${ids.join(",")},nope&download=1`);
    expect(r.status).toBe(200);
    expect(r.headers.get("Content-Disposition")).toMatch(/^attachment/);
    const text = await r.text();
    expect(text.match(/BEGIN:VEVENT/g)?.length).toBe(2);
    expect((await call("/v1/events.ics?ids=nope")).status).toBe(404);
    expect((await call(`/v1/events.ics?ids=${Array.from({ length: 101 }, (_, i) => `x${i}`).join(",")}`)).status).toBe(400);
  });
});

describe("利用統計（個人を特定しない集計）", () => {
  const points: { indexes?: string[]; blobs?: string[]; doubles?: number[] }[] = [];
  beforeAll(() => {
    env.USAGE = { writeDataPoint: (p: any) => points.push(p) } as unknown as AnalyticsEngineDataset;
  });

  it("REST の検索は条件と取得されたイベントを記録し、IP や User-Agent の原文は残さない", async () => {
    points.length = 0;
    await call("/v1/events?from=2026-12-01&q=ポリマー 090-1234-5678&pref=28", { headers: { "CF-Connecting-IP": "203.0.113.7", "User-Agent": "curl/8.5" } });
    const search = points.find((p) => p.blobs?.[0] === "search")!;
    expect(search.blobs!.slice(0, 6)).toEqual(["search", "api", "script", "ポリマー [num]", "", "pref:28"]);
    expect(JSON.stringify(points)).not.toContain("203.0.113.7");
    expect(JSON.stringify(points)).not.toContain("curl/8.5");
  });

  it("MCP 経由はツール名と経路 mcp で記録する", async () => {
    points.length = 0;
    await call("/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": "claude-code/2.1" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "search_events", arguments: { q: "学会", from: "2026-12-01" } } }),
    });
    expect(points.find((p) => p.blobs?.[0] === "mcp_tool")?.blobs?.slice(0, 3)).toEqual(["mcp_tool", "mcp", "claude"]);
    expect(points.find((p) => p.blobs?.[0] === "search")?.blobs?.slice(1, 4)).toEqual(["mcp", "claude", "学会"]);
  });

  it("一覧ページからのビーコンを受けて 204 を返す", async () => {
    points.length = 0;
    const r = await call("/v1/usage", { method: "POST", body: JSON.stringify({ kind: "search", pref: "r-kanto", q: "AI", count: 3 }) });
    expect(r.status).toBe(204);
    expect(points[0].blobs!.slice(0, 6)).toEqual(["search", "web", "other", "ai", "", "region:kanto"]);
    expect((await call("/v1/usage", { method: "POST", body: "not json" })).status).toBe(204);
  });

  it("ビーコンの上限は記録するものだけを数え、超えたら記録せず 204", async () => {
    const ip = { "CF-Connecting-IP": "198.51.100.44" };
    const rows = async () => (await env.DB.prepare("SELECT sender_hash, n FROM daily_counters WHERE scope = 'usage'").all<{ sender_hash: string; n: number }>()).results;
    const before = new Map((await rows()).map((r) => [r.sender_hash, r.n]));
    // 壊れた本文・記録しない種類では D1 に書かない
    expect((await call("/v1/usage", { method: "POST", headers: ip, body: "not json" })).status).toBe(204);
    expect((await call("/v1/usage", { method: "POST", headers: ip, body: JSON.stringify({ kind: "view" }) })).status).toBe(204);
    expect(new Map((await rows()).map((r) => [r.sender_hash, r.n]))).toEqual(before);
    points.length = 0;
    expect((await call("/v1/usage", { method: "POST", headers: ip, body: JSON.stringify({ kind: "search", q: "AI" }) })).status).toBe(204);
    expect(points).toHaveLength(1);
    const mine = (await rows()).filter((r) => !before.has(r.sender_hash));
    expect(mine).toEqual([{ sender_hash: mine[0]?.sender_hash, n: 1 }]);
    // 上限に達したら記録しない
    await env.DB.prepare("UPDATE daily_counters SET n = ?1 WHERE scope = 'usage' AND sender_hash = ?2").bind(USAGE_PER_SENDER_PER_DAY, mine[0].sender_hash).run();
    points.length = 0;
    expect((await call("/v1/usage", { method: "POST", headers: ip, body: JSON.stringify({ kind: "search", q: "AI" }) })).status).toBe(204);
    expect(points).toHaveLength(0);
  });

  it("一覧ページはビーコンを送り、フッターからプライバシーポリシーに行ける", async () => {
    const body = await (await call("/")).text();
    expect(body).toContain("sendBeacon");
    expect(body).toContain("/privacy/");
    const p = await (await call("/privacy/")).text();
    expect(p).toContain("IP アドレス");
  });
});

describe("ChatGPT・Claude のアプリ一覧への掲載準備", () => {
  it("プライバシーポリシー・利用規約・サポートのページがあり、フッターから行ける", async () => {
    const top = await (await call("/")).text();
    for (const path of ["/privacy/", "/terms/", "/support/"]) {
      expect(top).toContain(`https://expograph.example${path}`);
      const r = await call(path);
      expect(r.status).toBe(200);
      expect(await r.text()).toContain('lang="en"');
      expect((await call(path.slice(0, -1))).status).toBe(301);
    }
    const privacy = await (await call("/privacy/")).text();
    for (const w of ["保存期間", "第三者", "会話の内容", "Retention", "Contact"]) expect(privacy).toContain(w);
    const sitemap = await (await call("/sitemap-pages.xml")).text();
    expect(sitemap).toContain("https://expograph.example/terms/");
  });

  it("OpenAI のドメイン確認の値は設定したときだけ返す", async () => {
    expect((await call("/.well-known/openai-apps-challenge")).status).toBe(404);
    const withToken = { ...env, OPENAI_APPS_CHALLENGE: "abc123\n" };
    const r = await worker.fetch(new Request("http://test.local/.well-known/openai-apps-challenge"), withToken);
    expect(r.status).toBe(200);
    expect(await r.text()).toBe("abc123");
  });

  it("すべてのツールに title と readOnlyHint / destructiveHint があり、名前は 64 文字以内", async () => {
    const r: any = await (await call("/mcp", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) })).json();
    expect(r.result.tools.length).toBeGreaterThan(0);
    for (const t of r.result.tools) {
      expect(t.name.length).toBeLessThanOrEqual(64);
      expect(t.title).toBeTruthy();
      expect(typeof t.annotations.readOnlyHint).toBe("boolean");
      if (!t.annotations.readOnlyHint) expect(typeof t.annotations.destructiveHint).toBe("boolean");
      expect(typeof t.annotations.openWorldHint).toBe("boolean");
    }
  });
});

describe("描画が必要なソース（Browser Rendering）", () => {
  it("config.render のソースは本文を描画して読み、robots.txt は通常どおり守る", async () => {
    const src = await env.DB.prepare("SELECT * FROM sources WHERE id = 's-quintbridge'").first<SourceRow>();
    const fetched: string[] = [];
    const rendered: string[] = [];
    const renderer = {
      render: async (url: string) => {
        rendered.push(url);
        return { status: 200, html: `<ul><li><span>2027年1月20日</span><a href="https://www.quintbridge.jp/event/detail/1.html">共創ピッチ 2027</a></li></ul>` };
      },
      close: async () => {},
    };
    const r = await crawlSource(env, { ...src!, content_hash: null }, { fetchFn: fakeFetch({}, fetched), budget: { remaining: 45 }, sleep: noSleep, renderer });
    expect(r.outcome).toBe("ok");
    expect(rendered).toEqual(["https://www.quintbridge.jp/event/"]);
    expect(fetched).toEqual(["https://www.quintbridge.jp/robots.txt"]);
    const body: any = await (await call("/v1/events?q=共創ピッチ&from=2027-01-01")).json();
    expect(body.items[0].venue.id).toBe("v-quintbridge");
  });

  it("描画の仕組みが無い環境ではエラーとして記録し、ほかのソースは止めない", async () => {
    const src = await env.DB.prepare("SELECT * FROM sources WHERE id = 's-miraikan'").first<SourceRow>();
    const r = await crawlSource(env, src!, { fetchFn: fakeFetch({}), budget: { remaining: 45 }, sleep: noSleep });
    expect(r.outcome).toBe("error");
    expect(r.message).toContain("Browser Rendering");
  });
});

describe("一覧を POST で読み込むソース（config.listRequest）", () => {
  it("みやこめっせは窓口へ件数を指定して POST し、描画せずに全件を保存する", async () => {
    const src = await env.DB.prepare("SELECT * FROM sources WHERE id = 's-miyakomesse'").first<SourceRow>();
    const calls: { url: string; method: string; body?: string; type?: string }[] = [];
    const fetchFn = async (input: Request | string, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.url;
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({ url, method: init?.method ?? "GET", body: init?.body as string | undefined, type: headers["Content-Type"] });
      if (url.endsWith("/robots.txt")) return new Response("not found", { status: 404 });
      if (url === "https://www.miyakomesse.jp/event/js/apiRequest.php" && init?.method === "POST") {
        return new Response(fx("miyakomesse-list.html"), { status: 200, headers: { "content-type": "text/html; charset=UTF-8" } });
      }
      return new Response("", { status: 200 });
    };
    const r = await crawlSource(env, { ...src!, content_hash: null }, { fetchFn, budget: { remaining: 45 }, sleep: noSleep });
    expect(r.outcome).toBe("ok");
    const page = calls.filter((c) => !c.url.endsWith("/robots.txt"));
    expect(page).toEqual([{ url: "https://www.miyakomesse.jp/event/js/apiRequest.php", method: "POST", body: "limit=100&start=0", type: "application/x-www-form-urlencoded; charset=UTF-8" }]);
    const body: any = await (await call("/v1/events?venue_id=v-miyakomesse&from=2027-01-01&limit=50")).json();
    const names = body.items.map((e: any) => e.name);
    expect(names).toContain("第7回「掌の会」展");
    expect(names).toContain("第2回 京の甘いもん市 ~可愛いもんもあるよ~");
    expect(names.some((n: string) => n.includes("休館"))).toBe(false);
    // 出典は人が見る一覧のページ
    expect(body.items.find((e: any) => e.name === "第7回「掌の会」展").source_url).toBe("https://www.miyakomesse.jp/event/");
  });
});

describe("中継取得（NAS など国内の端末から）", () => {
  const auth = { Authorization: "Bearer relay-secret" };
  beforeAll(() => {
    env.RELAY_TOKEN = "relay-secret";
  });

  it("トークンが無ければ 401、合っていれば取得してほしい URL を返す", async () => {
    expect((await call("/relay/plan")).status).toBe(401);
    const r: any = await (await call("/relay/plan", { headers: auth })).json();
    const intex = r.items.find((i: any) => i.source_id === "s-intex-osaka");
    expect(intex.urls).toEqual(["https://www.intex-osaka.com/", "https://www.intex-osaka.com/jp/event/ajax_search/?is_holding=1", "https://www.intex-osaka.com/jp/event/ajax_search/?is_holding=1&page=2", "https://www.intex-osaka.com/jp/event/ajax_search/?is_holding=1&page=3", "https://www.intex-osaka.com/jp/event/ajax_search/?is_holding=1&page=4", "https://www.intex-osaka.com/jp/event/ajax_search/?is_holding=1&page=5"]);
    expect(intex.robots).toEqual(["https://www.intex-osaka.com/robots.txt"]);
    // 構造を調べる段階の学会は、一覧の候補ページも一緒に頼む
    const ipsj = r.items.find((i: any) => i.source_id === "s-ipsj");
    expect(ipsj.urls).toEqual(["https://www.ipsj.or.jp/"]);
    expect(r.items.map((i: any) => i.source_id)).toEqual(expect.arrayContaining(["s-ieice"]));
    // 一覧を JavaScript で読み込む日本化学会は、読み込み先を調べるためスクリプトも頼む
    expect(r.items.find((i: any) => i.source_id === "s-csj").urls).toContain("https://www.chemistry.or.jp/event/calendar/events.json");
  });

  it("送られたページを通常の巡回と同じように抽出・保存する", async () => {
    const html = `<div class="event-banner-box"><div class="held-period"><div class="start-date"><p>2027</p><p>2/4<span>THU.</span></p></div><div class="last-date"><p>2027</p><p>2/6<span>SAT.</span></p></div></div><h3 class="event-ttl">関西ものづくりワールド2027</h3><div class="detail-set-txt"><a href="https://www.intex-osaka.com/event/1">詳細</a></div></div><script src="/js/calendar.js"></script><script>fetch("/api/events.json?m=12")</script>`;
    const res = await call("/relay/ingest", {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ source_id: "s-intex-osaka", pages: [{ url: "https://www.intex-osaka.com/robots.txt", status: 404, body: "" }, { url: "https://www.intex-osaka.com/", status: 200, body: html }] }),
    });
    const out: any = await res.json();
    expect(out.outcome).toBe("ok");
    const body: any = await (await call("/v1/events?q=関西ものづくりワールド&from=2027-01-01")).json();
    expect(body.items[0].venue.id).toBe("v-intex-osaka");
    // relay-outline は保存したページの生データが読めるので、トークンなしでは開けない
    const noauth = await call("/v1/sources/s-intex-osaka/relay-outline");
    expect(noauth.status).toBe(401);
    const outline: any = await (await call("/v1/sources/s-intex-osaka/relay-outline", { headers: auth })).json();
    expect(outline.items[0].outline).toContain("関西ものづくりワールド2027");
    const sel: any = await (await call("/v1/sources/s-intex-osaka/relay-outline?select=.event-ttl&url=" + encodeURIComponent("https://www.intex-osaka.com/"), { headers: auth })).json();
    expect(sel.items).toHaveLength(1);
    expect(sel.items[0].outline).toBe('h3.event-ttl "関西ものづくりワールド2027"');
    // 一覧を JavaScript で読み込むページのため、スクリプトとデータの取得先らしい URL も出す
    expect(outline.items[0].scripts).toEqual(["src /js/calendar.js", "inline /api/events.json?m=12"]);
    // スクリプトそのものを中継したときは、中の URL らしい文字列を出す
    await call("/relay/ingest", {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ source_id: "s-csj", pages: [{ url: "https://www.chemistry.or.jp/js/kagakukai.js", status: 200, body: 'var u = "/event/calendar/data/" + ym + ".json"; $.get("/cgi-bin/calendar.php?y=" + y);' }] }),
    });
    const js: any = await (await call("/v1/sources/s-csj/relay-outline", { headers: auth })).json();
    expect(js.items.find((i: any) => i.url.endsWith("kagakukai.js")).scripts).toEqual(["js /event/calendar/data/", "js .json", "js /cgi-bin/calendar.php?y="]);
    // 取り込んだソースは次の時期まで plan に出ない（all=1 なら出る）
    const plan: any = await (await call("/relay/plan", { headers: auth })).json();
    expect(plan.items.map((i: any) => i.source_id)).not.toContain("s-intex-osaka");
    const all: any = await (await call("/relay/plan?all=1", { headers: auth })).json();
    expect(all.items.map((i: any) => i.source_id)).toContain("s-intex-osaka");
  });

  it("NAS が取れなかった（403 など）ことを送ると、ソースの last_error に残る", async () => {
    const res = await call("/relay/ingest", {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ source_id: "s-ipsj", pages: [{ url: "https://www.ipsj.or.jp/", status: 403, body: "" }] }),
    });
    const out: any = await res.json();
    expect(out.outcome).not.toBe("ok");
    const row: any = await env.DB.prepare("SELECT last_error, next_fetch_at FROM sources WHERE id = 's-ipsj'").first();
    expect(row.last_error).toContain("403");
    expect(row.next_fetch_at).not.toBeNull();
  });

  it("ソースのサイト以外のページや、中継でないソースは受け取らない", async () => {
    const post = (b: unknown) => call("/relay/ingest", { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify(b) });
    expect((await post({ source_id: "s-intex-osaka", pages: [{ url: "https://evil.example/", status: 200, body: "x" }] })).status).toBe(400);
    expect((await post({ source_id: "s-gco-calendar", pages: [] })).status).toBe(404);
  });

  it("Cron の巡回は中継のソースを取りに行かない", async () => {
    await env.DB.prepare("UPDATE sources SET next_fetch_at = NULL WHERE id = 's-intex-osaka'").run();
    const log: string[] = [];
    await runScheduledCrawl(env, { fetchFn: fakeFetch({}, log), sleep: noSleep });
    expect(log.some((u) => u.includes("intex-osaka"))).toBe(false);
  });

  it("中継のソースは Cron の件数の枠を使わない（取れない中継ソースがあっても通常の巡回が進む）", async () => {
    // 中継のソースを最優先にしておく（修正前はこれが枠の 1 件を取り、何も巡回しなかった）
    await env.DB.prepare("UPDATE sources SET next_fetch_at = NULL, priority = -1 WHERE id = 's-intex-osaka'").run();
    await env.DB.prepare("UPDATE sources SET next_fetch_at = NULL WHERE id = 's-gco-calendar'").run();
    const log: string[] = [];
    await runScheduledCrawl({ ...env, SOURCES_PER_RUN: "1" } as typeof env, { fetchFn: fakeFetch({}, log), sleep: noSleep });
    expect(log.some((u) => u.includes("intex-osaka"))).toBe(false);
    expect(log.length).toBeGreaterThan(0);
  });
});
