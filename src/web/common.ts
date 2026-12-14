// 人が見るページ（一覧・イベントごとのページ・埋め込み）で共通に使う部品。
import { PREFS, REGION_NAMES } from "../lib/prefs";
import type { EventWithVenue } from "../api/search";
import { genreById } from "../ingest/classify";
import { parseJsonArray } from "../db";

export const h = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export const SITE_NAME = "ExpoGraph";
export const SITE_TAGLINE = "全国のイベントカレンダー";

const WD = ["日", "月", "火", "水", "木", "金", "土"];
function parts(ymd: string) {
  const [y, m, d] = ymd.split("-").map(Number);
  return { y, m, d, wd: WD[new Date(Date.UTC(y, m - 1, d)).getUTCDay()] };
}

/** 「2026年12月18日（金）〜20日（日）」の形。年や月が同じなら後ろを省く */
export function jaDateRange(e: Pick<EventWithVenue, "start_date" | "end_date" | "start_time" | "end_time">, withYear = true): string {
  const s = parts(e.start_date);
  const t = parts(e.end_date);
  const head = `${withYear || s.y !== t.y ? `${s.y}年` : ""}${s.m}月${s.d}日（${s.wd}）`;
  const time = e.start_time ? ` ${e.start_time}${e.end_time ? `〜${e.end_time}` : ""}` : "";
  if (e.start_date === e.end_date) return head + time;
  const tail = s.y !== t.y ? `${t.y}年${t.m}月${t.d}日（${t.wd}）` : s.m !== t.m ? `${t.m}月${t.d}日（${t.wd}）` : `${t.d}日（${t.wd}）`;
  return `${head}〜${tail}${time}`;
}

/** 会場名と同じ（空白などの違いだけ）なら場所は出さない */
export function hallLabel(e: EventWithVenue): string | null {
  if (!e.hall) return null;
  const norm = (x: string) => x.normalize("NFKC").replace(/[\s・（）()]/g, "");
  const v = norm(venueLabel(e));
  const hl = norm(e.hall);
  return v.includes(hl) || hl.includes(v) ? null : e.hall;
}

/** 一覧用の短い日付「12/14(月)〜15(火)」。年をまたぐときは「2026/12/28(月)〜2027/1/5(火)」 */
export function shortDateRange(e: Pick<EventWithVenue, "start_date" | "end_date">): string {
  const s = parts(e.start_date);
  const t = parts(e.end_date);
  const a = `${s.m}/${s.d}(${s.wd})`;
  if (e.start_date === e.end_date) return a;
  // 年をまたぐ会期は両端に西暦を付ける（「11/24〜1/30」では順序が分からないため）
  if (s.y !== t.y) return `${s.y}/${s.m}/${s.d}(${s.wd})〜${t.y}/${t.m}/${t.d}(${t.wd})`;
  return `${a}〜${s.m === t.m ? "" : `${t.m}/`}${t.d}(${t.wd})`;
}

export function venueLabel(e: EventWithVenue): string {
  return e.v_name ?? e.venue_name ?? (e.attendance_mode === "online" ? "オンライン" : "会場未確認");
}

export function genreNames(e: EventWithVenue, max = 3): string[] {
  return parseJsonArray(e.genres)
    .slice(0, max)
    .map((g) => genreById(g)?.name ?? g);
}

export function eventPath(id: string): string {
  return `/e/${encodeURIComponent(id)}/`;
}

/** 地域の選択肢: 全国 → 地方（r-xxx）→ その地方の都道府県 */
export const PREF_OPTIONS: [string, string][] = [
  ["", "全国"],
  ...Object.entries(REGION_NAMES).flatMap(([r, name]) => [
    [`r-${r}`, `${name}すべて`] as [string, string],
    ...PREFS.filter((p) => p.region === r).map((p) => [p.code, `\u3000${p.name}`] as [string, string]),
  ]),
];

const REGION_OF_PREF: Record<string, string> = Object.fromEntries(PREFS.map((p) => [p.code, p.region]));
export const GENRE_OPTIONS: [string, string][] = [["", "すべてのジャンル"], ["tech-focus", "技術系（IT・製造・学会など）"], ["business", "ビジネス・展示会"], ["academic", "学術・学会"], ["tech", "テック・コミュニティ"]];

/** 技術系とみなすジャンル（「技術系」の絞り込みに使う） */
export const TECH_GENRES = ["academic", "tech", "business.it-dx", "business.manufacturing", "business.electronics", "business.robotics", "business.automotive", "business.energy", "business.medical", "business.chemical", "business.construction"];

/** 一覧の 1 件に付ける data 属性（ブラウザ内の絞り込み用） */
export function dataAttrs(e: EventWithVenue): string {
  const genres = parseJsonArray(e.genres);
  const tech = genres.some((g) => TECH_GENRES.includes(g)) ? " tech-focus" : "";
  const top = genres.filter((g) => !g.includes(".")).join(" ");
  const text = `${e.name} ${venueLabel(e)} ${e.hall ?? ""} ${e.o_name ?? e.organizer_name ?? ""}`.toLowerCase();
  return `data-pref="${h(e.pref_code ?? "")}" data-region="${h(REGION_OF_PREF[e.pref_code ?? ""] ?? "")}" data-genres="${h(top + tech)}" data-venue="${h(e.venue_id ?? "")}" data-text="${h(text)}" data-end="${h(e.end_date)}"`;
}

