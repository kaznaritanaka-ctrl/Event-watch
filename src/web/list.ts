// 人向けの一覧ページ。月ごとにまとめ、1 件ごとにイベントのページへつなぐ。
import type { EventWithVenue, SearchParams } from "../api/search";
import { h, head, siteHeader, siteFooter, shortDateRange, hallLabel, venueLabel, genreNames, eventPath, dataAttrs, PREF_OPTIONS, GENRE_OPTIONS, SITE_NAME, SITE_TAGLINE } from "./common";

export interface ListPageOptions {
  /** 静的プレビュー。絞り込みはブラウザ内で行う */
  staticPreview?: { generatedAt: string };
  params?: SearchParams;
  message?: string | null;
}

export function monthKey(ymd: string): string {
  return ymd.slice(0, 7);
}

export function eventCard(e: EventWithVenue, base: string, target = ""): string {
  const g = genreNames(e, 3);
  const cancelled = e.status === "cancelled";
  return `<li class="card${cancelled ? " cancelled" : ""}" ${dataAttrs(e)}>
<div class="when">${h(shortDateRange(e))}</div>
<div class="what"><a href="${base}${eventPath(e.id)}"${target}>${h(e.name)}</a>${cancelled ? ' <span class="chip warn">中止</span>' : ""}
<div class="where">${h(venueLabel(e))}${hallLabel(e) ? ` · ${h(hallLabel(e))}` : ""}${(e.o_name ?? e.organizer_name) ? ` · ${h(e.o_name ?? e.organizer_name)}` : ""}</div>
<div>${g.map((x) => `<span class="chip">${h(x)}</span>`).join("")}</div></div>
</li>`;
}

export function groupedList(items: EventWithVenue[], base: string, target = ""): string {
  const groups = new Map<string, EventWithVenue[]>();
  for (const e of items) {
    // 開催中のものは今月に入れる
    const k = monthKey(e.start_date);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(e);
  }
  return [...groups]
    .map(([k, list]) => {
      const [y, m] = k.split("-").map(Number);
      return `<section class="month" data-month="${k}"><h2>${y}年${m}月</h2><ul class="cards">${list.map((e) => eventCard(e, base, target)).join("\n")}</ul></section>`;
    })
    .join("\n");
}

const sel = (id: string, opts: [string, string][], cur = "") => `<select id="${id}" name="${id.replace("f-", "")}">${opts.map(([v, l]) => `<option value="${h(v)}"${v === cur ? " selected" : ""}>${h(l)}</option>`).join("")}</select>`;

/** 一覧・埋め込みで共通の、ブラウザ内の絞り込み（URL の ?pref=&genre=&venue=&q=&limit= も読む） */
export const FILTER_SCRIPT = `
(() => {
  const qs = new URLSearchParams(location.search);
  const val = (id, key) => { const el = document.getElementById(id); if (el && qs.get(key)) el.value = qs.get(key); return el ? el.value : (qs.get(key) || ""); };
  const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  const apply = () => {
    const p = val("f-pref", "pref"), g = val("f-genre", "genre"), q = (val("f-q", "q") || "").trim().toLowerCase(), v = qs.get("venue") || "";
    const limit = Number(qs.get("limit") || 0);
    let n = 0;
    for (const li of document.querySelectorAll("li.card")) {
      const ok = li.dataset.end >= today && (!p || li.dataset.pref === p) && (!g || li.dataset.genres.split(" ").includes(g)) && (!v || li.dataset.venue === v) && (!q || li.dataset.text.includes(q));
      const show = ok && (!limit || n < limit);
      if (show) n++;
      li.hidden = !show;
    }
    for (const s of document.querySelectorAll("section.month")) s.hidden = !s.querySelector("li.card:not([hidden])");
    const empty = document.getElementById("empty"); if (empty) empty.hidden = n > 0;
    const count = document.getElementById("count"); if (count) count.textContent = n + " 件";
    if (parent !== window) parent.postMessage({ expograph: "height", height: document.documentElement.scrollHeight }, "*");
  };
  for (const id of ["f-pref", "f-genre", "f-q"]) { const el = document.getElementById(id); if (el) el.addEventListener("input", () => {
    const u = new URL(location.href);
    for (const [i, k] of [["f-pref", "pref"], ["f-genre", "genre"], ["f-q", "q"]]) { const e2 = document.getElementById(i); if (e2 && e2.value) u.searchParams.set(k, e2.value); else u.searchParams.delete(k); }
    history.replaceState(null, "", u); qs.delete("pref"); qs.delete("genre"); qs.delete("q"); apply();
  }); }
  apply();
  addEventListener("resize", apply);
})();`;

export const LIST_CSS = `
.filters{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:8px 0 4px}
.filters select,.filters input{font:inherit;padding:6px 8px;border:1px solid var(--line);border-radius:8px;background:#fff}
.month h2{font-size:1rem;margin:20px 0 8px;color:var(--sub)}
.cards{list-style:none;margin:0;padding:0;background:var(--card);border:1px solid var(--line);border-radius:12px}
.card{display:flex;gap:12px;padding:10px 14px;border-bottom:1px solid var(--line)}
.card:last-child{border-bottom:0}
.card .when{flex:0 0 9.5em;font-size:.9rem;color:var(--sub);padding-top:2px;white-space:nowrap;font-variant-numeric:tabular-nums}
.card .what a{font-weight:600;text-decoration:none}.card .what a:hover{text-decoration:underline}
.card .where{font-size:.85rem;color:var(--sub)}
.card.cancelled .what a{text-decoration:line-through;color:var(--sub)}
@media (max-width:560px){.card{flex-direction:column;gap:2px}.card .when{flex:none}}
`;

export function renderListPage(items: EventWithVenue[], base: string, opts: ListPageOptions = {}): string {
  const p = opts.params ?? {};
  const st = opts.staticPreview;
  const icsQuery = st ? "" : new URLSearchParams(Object.entries(p).filter(([, v]) => v) as [string, string][]).toString();
  return `<!doctype html>
<html lang="ja"><head>
${head({ title: `${SITE_NAME} | ${SITE_TAGLINE}`, description: "近畿（大阪・京都・兵庫・奈良・滋賀・和歌山）の展示会・学会・技術イベントを、会場の公式情報から毎日自動で集めています。カレンダー登録、埋め込み、AI エージェントからの利用に対応。", url: `${base}/`, image: `${base}/og.png` }, base, LIST_CSS)}
</head><body>
${siteHeader(base, st)}
<main class="wrap">
<p class="muted">近畿の展示会・学会・技術イベントを、会場の公式情報から毎日集めています。</p>
<form class="filters" ${st ? 'onsubmit="return false"' : 'method="get" action="/"'}>
${sel("f-pref", PREF_OPTIONS, p.area?.replace("jp-", "") ?? "")}
${sel("f-genre", GENRE_OPTIONS, p.genre ?? "")}
<input type="search" id="f-q" name="q" placeholder="キーワード（例: AI、ロボット、学会）" value="${h(p.q ?? "")}">
<span id="count" class="muted"></span>
<a class="muted" href="${base}/v1/events.ics${icsQuery ? `?${icsQuery}` : ""}">iCal で購読</a>
</form>
${opts.message ? `<p class="chip warn">${h(opts.message)}</p>` : ""}
${groupedList(items, base)}
<p id="empty" class="muted" hidden>条件に合う催事はありません。</p>
</main>
${siteFooter(base)}
<script>${FILTER_SCRIPT}</script>
</body></html>`;
}
