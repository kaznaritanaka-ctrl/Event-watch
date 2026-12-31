// 会場ページの構造を調べる（パーサー作成用）。HTML の骨組み（タグ・class・短い文字列）と抽出結果をログに出す。
//   npx tsx scripts/probe.ts <url> [...]
import { parse, HTMLElement } from "node-html-parser";
import { extractCalendar, findNextPage, nextNumberedPage } from "../src/ingest/extract/calendar";
import { extractJsonLd } from "../src/ingest/extract/jsonld";
import { decodeBody } from "../src/ingest/fetcher";
import { extractJsonList } from "../src/ingest/extract/jsonlist";
import { monthPages, templateMonthPages, keepEventsInMonth } from "../src/ingest/crawl";
import { readFileSync } from "node:fs";
import { mapGoogleCalendar } from "../src/ingest/extract/apis";

const UA = "Mozilla/5.0 (compatible; ExpoGraphBot/0.1; +https://github.com/kaznaritanaka-ctrl/event-watch)";

// 「render:」を付けた行と config.render のソースは、ヘッドレス Chrome（Playwright）で描画してから読む。
// 本番の Browser Rendering と同じく、画像・動画・フォントは読まない
let browserP: Promise<any> | null = null;
async function renderHtml(url: string, waitFor?: string): Promise<{ status: number; html: string; type: string }> {
  // @ts-ignore 調査用のワークフローでだけ入れる
  browserP ??= import("playwright").then((m: any) => m.chromium.launch());
  const browser = await browserP;
  const page = await browser.newPage({ userAgent: UA, extraHTTPHeaders: { "Accept-Language": "ja,en;q=0.5" } });
  try {
    await page.route("**/*", (r: any) => (["image", "media", "font"].includes(r.request().resourceType()) ? r.abort() : r.continue()));
    let status = 0;
    try {
      const res = await page.goto(url, { waitUntil: "networkidle", timeout: 25000 });
      status = res?.status() ?? 0;
    } catch (e) {
      if (!/timeout/i.test((e as Error).message)) throw e;
      status = 200;
    }
    if (waitFor) await page.waitForSelector(waitFor, { timeout: 10000 }).catch(() => {});
    else await page.waitForTimeout(1500);
    return { status, html: await page.content(), type: "text/html (rendered)" };
  } finally {
    await page.close();
  }
}

async function getHtml(url: string, render = false, waitFor?: string, form?: string): Promise<{ status: number; html: string; type: string }> {
  if (render) return renderHtml(url, waitFor);
  // form: 一覧を JavaScript が POST で読み込むページの窓口（config.listRequest）
  const res = form !== undefined
    ? await fetch(url, { method: "POST", body: form, signal: AbortSignal.timeout(20000), headers: { "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8" } })
    : await fetch(url, { signal: AbortSignal.timeout(20000), headers: { "User-Agent": UA } });
  const type = res.headers.get("content-type") ?? "";
  return { status: res.status, html: decodeBody(new Uint8Array(await res.arrayBuffer()), type), type };
}

