// 人が見るページ（一覧・イベントごとのページ・埋め込み）で共通に使う部品。
import { PREFS, REGION_NAMES } from "../lib/prefs";
import type { EventWithVenue } from "../api/search";
import { genreById, GENRES } from "../ingest/classify";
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

/** 一覧の 1 件に出すジャンル。大分類ごとに「音楽・舞台 › ライブ・コンサート」の形にまとめ、押すとその分類で絞り込む */
export function genreTags(e: EventWithVenue, max = 2): { id: string; label: string }[] {
  const ids = parseJsonArray(e.genres);
  const out: { id: string; label: string }[] = [];
  for (const id of ids) {
    const g = genreById(id);
    if (!g || g.parent_id) continue;
    const sub = ids.map((x) => genreById(x)).find((x) => x?.parent_id === id);
    out.push(sub ? { id: sub.id, label: `${g.name} › ${sub.name}` } : { id, label: g.name });
  }
  // 大分類の無い古い分類（小分類だけ）も出す
  if (!out.length) for (const id of ids) { const g = genreById(id); if (g) out.push({ id, label: g.name }); }
  return out.slice(0, max);
}

/** 大分類と、その小分類 */
export const GENRE_TREE: { id: string; name: string; subs: { id: string; name: string }[] }[] = GENRES.filter((g) => !g.parent_id).map((t) => ({
  id: t.id,
  name: t.name,
  subs: GENRES.filter((g) => g.parent_id === t.id).map((g) => ({ id: g.id, name: g.name })),
}));

/** ジャンルのプルダウン（大分類を見出しにして、その下に「○○すべて」と小分類を並べる）。埋め込みの設定画面で使う */
export function genreSelect(id: string, cur = "", name = id): string {
  const o = (v: string, l: string) => `<option value="${h(v)}"${v === cur ? " selected" : ""}>${h(l)}</option>`;
  return `<select id="${h(id)}" name="${h(name)}">${o("", "すべてのジャンル")}${o("tech-focus", "技術系（IT・製造・学会など）")}${GENRE_TREE.map((t) => `<optgroup label="${h(t.name)}">${o(t.id, `${t.name}（すべて）`)}${t.subs.map((s) => o(s.id, s.name)).join("")}</optgroup>`).join("")}</select>`;
}

/** 一覧のジャンル選び: 大分類のチップを横に並べ、選んだ大分類の小分類を 2 段目に出す。値は隠し項目 f-genre に入れる */
export function genreChips(cur = ""): string {
  const top = cur === "tech-focus" ? "tech-focus" : (genreById(cur)?.parent_id ?? cur);
  const chip = (v: string, l: string, on: boolean) => `<button type="button" class="gchip${on ? " on" : ""}" data-genre="${h(v)}" aria-pressed="${on}">${h(l)}</button>`;
  const tops = [chip("", "すべて", !cur), chip("tech-focus", "技術系", cur === "tech-focus"), ...GENRE_TREE.map((t) => chip(t.id, t.name, top === t.id))].join("");
  const subs = GENRE_TREE.map(
    (t) => `<div class="gchips sub" data-parent="${h(t.id)}"${top === t.id ? "" : " hidden"}>${chip(t.id, `${t.name}すべて`, cur === t.id)}${t.subs.map((s) => chip(s.id, s.name, cur === s.id)).join("")}</div>`,
  ).join("");
  return `<input type="hidden" id="f-genre" name="genre" value="${h(cur)}"><div class="genres" role="group" aria-label="ジャンル"><div class="gchips">${tops}</div>${subs}</div>`;
}

/** チップを押したら隠し項目に値を入れ、絞り込み（FILTER_SCRIPT）に知らせる */
export const GENRE_CHIP_SCRIPT = `
(() => {
  const input = document.getElementById("f-genre"); if (!input) return;
  const parentOf = (v) => (v && v.includes(".") ? v.split(".")[0] : v);
  const paint = () => {
    const v = input.value, top = parentOf(v);
    for (const b of document.querySelectorAll(".gchip")) {
      const on = b.closest(".sub") ? b.dataset.genre === v : (b.dataset.genre === top || (!v && !b.dataset.genre));
      b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on));
    }
    for (const d of document.querySelectorAll(".gchips.sub")) d.hidden = d.dataset.parent !== top;
  };
  document.addEventListener("click", (e) => {
    const b = e.target.closest && e.target.closest(".gchip"); if (!b) return;
    input.value = b.dataset.genre; paint();
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  const q = new URLSearchParams(location.search).get("genre"); if (q !== null && q !== input.value) input.value = q;
  paint();
})();`;

export const GENRE_CHIP_CSS = `
/* min-width:0 が無いと、横スクロールにしたチップの幅だけ一覧全体が広がる（スマホで画面からはみ出す） */
.genres{flex:1 1 100%;min-width:0;max-width:100%;display:flex;flex-direction:column;gap:6px}
.gchips{display:flex;gap:6px;flex-wrap:wrap;min-width:0}
@media (max-width:560px){.gchips{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:thin;padding-bottom:2px;margin-right:-16px;padding-right:16px}}
.gchip{flex:0 0 auto;font:inherit;font-size:.85rem;padding:4px 12px;border:1px solid var(--line);border-radius:999px;background:#fff;color:var(--fg);cursor:pointer;white-space:nowrap}
.gchip:hover{border-color:var(--accent)}
.gchip.on{background:var(--accent);border-color:var(--accent);color:#fff}
.gchips.sub .gchip{font-size:.8rem;padding:3px 10px;background:var(--accent-bg);border-color:transparent}
.gchips.sub .gchip.on{background:var(--accent);color:#fff}
a.chip{text-decoration:none}a.chip:hover{text-decoration:underline}
`;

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

/** 技術系とみなすジャンル（「技術系」の絞り込みに使う） */
export const TECH_GENRES = ["academic", "tech", "business.it-dx", "business.manufacturing", "business.electronics", "business.robotics", "business.automotive", "business.energy", "business.medical", "business.chemical", "business.construction"];

/** 一覧の 1 件に付ける data 属性（ブラウザ内の絞り込み用） */
export function dataAttrs(e: EventWithVenue): string {
  const genres = parseJsonArray(e.genres);
  const tech = genres.some((g) => TECH_GENRES.includes(g)) ? " tech-focus" : "";
  // 大分類も小分類も入れる（?genre=music も ?genre=music.live も同じ data 属性で絞り込める）
  const top = genres.filter((g) => genreById(g)).join(" ");
  const text = `${e.name} ${venueLabel(e)} ${e.hall ?? ""} ${e.o_name ?? e.organizer_name ?? ""}`.toLowerCase();
  return `data-pref="${h(e.pref_code ?? "")}" data-region="${h(REGION_OF_PREF[e.pref_code ?? ""] ?? "")}" data-genres="${h(top + tech)}" data-venue="${h(e.venue_id ?? "")}" data-text="${h(text)}" data-start="${h(e.start_date)}" data-end="${h(e.end_date)}" data-mode="${h(e.attendance_mode)}"`;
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
<br><a href="${base}/events/">地域・月別の一覧</a> ・ <a href="${base}/v1/sources.json">収集元と網羅状況</a> ・ <a href="${base}/privacy/">プライバシーポリシー</a> ・ <a href="${base}/terms/">利用規約</a> ・ <a href="${base}/support/">サポート</a>
</div></footer>`;
}
