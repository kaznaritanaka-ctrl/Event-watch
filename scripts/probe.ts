// 会場ページの構造を調べる（パーサー作成用）。HTML の骨組み（タグ・class・短い文字列）と抽出結果をログに出す。
//   npx tsx scripts/probe.ts <url> [...]
import { parse, HTMLElement } from "node-html-parser";
import { extractCalendar } from "../src/ingest/extract/calendar";
import { extractJsonLd } from "../src/ingest/extract/jsonld";
import { decodeBody } from "../src/ingest/fetcher";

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
for (const arg of process.argv.slice(2)) {
  const [url, find] = arg.split("@@");
  try {
    await probe(url, find);
  } catch (e) {
    console.log(`===== ${url} 取得失敗: ${(e as Error).message} ${String((e as any).cause?.code ?? "")}`);
  }
}

async function probe(url: string, find?: string) {
  const res = await fetch(url, { signal: AbortSignal.timeout(20000), headers: { "User-Agent": "Mozilla/5.0 (compatible; ExpoGraphBot/0.1; +https://github.com/kaznaritanaka-ctrl/event-watch)" } });
  const html = decodeBody(new Uint8Array(await res.arrayBuffer()), res.headers.get("content-type"));
  console.log(`===== ${url} (HTTP ${res.status}, ${html.length} chars)`);
  const root = parse(html);
  const out: string[] = [];
  if (find) {
    const hits = root.querySelectorAll("*").filter((e) => e.childNodes.some((c) => !(c instanceof HTMLElement) && c.text.includes(find)));
    for (const h of hits.slice(0, 3)) {
      let a: HTMLElement = h;
      for (let i = 0; i < 4 && a.parentNode instanceof HTMLElement; i++) a = a.parentNode;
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
