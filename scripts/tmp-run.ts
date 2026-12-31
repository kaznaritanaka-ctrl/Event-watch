// 候補の公立ホールの日程ページを、登録するのと同じ設定で読み、所在地の緯度経度と市区町村コードを国土地理院で引く（調査用）
import { readFileSync } from "node:fs";
import { extractCalendar } from "../src/ingest/extract/calendar";
import { extractJsonLd } from "../src/ingest/extract/jsonld";
import { decodeBody } from "../src/ingest/fetcher";
import { cleanText } from "../src/lib/text";

const UA = "ExpoGraphBot/1.0 (+https://event.ai-investment-research.net/about)";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const today = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
const EXCLUDE = "^(仕込み|リハーサル|利用あり|詳細|詳 細|コンサート|インスタグラム)$|掲載いたしません|募集|パブリックコメント|【公演中止】|【開催中止】|休館日|^本日の|^«|»$|^詳しくは|^くわしく見る$|^続きを読む$|^詳細表示$|^LINE$|^すべて$|利用予定表|調整会議|保守点検";
const halls = JSON.parse(readFileSync("scripts/tmp-halls.json", "utf8"));
for (const h of halls) {
  let geo: any = null;
  try {
    const g = await (await fetch(`https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(h.address.replace(/\s.*$/, ""))}`, { headers: { "User-Agent": UA } })).json();
    if (g[0]) {
      const [lng, lat] = g[0].geometry.coordinates;
      const rv = await (await fetch(`https://mreversegeocoder.gsi.go.jp/reverse-geocoder/LonLatToAddress?lat=${lat}&lon=${lng}`, { headers: { "User-Agent": UA } })).json();
      geo = { lat: Math.round(lat * 1e4) / 1e4, lng: Math.round(lng * 1e4) / 1e4, title: g[0].properties.title, muni: rv?.results?.muniCd ?? null };
    }
  } catch {}
  let names: string[] = [];
  let up = 0;
  let status = 0;
  try {
    const r = await fetch(h.page, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(15000) });
    status = r.status;
    const html = decodeBody(new Uint8Array(await r.arrayBuffer()), r.headers.get("content-type") ?? "");
    const ctx = { url: r.url, refDate: today };
    const ld = extractJsonLd(html, ctx);
    const ev = (ld.length ? ld : extractCalendar(html, { excludePattern: EXCLUDE }, ctx)).filter((e) => (e.end ?? e.start ?? "") >= today);
    up = ev.length;
    names = ev.slice(0, 40).map((e) => `${e.start}~${e.end} ${cleanText(e.name)}`.slice(0, 70));
  } catch {}
  console.log("CAND " + JSON.stringify({ id: h.id, status, up, geo, names }));
  await sleep(800);
}
