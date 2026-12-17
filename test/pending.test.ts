import { describe, it, expect, beforeAll } from "vitest";
import { createTestDb } from "../scripts/sqlite-d1";
import worker from "../src/index";
import { storeEvents, loadLookup, normalizeEvent, isIndependent, PLATFORM_ONLY_CONFIDENCE_CAP } from "../src/ingest/store";
import { sourceCategory, type SourceRow } from "../src/db";
import type { Env } from "../src/env";

let env: Env;
const call = async (path: string) => (await worker.fetch(new Request("http://test.local" + path), env)).json() as Promise<any>;
const src = (id: string) => env.DB.prepare("SELECT * FROM sources WHERE id = ?1").bind(id).first<SourceRow>() as Promise<SourceRow>;

beforeAll(() => {
  env = { DB: createTestDb(), PUBLIC_BASE_URL: "https://expograph.example", CONTACT_URL: "https://expograph.example/about" };
});

describe("会場未定の保留", () => {
  it("府県が分からないイベントも捨てずに保留する（公開の検索には出さない）", async () => {
    const iee = await src("s-iee");
    const lookup = await loadLookup(env.DB);
    const r = await storeEvents(env.DB, iee, [{ name: "第99回 電気材料技術シンポジウム", start: "2099-03-10", end: "2099-03-11", extractor: "html:selectors", url: "https://www.iee.jp/event/99/" }], iee.url, lookup);
    expect(r.created).toBe(1);

    const pub = await call("/v1/events?q=電気材料技術シンポジウム&from=2099-01-01");
    expect(pub.items).toHaveLength(0);
    const only = await call("/v1/events?q=電気材料技術シンポジウム&from=2099-01-01&pending=only");
    expect(only.items).toHaveLength(1);
    expect(only.items[0].pref_code).toBeNull();
    const sources = await call("/v1/sources");
    expect(sources.summary.pending_events).toBeGreaterThanOrEqual(1);
  });

  it("会場側で同じイベントが見つかったら府県が入り、公開に回る", async () => {
    const kobe = await src("s-kobe-cc-calendar");
    const lookup = await loadLookup(env.DB);
    const r = await storeEvents(env.DB, kobe, [{ name: "第99回 電気材料技術シンポジウム", start: "2099-03-10", end: "2099-03-11", venueName: "神戸国際展示場", extractor: "html:table" }], kobe.url, lookup);
    expect(r.updated + r.created).toBe(1);
    expect(r.created).toBe(0);
    const pub = await call("/v1/events?q=電気材料技術シンポジウム&from=2099-01-01");
    expect(pub.items).toHaveLength(1);
    expect(pub.items[0].pref_code).toBe("28");
    // 主催者と会場という別々のサイトで確認できた
    expect(pub.items[0].confidence).toBeGreaterThanOrEqual(0.9);
    const ch = await env.DB.prepare("SELECT fields FROM event_changes WHERE change_type = 'updated' ORDER BY changed_at DESC LIMIT 1").first<string>("fields");
    expect(JSON.parse(ch!)).toContain("pref_code");
  });

  it("オンライン開催は府県が無くても通常どおり出る", async () => {
    const iee = await src("s-iee");
    const lookup = await loadLookup(env.DB);
    await storeEvents(env.DB, iee, [{ name: "電気学会 オンライン講習会2099", start: "2099-04-01", end: "2099-04-01", attendanceMode: "online", extractor: "html:selectors" }], iee.url, lookup);
    const pub = await call("/v1/events?q=オンライン講習会2099&from=2099-01-01");
    expect(pub.items).toHaveLength(1);
  });

  it("pending の値が不正なら 400", async () => {
    const res = await worker.fetch(new Request("http://test.local/v1/events?pending=maybe"), env);
    expect(res.status).toBe(400);
  });
});

