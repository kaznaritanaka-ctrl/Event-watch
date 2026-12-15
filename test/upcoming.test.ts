import { it, expect, beforeAll } from "vitest";
import { createTestDb } from "../scripts/sqlite-d1";
import worker from "../src/index";
import { LIST_PAGE_SIZE, SITEMAP_CHUNK } from "../src/api/routes";
import type { Env } from "../src/env";

// 数万件でも一覧・埋め込み・サイトマップが動くこと（全件を 1 枚に載せない）
const N = 70_000; // 2^16 を超える件数
let env: Env;
const call = async (path: string) => worker.fetch(new Request("http://test.local" + path), env);

beforeAll(async () => {
  env = { DB: createTestDb(), PUBLIC_BASE_URL: "https://expograph.example", CONTACT_URL: "https://expograph.example/about" };
  const now = new Date().toISOString();
  const stmts = [];
  for (let i = 0; i < N; i++) {
    const d = new Date(Date.now() + ((i % 300) + 1) * 86400000).toISOString().slice(0, 10);
    const pref = i % 5 === 0 ? "13" : "27";
    stmts.push(
      env.DB.prepare("INSERT INTO events (id, name, normalized_name, start_date, end_date, pref_code, source_url, fetched_at, created_at, updated_at) VALUES (?1, ?2, ?2, ?3, ?3, ?4, 'https://example.com/', ?5, ?5, ?5)").bind(
        `ev${String(i).padStart(6, "0")}`,
        `${i % 7 === 0 ? "ロボット展" : "催事"}${i}`,
        d,
        pref,
        now,
      ),
    );
  }
  await env.DB.batch(stmts);
}, 120_000);

it("一覧はページに分け、件数は全件を数える。次のページへ進める", async () => {
  const html = await (await call("/")).text();
  expect((html.match(/<li class="card/g) ?? []).length).toBe(LIST_PAGE_SIZE);
  expect(html).toContain(`${N} 件`);
  const next = html.match(/<a href="([^"]*cursor=[^"]+)">次の/)![1].replace(/&amp;/g, "&");
  const html2 = await (await call(next)).text();
  expect((html2.match(/<li class="card/g) ?? []).length).toBe(LIST_PAGE_SIZE);
  expect(html2).toContain("← 最初から");
  const first = new Set([...html.matchAll(/value="(ev\d+)"/g)].map((m) => m[1]));
  for (const m of html2.matchAll(/value="(ev\d+)"/g)) expect(first.has(m[1])).toBe(false);
});

it("一覧の絞り込みはサーバーで行う（地域・キーワード）", async () => {
  const html = await (await call("/?pref=13")).text();
  expect(html).toContain(`${N / 5} 件`);
  const kanto = await (await call("/?pref=r-kanto&q=ロボット")).text();
  expect(kanto).toMatch(/<span id="count" class="muted">\d+ 件/);
  const n = Number(kanto.match(/<span id="count" class="muted">(\d+) 件/)![1]);
  expect(n).toBeGreaterThan(0);
  expect(n).toBeLessThan(N / 5);
});

it("埋め込みは limit 件まで、続きは本体の一覧へ", async () => {
  const html = await (await call("/embed/?limit=20&pref=27")).text();
  expect((html.match(/<li class="card/g) ?? []).length).toBe(20);
  expect(html).toContain("すべて見る");
});

it("サイトマップは索引と分割したファイル", async () => {
  const idx = await (await call("/sitemap.xml")).text();
  expect(idx).toContain("<sitemapindex");
  const parts = Math.ceil(N / SITEMAP_CHUNK);
  expect((idx.match(/sitemap-events-\d+\.xml/g) ?? []).length).toBe(parts);
  let total = 0;
  for (let i = 1; i <= parts; i++) total += ((await (await call(`/sitemap-events-${i}.xml`)).text()).match(/<url>/g) ?? []).length;
  expect(total).toBe(N);
  expect((await call(`/sitemap-events-${parts + 1}.xml`)).status).toBe(404);
  expect(await (await call("/sitemap-pages.xml")).text()).toContain("/connect/");
});
