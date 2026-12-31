// 全国公立文化施設協会の施設検索から、未登録地域の公立ホール（700 席以上）の公式サイトと日程ページを探す（調査用）
import { parse } from "node-html-parser";
import { extractCalendar } from "../src/ingest/extract/calendar";
import { extractJsonLd } from "../src/ingest/extract/jsonld";
import { decodeBody } from "../src/ingest/fetcher";
import { parseRobots, isAllowed } from "../src/ingest/robots";

const UA = "ExpoGraphBot/1.0 (+https://event.ai-investment-research.net/about)";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const today = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
const PREFS = ["北海道","青森県","岩手県","宮城県","秋田県","山形県","福島県","新潟県","富山県","石川県","福井県","山梨県","長野県","静岡県","和歌山県","鳥取県","島根県","岡山県","広島県","山口県","徳島県","香川県","愛媛県","高知県","福岡県","佐賀県","長崎県","熊本県","大分県","宮崎県","鹿児島県","沖縄県"];

async function get(url: string): Promise<{ status: number; html: string; finalUrl: string }> {
  try {
    const r = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(15000), redirect: "follow" });
    return { status: r.status, html: decodeBody(new Uint8Array(await r.arrayBuffer()), r.headers.get("content-type") ?? ""), finalUrl: r.url };
  } catch (e) {
    return { status: 0, html: "", finalUrl: url };
  }
}
async function search(pref: string): Promise<{ id: string; name: string; addr: string; seats: number }[]> {
  const body = new URLSearchParams([["status", "1"], ["limit", "0"], ["year_area", "1900;2040"], ["pref_name", pref], ["seat[]", "2"], ["seat[]", "3"], ["seat[]", "4"], ["keyword", ""]]).toString();
  const r = await fetch("https://www.zenkoubun.jp/search/search.php", { method: "POST", body, headers: { "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8", "X-Requested-With": "XMLHttpRequest" } });
  const root = parse(await r.text());
  const out: { id: string; name: string; addr: string; seats: number }[] = [];
  for (const tr of root.querySelectorAll("tr")) {
    const a = tr.querySelector("a[href^=hall_]");
    if (!a) continue;
    const tds = tr.querySelectorAll("td");
    const seats = Math.max(...tds.slice(3).map((t) => Number(t.text.trim()) || 0));
    out.push({ id: a.getAttribute("href")!.match(/hall_(\d+)/)![1], name: a.text.trim(), addr: tds[1]?.text.trim() ?? "", seats });
  }
  return out;
}
const SCHED = /イベント|公演|催し|スケジュール|カレンダー|事業案内|主催事業|EVENT|SCHEDULE/i;
const robotsCache = new Map<string, any>();
async function allowed(u: URL) {
  if (!robotsCache.has(u.origin)) {
    const r = await get(u.origin + "/robots.txt");
    robotsCache.set(u.origin, r.status === 200 && !/<html/i.test(r.html) ? parseRobots(r.html, "ExpoGraphBot") : null);
  }
  const rules = robotsCache.get(u.origin);
  return rules ? isAllowed(rules, u.pathname + u.search) : true;
}
function count(html: string, url: string) {
  const ctx = { url, refDate: today };
  const ld = extractJsonLd(html, ctx);
  const ev = ld.length ? ld : extractCalendar(html, {}, ctx);
  const up = ev.filter((e) => (e.end ?? e.start ?? "") >= today);
  return { n: ev.length, up: up.length, ld: ld.length > 0, sample: up.slice(0, 4).map((e) => `${e.start} ${e.name}`.slice(0, 60)) };
}

for (const pref of PREFS) {
  let list: Awaited<ReturnType<typeof search>> = [];
  try { list = await search(pref); } catch (e) { console.log("SEARCHFAIL", pref); }
  await sleep(1500);
  for (const h of list.filter((x) => x.seats >= 700)) {
    const d = await get(`https://www.zenkoubun.jp/search/hall_${h.id}.html`);
    await sleep(1200);
    const droot = parse(d.html);
    let site = "";
    let address = "";
    for (const tr of droot.querySelectorAll("tr")) {
      const th = tr.querySelector("th")?.text.trim() ?? "";
      const td = tr.querySelector("td");
      if (/公式サイト|URL|ホームページ/.test(th)) site = td?.querySelector("a")?.getAttribute("href") ?? td?.text.trim() ?? "";
      if (/所在地|住所/.test(th)) address = td?.text.replace(/\s+/g, " ").trim() ?? "";
    }
    const rec: any = { id: h.id, pref, name: h.name, seats: h.seats, address: address || h.addr, site };
    if (!/^https?:/.test(site)) { console.log("HALL " + JSON.stringify({ ...rec, result: "nosite" })); continue; }
    const top = await get(site);
    if (!top.html) { console.log("HALL " + JSON.stringify({ ...rec, result: "topfail", status: top.status })); continue; }
    const base = new URL(top.finalUrl);
    const cands = new Map<string, string>();
    for (const a of parse(top.html).querySelectorAll("a[href]")) {
      const t = (a.text + " " + (a.getAttribute("title") ?? "") + " " + (a.querySelector("img")?.getAttribute("alt") ?? "")).replace(/\s+/g, " ").trim();
      if (!SCHED.test(t)) continue;
      try {
        const u = new URL(a.getAttribute("href")!, base);
        if (u.host.replace(/^www\./, "") !== base.host.replace(/^www\./, "")) continue;
        u.hash = "";
        if (!cands.has(u.href)) cands.set(u.href, t.slice(0, 30));
      } catch {}
    }
    let best: any = { url: top.finalUrl, ...count(top.html, top.finalUrl) };
    for (const [u] of [...cands].slice(0, 4)) {
      if (!(await allowed(new URL(u)))) continue;
      const p = await get(u);
      if (!p.html) continue;
      const c = count(p.html, p.finalUrl);
      if (c.up > best.up) best = { url: p.finalUrl, ...c };
    }
    const okTop = await allowed(new URL(best.url));
    console.log("HALL " + JSON.stringify({ ...rec, result: okTop ? (best.up >= 3 ? "ok" : "few") : "robots", page: best.url, n: best.n, up: best.up, ld: best.ld, sample: best.sample, cands: [...cands.keys()].slice(0, 6) }));
  }
}