async function probeSource(id: string) {
  const all = JSON.parse(readFileSync("data/sources.json", "utf8")).sources as any[];
  const src = all.find((x) => x.id === id);
  if (!src) return console.log(`===== src:${id} が見つからない`);
  const cfg = src.config ?? {};
  const now = new Date();
  // 本番の巡回と同じく、月別ページは設定の月数分すべて読む
  const today = new Date(now.getTime() + 9 * 3600_000).toISOString().slice(0, 10);
  const urls = monthPages(cfg, src.url, today);
  const monthOf = templateMonthPages(cfg, today);
  const summary: any[] = [];
  const queue: [string, number][] = urls.map((u: string) => [u, 0]);
  const maxP = cfg.maxPagesPerMonth ?? 1;
  const seenUrls = new Set<string>();
  while (queue.length) {
    const [pageUrl, depth] = queue.shift()!;
    if (seenUrls.has(pageUrl)) continue;
    seenUrls.add(pageUrl);
    // 1 ページ目を POST の窓口で読むソースは、本番と同じくその窓口を読む
    const post = cfg.listRequest && pageUrl === src.url ? cfg.listRequest : undefined;
    const url = post ? post.url : pageUrl;
    try {
      const { status, html } = await getHtml(url, cfg.render === true, cfg.renderWaitFor, post?.form);
      // 一覧を JSON（または HTML に埋め込まれたデータ）で読むソースは、本番と同じく jsonList で読む
      const all = cfg.jsonList && (cfg.jsonList.embedded || /^\s*[\[{]/.test(html)) ? extractJsonList(html, cfg.jsonList, { url, refDate: today }) : extractCalendar(html, cfg.calendar ?? {}, { url, refDate: today });
      const month = monthOf.get(pageUrl);
      const ev = month ? keepEventsInMonth(all, month) : all;
      if (ev.length !== all.length) console.log(`  （${month} にかからない ${all.length - ev.length} 件を除く）`);
      console.log(`===== src:${id} ${url} (HTTP ${status}) → ${ev.length} 件`);
      summary.push(...ev);
      const nx = cfg.numberedPages ? nextNumberedPage(html, url) : findNextPage(html, url);
      if (nx && nx !== url && depth + 1 < maxP) queue.unshift([nx, depth + 1]);
      if (nx) console.log(`  次のページ: ${nx}${depth + 1 < maxP ? "" : "（上限で読まない）"}`);
      if (process.env.PROBE_BRIEF !== "1") for (const e of ev.slice(0, 60)) console.log(`  ${e.start}~${e.end} | ${e.name} | ${e.organizerName ?? ""} | ${e.venueName ?? e.attendanceMode ?? ""} | ${e.hall ?? ""} | ${e.hints?.join(",") ?? ""} | ${e.url ?? ""}`);
    } catch (e) {
      console.log(`===== src:${id} ${url} 取得失敗: ${(e as Error).message}`);
    }
  }
  const keys = new Set(summary.map((e) => `${e.name}|${e.start}`));
  const up = summary.filter((e) => (e.end ?? e.start ?? "") >= today);
  const far = summary.map((e) => e.end ?? e.start ?? "").sort().pop();
  console.log(`##### SUMMARY ${id} total=${summary.length} uniq=${keys.size} upcoming=${up.length} furthest=${far} pages=${seenUrls.size}`);
}

function outline(el: HTMLElement, depth: number, out: string[]) {
  if (out.length > 600) return;
  const tag = el.tagName?.toLowerCase();
  if (!tag || ["script", "style", "noscript", "svg", "header", "footer", "nav"].includes(tag)) return;
  const cls = el.getAttribute("class") ? "." + el.getAttribute("class")!.trim().split(/\s+/).join(".") : "";
  const own = el.childNodes.filter((c) => !(c instanceof HTMLElement)).map((c) => c.text.trim()).join(" ").replace(/\s+/g, " ").slice(0, 60);
  const href = tag === "a" ? ` href=${(el.getAttribute("href") ?? "").slice(0, 80)}` : "";
  out.push(`${"  ".repeat(depth)}${tag}${cls}${href}${own ? ` "${own}"` : ""}`);
  for (const c of el.childNodes) if (c instanceof HTMLElement) outline(c, depth + 1, out);
}

// 引数は URL。「URL@@文字列」と書くと、その文字列を含む要素の周り（4 階層上）だけを出す
// 引数が .txt なら 1 行 1 件で読む（「#」で始まる行は飛ばす）。
// 「src:<ソースID>」と書くと、data/sources.json の設定でそのソースを読んだ結果を出す。
const args = process.argv.slice(2).flatMap((a) =>
  a.endsWith(".txt") ? readFileSync(a, "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#")) : [a],
);
for (const arg of args) {
  if (arg.startsWith("src:")) {
    await probeSource(arg.slice(4));
    continue;
  }
  // 「outline:<ソースID>[@@文字列]」は、NAS が中継したページの骨組み（本番の relay-outline）を出す
  if (arg.startsWith("outline:")) {
    const [id, needle] = arg.slice(8).split("@@");
    try {
      const res = await fetch(`https://event.ai-investment-research.net/v1/sources/${id}/relay-outline`, { headers: { Authorization: `Bearer ${process.env.RELAY_TOKEN ?? ""}` } });
      const data: any = await res.json();
      for (const it of data.items ?? []) {
        const o: string = it.outline ?? "";
        const at = needle ? Math.max(0, o.indexOf(needle) - 4000) : 0;
        console.log(`===== outline ${id} ${it.url} (HTTP ${it.status}, ${it.received_at}, ${o.length} chars)\n${(it.scripts ?? []).map((x: string) => `  [script] ${x}`).join("\n")}\n${o.slice(at, at + 14000)}`);
      }
    } catch (e) {
      console.log(`===== outline ${id} 取得失敗: ${(e as Error).message}`);
    }
    continue;
  }
  // 「gcal:<ソース ID>」は data/sources.json の kind gcal のソースを Google カレンダー API で読み、件数と全件の日付・題名を出す（キーは Secrets）
  if (arg.startsWith("gcal:")) {
    const id = arg.slice(5);
    const src = (JSON.parse(readFileSync(new URL("../data/sources.json", import.meta.url), "utf8")).sources as any[]).find((s) => s.id === id);
    if (!src || src.kind !== "gcal") { console.log(`===== gcal ${id}: kind gcal のソースが無い`); continue; }
    if (!process.env.GOOGLE_CALENDAR_API_KEY) { console.log(`===== gcal ${id}: GOOGLE_CALENDAR_API_KEY が Secrets に無い`); continue; }
    { const k = process.env.GOOGLE_CALENDAR_API_KEY; console.log(`----- キーの形: 長さ ${k.length}、AIza で始まる ${k.startsWith("AIza")}、前後に空白 ${k !== k.trim()}`); }
    try {
      const u = new URL(src.url);
      const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
      u.searchParams.set("singleEvents", "true");
      u.searchParams.set("orderBy", "startTime");
      u.searchParams.set("timeMin", `${today}T00:00:00+09:00`);
      u.searchParams.set("timeZone", "Asia/Tokyo");
      u.searchParams.set("maxResults", "2500");
      const res = await fetch(u, { headers: { "X-goog-api-key": process.env.GOOGLE_CALENDAR_API_KEY, "User-Agent": UA } });
      const j: any = await res.json().catch(() => null);
      const events = mapGoogleCalendar(j);
      console.log(`===== gcal ${id} (HTTP ${res.status}) items=${j?.items?.length ?? "-"} events=${events.length} next=${j?.nextPageToken ? "あり" : "なし"}${j?.error ? " error=" + j.error.message : ""}`);
      for (const e of events) console.log(`  ${e.start}~${e.end} ${e.startTime ?? ""} | ${e.name}${e.status === "cancelled" ? " [中止]" : ""}`);
    } catch (e) {
      console.log(`===== gcal ${id} 取得失敗: ${(e as Error).message}`);
    }
    continue;
  }
  // 「raw:」を付けた行は本文の先頭をそのまま出す（robots.txt・利用規約・API の応答を見るため）
  // 「connpass:<問い合わせ引数>」は connpass API v2 を呼び、件数と最初の数件だけを出す（キーはワークフローの Secrets）
  if (arg.startsWith("connpass:")) {
    const q = arg.slice(9);
    try {
      const res = await fetch(`https://connpass.com/api/v2/events/?${q}`, { headers: { "X-API-Key": process.env.CONNPASS_API_KEY ?? "", "User-Agent": UA } });
      const text = await res.text();
      let j: any = null;
      try { j = JSON.parse(text); } catch { /* 本文を出す */ }
      console.log(`===== connpass ${q} (HTTP ${res.status}, retry-after=${res.headers.get("retry-after")}, ratelimit=${[...res.headers].filter(([k]) => /rate|limit/i.test(k)).map(([k, v]) => `${k}:${v}`).join(" ")}) available=${j?.results_available} returned=${j?.results_returned} start=${j?.results_start}`);
      if (!j) console.log(text.slice(0, 500));
      for (const e of (j?.events ?? []).slice(0, 3)) console.log(`  ${e.started_at} | ${e.title} | ${e.address ?? ""}`);
    } catch (e) {
      console.log(`===== connpass ${q} 取得失敗: ${(e as Error).message}`);
    }
    await new Promise((r) => setTimeout(r, Number(process.env.CONNPASS_WAIT_MS ?? "13000")));
    continue;
  }
  if (arg.startsWith("raw:") || arg.startsWith("rawjs:")) {
    try {
      // 「raw:URL@@文字列」なら、その文字列の前後だけを出す。「rawjs:」は script を残す
      const keepJs = arg.startsWith("rawjs:");
      const [u, needle] = arg.slice(keepJs ? 6 : 4).split("@@");
      const { status, html, type } = await getHtml(u);
      const body = keepJs ? html : html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, "");
      const at = needle ? Math.max(0, body.indexOf(needle) - 1500) : 0;
      console.log(`===== raw ${u} (HTTP ${status}, ${type})\n${body.slice(at, at + 3000000)}`);
    } catch (e) {
      console.log(`===== raw ${arg.slice(4)} 取得失敗: ${(e as Error).message}`);
    }
    continue;
  }
  // 「text:URL」は描画したページの見える文字（innerText）を丸ごと出す。LLM 抽出の試作の入力（test/fixtures/llm/）を作るため
  if (arg.startsWith("text:")) {
    // 「text:URL@@文字」なら、その文字のボタン（「さらに10件を読み込む」など）を出なくなるまで押してから読む（最大 15 回）
    const [u, more] = arg.slice(5).split("@@");
    try {
      // @ts-ignore 調査用のワークフローでだけ入れる
      browserP ??= import("playwright").then((m: any) => m.chromium.launch());
      const browser = await browserP;
      const page = await browser.newPage({ userAgent: UA, extraHTTPHeaders: { "Accept-Language": "ja,en;q=0.5" } });
      await page.route("**/*", (r: any) => (["image", "media", "font"].includes(r.request().resourceType()) ? r.abort() : r.continue()));
      await page.goto(u, { waitUntil: "networkidle", timeout: 25000 }).catch(() => {});
      await page.waitForTimeout(1500);
      let clicks = 0;
      const t0 = Date.now();
      for (; more && clicks < 15; clicks++) {
        const btn = page.getByText(more, { exact: false }).first();
        if (!(await btn.isVisible().catch(() => false))) break;
        await btn.click().catch(() => {});
        await page.waitForTimeout(1200);
      }
      if (more) console.log(`----- 「${more}」を ${clicks} 回押した（${Date.now() - t0} ms）`);
      // 型検査は DOM の型を持たないので、ページ内で走らせる式は文字列で渡す
      const text: string = await page.evaluate("document.body.innerText");
      // ページ内のリンク（題名と URL）も出す。催事ページの URL を正解データに入れるため
      const links: string[] = await page.evaluate(`[...document.querySelectorAll("a")].map((a) => (a.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 80) + "\\t" + a.href)`);
      await page.close();
      console.log(`===== text ${u} (${text.length} chars)\n<<<TEXT\n${text}\nTEXT>>>\n<<<LINKS\n${links.join("\n")}\nLINKS>>>`);
    } catch (e) {
      console.log(`===== text ${u} 取得失敗: ${(e as Error).message}`);
    }
    continue;
  }
  const render = arg.startsWith("render:");
  const [url, find, up] = (render ? arg.slice(7) : arg).split("@@");
  try {
    await probe(url, find, up ? Number(up) : 4, render);
  } catch (e) {
    console.log(`===== ${url} 取得失敗: ${(e as Error).message} ${String((e as any).cause?.code ?? "")}`);
  }
}