export const BASE_CSS = `
:root{--fg:#1b1d21;--sub:#5d6470;--line:#e4e7ec;--bg:#f7f8fa;--card:#fff;--accent:#1f5fbf;--accent-bg:#eaf1fd;--warn:#fff6dc}
*{box-sizing:border-box}
[hidden]{display:none!important}
body{font-family:system-ui,-apple-system,"Hiragino Sans","Noto Sans JP",sans-serif;margin:0;color:var(--fg);background:var(--bg);line-height:1.6}
a{color:var(--accent)}
.wrap{max-width:960px;margin:0 auto;padding:16px}
.site-head{background:#fff;border-bottom:1px solid var(--line)}
.site-head .wrap{display:flex;align-items:baseline;gap:12px;flex-wrap:wrap;padding-top:12px;padding-bottom:12px}
.brand{font-weight:700;font-size:1.15rem;color:var(--fg);text-decoration:none}
.brand small{font-weight:400;color:var(--sub);font-size:.8rem;margin-left:6px}
.site-head nav{margin-left:auto;font-size:.85rem;display:flex;gap:12px}
.notice{background:var(--warn);border:1px solid #efd78f;padding:8px 12px;border-radius:8px;font-size:.85rem}
.chip{display:inline-block;background:var(--accent-bg);color:#244d93;border-radius:999px;padding:0 8px;font-size:.75rem;margin:2px 4px 0 0}
.chip.warn{background:#fde8e8;color:#9b1c1c}
.muted{color:var(--sub);font-size:.85rem}
.btn{display:inline-block;border:1px solid var(--line);background:#fff;border-radius:8px;padding:6px 12px;text-decoration:none;color:var(--fg);font-size:.9rem}
.btn.primary{background:var(--accent);border-color:var(--accent);color:#fff}
.site-foot{color:var(--sub);font-size:.8rem;border-top:1px solid var(--line);margin-top:32px}
`;

export interface HeadMeta {
  title: string;
  description: string;
  url: string;
  image: string;
  type?: "website" | "article";
  jsonld?: unknown;
  noindex?: boolean;
}

export function head(m: HeadMeta, base: string, extraCss = ""): string {
  return `<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${h(m.title)}</title>
<meta name="description" content="${h(m.description)}">
<link rel="canonical" href="${h(m.url)}">
<link rel="icon" type="image/png" sizes="32x32" href="${base}/favicon-32.png"><link rel="apple-touch-icon" href="${base}/icon-192.png">
<meta property="og:site_name" content="${SITE_NAME}">
<meta property="og:type" content="${m.type ?? "website"}">
<meta property="og:title" content="${h(m.title)}">
<meta property="og:description" content="${h(m.description)}">
<meta property="og:url" content="${h(m.url)}">
<meta property="og:image" content="${h(m.image)}">
<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta property="og:locale" content="ja_JP">
<meta name="twitter:card" content="summary_large_image">
${m.noindex ? '<meta name="robots" content="noindex">' : ""}
<link rel="alternate" type="text/plain" href="${base}/llms.txt" title="llms.txt">
<link rel="service-desc" type="application/json" href="${base}/openapi.json">
${m.jsonld ? `<script type="application/ld+json">${JSON.stringify(m.jsonld).replace(/</g, "\\u003c")}</script>` : ""}
<style>${BASE_CSS}${extraCss}</style>`;
}

export function siteHeader(base: string, staticPreview?: { generatedAt: string }): string {
  return `<header class="site-head"><div class="wrap">
<a class="brand" href="${base}/">${SITE_NAME}<small>${SITE_TAGLINE}</small></a>
<nav><a href="${base}/connect/">AIにつなぐ</a><a href="${base}/embed/help/">埋め込み</a><a href="${base}/llms.txt">AI向け</a><a href="${base}/openapi.json">API</a></nav>
</div></header>${staticPreview ? `<div class="wrap" style="padding-bottom:0"><p class="notice">プレビュー版です（${h(staticPreview.generatedAt)} 時点）。毎日自動で更新します。</p></div>` : ""}`;
}

export function siteFooter(base: string): string {
  return `<footer class="site-foot"><div class="wrap">
情報は各会場・主催者の公開ページから自動で集めたもので、正確さは保証しません。参加の前に公式ページをご確認ください。
掲載の停止・訂正のご依頼は、<a href="${base}/connect/">つないだ AI エージェント</a>から送るか、<a href="https://github.com/kaznaritanaka-ctrl/event-watch/issues">GitHub の Issue</a> へ。
<br><a href="${base}/v1/sources.json">収集元と網羅状況</a> ・ <a href="${base}/privacy/">プライバシーポリシー</a> ・ <a href="${base}/terms/">利用規約</a> ・ <a href="${base}/support/">サポート</a>
</div></footer>`;
}