describe("申込プラットフォーム", () => {
  it("connpass・Doorkeeper は platform に分類する", async () => {
    expect(sourceCategory(await src("s-connpass-kansai"))).toBe("platform");
    expect(sourceCategory(await src("s-doorkeeper-kansai"))).toBe("platform");
    const s = await call("/v1/sources");
    expect(s.by_category.platform.total).toBeGreaterThanOrEqual(2);
  });

  it("プラットフォームだけで見つかったものは照合度に上限を付ける", async () => {
    const lookup = { venues: [], organizers: [] } as any;
    const ev = normalizeEvent(
      { name: "Osaka.js #99", start: "2099-01-20", startTime: "19:00", address: "大阪府大阪市北区", url: "https://x.doorkeeper.jp/events/1", extractor: "doorkeeper" },
      { venue_id: null, config: "{}", kind: "doorkeeper" },
      lookup,
      "2026-12-15",
    );
    expect(ev!.confidence).toBeLessThanOrEqual(PLATFORM_ONLY_CONFIDENCE_CAP);
  });

  it("主催者の一覧とプラットフォームは独立した確認に数えない（会場とは数える）", async () => {
    const connpass = await src("s-connpass-kansai");
    const iee = await src("s-iee");
    const kobe = await src("s-kobe-cc-calendar");
    expect(isIndependent(connpass, iee)).toBe(false);
    expect(isIndependent(iee, connpass)).toBe(false);
    expect(isIndependent(connpass, kobe)).toBe(true);
    expect(isIndependent(iee, kobe)).toBe(true);
  });
});

describe("日付が項目の外にある一覧（dateScope）", () => {
  it("dt の会期を、同じ dl の dd それぞれに付け、年は月の見出しから読む", async () => {
    const { extractCalendar } = await import("../src/ingest/extract/calendar");
    const html = `<main>
      <div class="panel"><h2>2027年6月スケジュール</h2><li><em>展示会</em><dl><dt>6月23日（水）・24日（木）</dt>
        <dd><a href="https://a.example/khs/">九州ホーム & ビルディングショー 2027</a></dd>
        <dd><a href="https://a.example/mente/">九州 建設開発総合展 2027</a></dd></dl></li></div>
      <div class="panel"><h2>2027年9月スケジュール</h2><ul><li><dl><dt>9月15日（水）〜17日（金）</dt>
        <dd><a href="https://inchem.example/">INCHEM TOKYO 2027</a></dd></dl></li></ul></div></main>`;
    const cfg = { mode: "selectors" as const, itemSelector: "div.panel dl dd", nameSelector: "a", linkSelector: "a", dateSelector: "dt", dateScope: "dl", yearSelector: "h2" };
    const ev = extractCalendar(html, cfg, { url: "https://www.jma.or.jp/schedule/", refDate: "2026-12-15" });
    expect(ev.map((e) => [e.name, e.start, e.end])).toEqual([
      ["九州ホーム & ビルディングショー 2027", "2027-06-23", "2027-06-24"],
      ["九州 建設開発総合展 2027", "2027-06-23", "2027-06-24"],
      ["INCHEM TOKYO 2027", "2027-09-15", "2027-09-17"],
    ]);
  });
});

describe("URL を共有する同時開催の展示会", () => {
  it("一覧の中で同じ URL が付いた別々の展示会を 1 つにまとめない", async () => {
    const jma = await src("s-jma-schedule");
    const lookup = await loadLookup(env.DB);
    const url = "https://toshiken.example/hkd/index.php";
    const r = await storeEvents(
      env.DB,
      jma,
      [
        { name: "第8回 北海道 建設開発総合展", start: "2099-10-06", end: "2099-10-07", url, extractor: "html:selectors" },
        { name: "第1回 クマ・害獣リスク対策展", start: "2099-10-06", end: "2099-10-07", url, extractor: "html:selectors" },
      ],
      jma.url,
      lookup,
    );
    expect(r.created).toBe(2);
  });
});