async function probe(url: string, find?: string, up = 4, render = false) {
  const { status, html, type } = await getHtml(url, render);
  console.log(`===== ${url} (HTTP ${status}, ${type}, ${html.length} chars)`);
  if (/json|calendar/.test(type) || /^\s*[\[{]/.test(html)) {
    console.log(html.slice(0, 3000));
    return;
  }
  // 一覧を JavaScript で読み込むページのために、データの取得先らしい URL を出す
  const endpoints = new Set<string>();
  for (const m of html.matchAll(/["'(]((?:https?:)?\/[^"'()\s]*(?:\.json|\/api\/|ajax|wp-json|feed|\.ics|\.php\?)[^"'()\s]*)["')]/gi)) endpoints.add(m[1]);
  if (endpoints.size) console.log(`----- データの取得先らしい URL: ${[...endpoints].slice(0, 20).join(" , ")}`);
  const root = parse(html);
  const out: string[] = [];
  if (find) {
    const hits = root.querySelectorAll("*").filter((e) => e.childNodes.some((c) => !(c instanceof HTMLElement) && c.text.includes(find)));
    for (const h of hits.slice(0, 3)) {
      let a: HTMLElement = h;
      for (let i = 0; i < up && a.parentNode instanceof HTMLElement; i++) a = a.parentNode;
      out.push(`--- 「${find}」の周り`);
      outline(a, 0, out);
    }
  }
  const quiet = process.env.PROBE_QUIET === "1";
  const main = find || quiet ? null : root.querySelector("main");
  if (main) outline(main, 0, out);
  if (!find && !quiet && out.length < 30) {
    out.length = 0;
    outline(root.querySelector("body") ?? root, 0, out);
  }
  console.log(out.join("\n"));
  // 催事の一覧らしいリンク（巡回先を探すため）
  const evLinks = new Map<string, string>();
  for (const a of root.querySelectorAll("a")) {
    const t = a.text.replace(/\s+/g, " ").trim().slice(0, 40);
    const href = a.getAttribute("href") ?? "";
    if (/イベント|催事|催し|行事|スケジュール|カレンダー|開催予定|event|schedule|calendar/i.test(t + " " + href)) {
      try {
        const u = new URL(href, url).toString();
        if (!evLinks.has(u)) evLinks.set(u, t);
      } catch {}
    }
  }
  console.log(`----- 催事らしいリンク: ${evLinks.size}`);
  for (const [u, t] of [...evLinks].slice(0, 25)) console.log(`  ${t} -> ${u}`);
  try {
    const r = await fetch(new URL("/robots.txt", url), { signal: AbortSignal.timeout(10000) });
    const body = r.ok ? (await r.text()).split("\n").filter((l) => /^(user-agent|disallow|allow|crawl-delay)/i.test(l.trim())).slice(0, 15).join(" | ") : "";
    console.log(`----- robots.txt: HTTP ${r.status} ${body}`);
  } catch (e) {
    console.log(`----- robots.txt: 取得失敗 ${(e as Error).message}`);
  }
  const ctx = { url, refDate: new Date().toISOString().slice(0, 10) };
  console.log("----- jsonld:", JSON.stringify(extractJsonLd(html, ctx)).slice(0, 2000));
  for (const mode of ["table", "blocks"] as const) {
    const ev = extractCalendar(html, { mode }, ctx);
    console.log(`----- ${mode}: ${ev.length}`);
    for (const e of ev.slice(0, 40)) console.log(`  ${e.start}~${e.end} | ${e.name} | ${e.url ?? ""} | ${e.hints?.join(",") ?? ""}`);
  }
}

const openBrowser = browserP as Promise<any> | null;
if (openBrowser) await openBrowser.then((b: any) => b.close()).catch(() => {});