describe("Doorkeeper の取得", () => {
  it("トークンを Authorization で渡し、空のページまで全国分をたどる", async () => {
    const { crawlSource } = await import("../src/ingest/crawl");
    const dk = { ...(await src("s-doorkeeper-kansai")), status: "active" };
    expect(JSON.parse(dk.config).officialApi).toBe(true);
    const seen: { url: string; auth: string | null }[] = [];
    const fetchFn = async (input: Request | string, init?: RequestInit) => {
      const req = typeof input === "string" ? new Request(input, init) : input;
      // API 用ドメインの robots.txt は全体を拒否している（公式 API なので適用しない）
      if (req.url.endsWith("/robots.txt")) return new Response("User-Agent: *\nDisallow: /\n", { status: 200 });
      seen.push({ url: req.url, auth: req.headers.get("Authorization") });
      const page = new URL(req.url).searchParams.get("page");
      const body = page === "1" ? [{ event: { id: 9, title: "Kobe.rb #99", starts_at: "2099-02-01T10:00:00.000Z", venue_name: "神戸国際会議場", address: "兵庫県神戸市中央区港島中町6-9-1", public_url: "https://kobe.doorkeeper.jp/events/9", group: { name: "Kobe.rb" } } }] : [];
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    };
    const r = await crawlSource({ ...env, DOORKEEPER_TOKEN: "t0ken" }, dk as SourceRow, { fetchFn: fetchFn as any, budget: { remaining: 20 }, sleep: async () => {} });
    expect(r.outcome).toBe("ok");
    expect(seen.map((s) => new URL(s.url).searchParams.get("page"))).toEqual(["1", "2"]);
    expect(seen.every((s) => s.auth === "Bearer t0ken" && !new URL(s.url).searchParams.has("prefecture"))).toBe(true);
    const ev = await call("/v1/events?q=Kobe.rb&from=2099-01-01");
    expect(ev.items[0].confidence).toBeLessThanOrEqual(0.6);
  });
});

describe("connpass の取得", () => {
  it("技術系のキーワードと今月からの月で絞り、出典は connpass のイベントページにする", async () => {
    const { crawlSource } = await import("../src/ingest/crawl");
    const cp = await src("s-connpass-kansai");
    const cfg = JSON.parse(cp.config);
    expect(cfg.officialApi).toBe(true);
    expect(cfg.retainDaysAfterEnd).toBe(30);
    const seen: { url: string; key: string | null }[] = [];
    const fetchFn = async (input: Request | string, init?: RequestInit) => {
      const req = typeof input === "string" ? new Request(input, init) : input;
      if (req.url.endsWith("/robots.txt")) return new Response("User-agent: *\nDisallow: /\n", { status: 200 });
      seen.push({ url: req.url, key: req.headers.get("X-API-Key") });
      const body = { results_available: 1, results_returned: 1, events: [{ id: 77, title: "Python もくもく会 #99", started_at: "2099-03-01T13:00:00+09:00", ended_at: "2099-03-01T17:00:00+09:00", url: "https://pyosaka.connpass.com/event/77/", place: "グランフロント大阪", address: "大阪府大阪市北区大深町3-1", group: { title: "Python Osaka" } }] };
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    };
    const r = await crawlSource({ ...env, CONNPASS_API_KEY: "k3y" }, cp, { fetchFn: fetchFn as any, budget: { remaining: 20 }, sleep: async () => {} });
    expect(r.outcome).toBe("ok");
    // 今月の残り（ymd）→ 来月 → 再来月（ym）の 3 回
    expect(seen).toHaveLength(3);
    const u = new URL(seen[0].url);
    expect(seen[0].key).toBe("k3y");
    expect(u.searchParams.getAll("keyword_or")).toContain("Python");
    expect(u.searchParams.get("ymd")).toBeTruthy();
    expect(new URL(seen[1].url).searchParams.get("ym")).toMatch(/^\d{6}$/);
    const ev = await call("/v1/events?q=もくもく会&from=2099-01-01");
    expect(ev.items[0].source_url).toBe("https://pyosaka.connpass.com/event/77/");
    expect(ev.items[0].confidence).toBeLessThanOrEqual(0.6);
  });

  it("終了から 30 日を過ぎた connpass だけのイベントは消し、他の情報源があるものは残す", async () => {
    const { purgeExpired } = await import("../src/ingest/crawl");
    const cp = await src("s-connpass-kansai");
    const iee = await src("s-iee");
    const lookup = await loadLookup(env.DB);
    await storeEvents(env.DB, cp, [{ name: "古い勉強会 #1", start: "2026-10-01", end: "2026-10-01", address: "大阪府大阪市", url: "https://x.connpass.com/event/1/", extractor: "connpass" }], cp.url, lookup);
    await storeEvents(env.DB, cp, [{ name: "電気学会 古いシンポジウム", start: "2026-10-02", end: "2026-10-02", address: "大阪府大阪市", url: "https://x.connpass.com/event/2/", extractor: "connpass" }], cp.url, lookup);
    await storeEvents(env.DB, iee, [{ name: "電気学会 古いシンポジウム", start: "2026-10-02", end: "2026-10-02", url: "https://x.connpass.com/event/2/", extractor: "html:blocks" }], iee.url, lookup);
    await storeEvents(env.DB, cp, [{ name: "最近の勉強会 #2", start: "2026-12-01", end: "2026-12-01", address: "大阪府大阪市", url: "https://x.connpass.com/event/3/", extractor: "connpass" }], cp.url, lookup);
    const removed = await purgeExpired(env.DB, "2026-12-17");
    expect(removed).toBe(1);
    const names = (await env.DB.prepare("SELECT name FROM events WHERE start_date BETWEEN '2026-10-01' AND '2026-12-01'").all<{ name: string }>()).results.map((r) => r.name);
    expect(names).not.toContain("古い勉強会 #1");
    expect(names).toContain("電気学会 古いシンポジウム");
    expect(names).toContain("最近の勉強会 #2");
    const obs = await env.DB.prepare("SELECT COUNT(*) AS n FROM observations o JOIN events e ON e.id = o.event_id WHERE o.source_id = 's-connpass-kansai' AND e.name = '電気学会 古いシンポジウム'").first<number>("n");
    expect(obs).toBe(0);
  });
});

describe("connpass の回数制限", () => {
  it("429 のページは 1 回だけ取り直し、全ページをたどる", async () => {
    const { crawlSource } = await import("../src/ingest/crawl");
    const cp = await src("s-connpass-kansai");
    await env.DB.prepare("UPDATE sources SET content_hash = NULL WHERE id = 's-connpass-kansai'").run();
    const calls: string[] = [];
    let n = 0;
    const mk = (i: number) => ({ id: 1000 + i, title: `Rust 勉強会 #${i}`, started_at: "2099-05-01T19:00:00+09:00", url: `https://rust.connpass.com/event/${1000 + i}/`, address: "東京都千代田区", group: { title: "Rust" } });
    const fetchFn = async (input: Request | string, init?: RequestInit) => {
      const req = typeof input === "string" ? new Request(input, init) : input;
      const start = new URL(req.url).searchParams.get("start");
      calls.push(start ?? "");
      n++;
      if (n === 2) return new Response("too many", { status: 429 });
      const events = start === "1" ? Array.from({ length: 100 }, (_, i) => mk(i)) : [mk(100), mk(101)];
      return new Response(JSON.stringify({ results_available: 102, results_returned: events.length, events }), { status: 200, headers: { "content-type": "application/json" } });
    };
    const r = await crawlSource({ ...env, CONNPASS_API_KEY: "k" }, cp, { fetchFn: fetchFn as any, budget: { remaining: 20 }, sleep: async () => {} });
    expect(r.outcome).toBe("ok");
    // 今月の残り: 1 → 101（429）→ 101、来月・再来月: 各 1
    expect(calls.slice(0, 3)).toEqual(["1", "101", "101"]);
    expect(r.extracted).toBeGreaterThanOrEqual(102);
  });
});

describe("connpass の問い合わせ", () => {
  it("今月の残りの日と、来月以降の月に分ける", async () => {
    const { connpassQueries } = await import("../src/ingest/crawl");
    const q = connpassQueries("2026-12-30", 3);
    expect(q).toEqual([{ key: "ymd", value: "20261230,20261231" }, { key: "ym", value: "202701" }, { key: "ym", value: "202702" }]);
  });
});
