// 人向けの一覧ページ。月ごとにまとめ、1 件ごとにイベントのページへつなぐ。
import type { EventWithVenue } from "../api/search";
import { h, head, siteHeader, siteFooter, shortDateRange, hallLabel, venueLabel, genreTags, genreChips, eventPath, dataAttrs, PREF_OPTIONS, SITE_NAME, SITE_TAGLINE, GENRE_CHIP_SCRIPT, GENRE_CHIP_CSS } from "./common";

export interface ListPageOptions {
  /** 静的プレビュー。絞り込みはブラウザ内で行う */
  staticPreview?: { generatedAt: string };
  params?: Record<string, string | undefined>;
  message?: string | null;
  /** サーバーで絞り込み、ページに分けて出すとき（公開サイト）。total: 条件に合う件数、next/first: 次のページ・最初のページの URL */
  paging?: { total: number | null; next: string | null; first: string | null };
  /** ?sort が無いときの並び（既定 start） */
  defaultSort?: string;
}

export function monthKey(ymd: string): string {
  return ymd.slice(0, 7);
}

export function eventCard(e: EventWithVenue, base: string, target = "", selectable = false): string {
  const g = genreTags(e, 2);
  const cancelled = e.status === "cancelled";
  return `<li class="card${cancelled ? " cancelled" : ""}" ${dataAttrs(e)}>
${selectable && !cancelled ? `<label class="pick" title="カレンダーに登録する"><input type="checkbox" class="pick-box" value="${h(e.id)}" aria-label="${h(e.name)} をカレンダーに登録する"></label>` : selectable ? '<span class="pick"></span>' : ""}
<div class="when">${h(shortDateRange(e))}</div>
<div class="what"><a href="${base}${eventPath(e.id)}"${target}>${h(e.name)}</a>${cancelled ? ' <span class="chip warn">中止</span>' : ""}
<div class="where">${h(venueLabel(e))}${hallLabel(e) ? ` · ${h(hallLabel(e))}` : ""}${(e.o_name ?? e.organizer_name) ? ` · ${h(e.o_name ?? e.organizer_name)}` : ""}</div>
<div>${g.map((x) => `<a class="chip" href="${base}/?genre=${encodeURIComponent(x.id)}"${target}>${h(x.label)}</a>`).join("")}</div></div>
</li>`;
}

/**
 * 月ごとにまとめた一覧。sort=ending（終了が近い順）のときは終了月でまとめる。
 * 開始月でまとめると、終了日順に並べた結果が開始月の見出しの下に組み直され、
 * 開始日順と同じ見た目に戻ってしまう（2026-12-26 利用者「並びが変わっていない」）。
 */
export function groupedList(items: EventWithVenue[], base: string, target = "", selectable = false, sort: string = "start"): string {
  const byEnd = sort === "ending";
  const groups = new Map<string, EventWithVenue[]>();
  for (const e of items) {
    const k = monthKey(byEnd ? (e.end_date ?? e.start_date) : e.start_date);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(e);
  }
  return [...groups]
    .map(([k, list]) => {
      const [y, m] = k.split("-").map(Number);
      return `<section class="month" data-month="${k}"><h2>${y}年${m}月${byEnd ? "に終了" : ""}</h2><ul class="cards">${list.map((e) => eventCard(e, base, target, selectable)).join("\n")}</ul></section>`;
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
  // サーバーで絞り込んだページ（data-paged）では、条件を変えたらフォームを送り直す
  if (document.body.dataset.paged) {
    for (const id of ["f-pref", "f-genre", "f-online", "f-starts-from", "f-starts-to", "f-sort"]) { const el = document.getElementById(id); if (el) el.addEventListener("change", () => el.form.submit()); }
    const send = () => { if (parent !== window) parent.postMessage({ expograph: "height", height: document.documentElement.scrollHeight }, "*"); };
    send(); addEventListener("resize", send);
    return;
  }
  const apply = () => {
    const p = val("f-pref", "pref"), g = val("f-genre", "genre"), q = (val("f-q", "q") || "").trim().toLowerCase(), v = qs.get("venue") || "";
    const sf = val("f-starts-from", "starts_from"), st = val("f-starts-to", "starts_to");
    const so = val("f-sort", "sort");
    // 並び替え。ending = 終了日が近い順（終了月でまとめる）、start = 開始日順（開始月でまとめる）
    const key = so === "ending" ? "end" : "start", sub = key === "end" ? "start" : "end";
    const cards = [...document.querySelectorAll("section.month li.card")];
    if (cards.length) {
      const first = document.querySelector("section.month");
      const host = first.parentNode, anchor = document.createComment("months");
      host.insertBefore(anchor, first);
      for (const s of [...document.querySelectorAll("section.month")]) s.remove();
      cards.sort((a, b) => (a.dataset[key] < b.dataset[key] ? -1 : a.dataset[key] > b.dataset[key] ? 1 : a.dataset[sub] < b.dataset[sub] ? -1 : a.dataset[sub] > b.dataset[sub] ? 1 : 0));
      let cur = null, curKey = "";
      for (const li of cards) {
        const mk = (li.dataset[key] || "").slice(0, 7);
        if (!cur || mk !== curKey) {
          curKey = mk;
          const [y, m] = mk.split("-").map(Number);
          cur = document.createElement("section"); cur.className = "month"; cur.dataset.month = mk;
          const h2 = document.createElement("h2"); h2.textContent = y + "年" + m + "月" + (key === "end" ? "に終了" : "");
          const ul = document.createElement("ul"); ul.className = "cards";
          cur.append(h2, ul); host.insertBefore(cur, anchor);
        }
        cur.lastChild.appendChild(li);
      }
      anchor.remove();
    }
    const onEl = document.getElementById("f-online");
    if (onEl && qs.get("online") === "1") onEl.checked = true;
    const online = onEl ? onEl.checked : qs.get("online") === "1";
    const limit = Number(qs.get("limit") || 0);
    let n = 0;
    for (const li of document.querySelectorAll("li.card")) {
      const ok = li.dataset.end >= today && (!sf || li.dataset.start >= sf) && (!st || li.dataset.start <= st) && (!p || (p.startsWith("r-") ? li.dataset.region === p.slice(2) : li.dataset.pref === p)) && (!g || li.dataset.genres.split(" ").includes(g)) && (!v || li.dataset.venue === v) && (!q || li.dataset.text.includes(q)) && (online || li.dataset.mode !== "online");
      const show = ok && (!limit || n < limit);
      if (show) n++;
      li.hidden = !show;
    }
    for (const s of document.querySelectorAll("section.month")) s.hidden = !s.querySelector("li.card:not([hidden])");
    const empty = document.getElementById("empty"); if (empty) empty.hidden = n > 0;
    const count = document.getElementById("count"); if (count) count.textContent = n + " 件";
    if (parent !== window) parent.postMessage({ expograph: "height", height: document.documentElement.scrollHeight }, "*");
  };
  for (const id of ["f-pref", "f-genre", "f-q", "f-online", "f-starts-from", "f-starts-to", "f-sort"]) { const el = document.getElementById(id); if (el) el.addEventListener(el.type === "checkbox" ? "change" : "input", () => {
    const u = new URL(location.href);
    for (const [i, k] of [["f-pref", "pref"], ["f-genre", "genre"], ["f-q", "q"], ["f-starts-from", "starts_from"], ["f-starts-to", "starts_to"], ["f-sort", "sort"]]) { const e2 = document.getElementById(i); if (e2 && e2.value && !(k === "sort" && e2.value === "start")) u.searchParams.set(k, e2.value); else u.searchParams.delete(k); }
    const o = document.getElementById("f-online"); if (o && o.checked) u.searchParams.set("online", "1"); else u.searchParams.delete("online");
    history.replaceState(null, "", u); qs.delete("pref"); qs.delete("genre"); qs.delete("q"); qs.delete("online"); qs.delete("starts_from"); qs.delete("starts_to"); qs.delete("sort"); apply();
  }); }
  apply();
  addEventListener("resize", apply);
})();`;

/** 利用統計: 絞り込みの条件を、入力が落ち着いてから 1 回だけ送る（個人を特定しない。/privacy/ 参照） */
export const STATS_SCRIPT = (base: string) => `
(() => {
  if (!navigator.sendBeacon) return;
  let timer = 0, last = "";
  const send = () => {
    const v = (id) => { const el = document.getElementById(id); return el ? el.value.trim() : ""; };
    const body = { kind: "search", pref: v("f-pref"), genre: v("f-genre"), q: v("f-q") };
    if (!body.pref && !body.genre && body.q.length < 2) return;
    const c = document.getElementById("count"); body.count = c ? parseInt(c.textContent, 10) || 0 : 0;
    const key = JSON.stringify([body.pref, body.genre, body.q]);
    if (key === last) return;
    last = key;
    navigator.sendBeacon(${JSON.stringify(base + "/v1/usage")}, new Blob([JSON.stringify(body)], { type: "text/plain" }));
  };
  const later = () => { clearTimeout(timer); timer = setTimeout(send, 2000); };
  for (const id of ["f-pref", "f-genre", "f-q"]) { const el = document.getElementById(id); if (el) el.addEventListener("input", later); }
  later();
})();`;

export const LIST_CSS = GENRE_CHIP_CSS + `
.filters{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:8px 0 4px}
.filters select,.filters input{font:inherit;padding:6px 8px;border:1px solid var(--line);border-radius:8px;background:#fff}
.month h2{font-size:1rem;margin:20px 0 8px;color:var(--sub)}
.cards{list-style:none;margin:0;padding:0;background:var(--card);border:1px solid var(--line);border-radius:12px}
.card{display:flex;gap:12px;padding:10px 14px;border-bottom:1px solid var(--line)}
.card:last-child{border-bottom:0}
.card .when{flex:0 0 9.5em;font-size:.9rem;color:var(--sub);padding-top:2px;font-variant-numeric:tabular-nums}
.card .what a{font-weight:600;text-decoration:none}.card .what a:hover{text-decoration:underline}
.card .where{font-size:.85rem;color:var(--sub)}
.card.cancelled .what a{text-decoration:line-through;color:var(--sub)}
.pager{display:flex;justify-content:space-between;margin:16px 0;font-weight:600}
.linkbtn{font:inherit;font-size:.85rem;background:none;border:0;color:var(--sub);text-decoration:underline;cursor:pointer;padding:0}
.pick{flex:0 0 auto;padding-top:3px}.pick input{width:18px;height:18px;cursor:pointer}
.calbar{position:sticky;bottom:0;margin-top:16px;padding:10px 0;background:linear-gradient(transparent,var(--bg) 30%)}
.calbar .inner{display:flex;gap:10px;align-items:center;flex-wrap:wrap;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:10px 14px;box-shadow:0 2px 10px rgba(0,0,0,.06)}
.calbar button{font:inherit;font-weight:600;padding:8px 14px;border:0;border-radius:8px;background:#1f3a5f;color:#fff;cursor:pointer}
.calbar button:disabled{background:#c9cfd8;cursor:default}
.calbar .clear{background:none;color:var(--sub);font-weight:400;padding:4px 6px;text-decoration:underline}
@media (max-width:560px){.card{flex-wrap:wrap;gap:2px 10px}.card .when{flex:1 1 auto}.card .what{flex:1 1 100%}}
`;

/**
 * 検索条件の保存（ブラウザの localStorage にだけ置き、サーバーには送らない）。
 * 「この条件を保存」をオンにしている間だけ保存し、オフにするか「消す」で削除する。
 * 一覧の絞り込み（FILTER_SCRIPT）より前に読み込み、URL に条件が無ければ保存した条件を URL に戻す。
 */
export const SAVE_SCRIPT = `
(() => {
  const KEY = "expograph.filters.v1";
  const keys = [["f-pref", "pref"], ["f-genre", "genre"], ["f-q", "q"], ["f-online", "online"]];
  const valueOf = (el) => (el.type === "checkbox" ? (el.checked ? el.value : "") : el.value);
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(KEY) || "null"); } catch {}
  const u = new URL(location.href);
  if (saved && !keys.some(([, k]) => u.searchParams.get(k))) {
    for (const [, k] of keys) if (saved[k]) u.searchParams.set(k, saved[k]);
    // サーバーで絞り込むページは、保存した条件で読み直す
    if (document.body.dataset.paged && keys.some(([, k]) => saved[k])) { location.replace(u); return; }
    history.replaceState(null, "", u);
  }
  const box = document.getElementById("f-save"), del = document.getElementById("f-save-clear");
  box.checked = !!saved; del.hidden = !saved;
  const store = () => {
    if (!box.checked) return;
    const v = {};
    for (const [id, k] of keys) { const el = document.getElementById(id); if (el && valueOf(el)) v[k] = valueOf(el); }
    try { localStorage.setItem(KEY, JSON.stringify(v)); del.hidden = false; } catch {}
  };
  const clear = () => { try { localStorage.removeItem(KEY); } catch {} box.checked = false; del.hidden = true; };
  box.addEventListener("change", () => (box.checked ? store() : clear()));
  del.addEventListener("click", clear);
  for (const [id] of keys) { const el = document.getElementById(id); if (el) el.addEventListener(el.type === "checkbox" ? "change" : "input", store); }
})();`;

/** チェックを入れたイベントだけを .ics にしてカレンダーに登録する */
export const PICK_SCRIPT = (base: string) => `
(() => {
  const btn = document.getElementById("cal-add"), clear = document.getElementById("cal-clear"), n = document.getElementById("cal-n");
  const boxes = () => [...document.querySelectorAll(".pick-box")];
  const update = () => {
    const ids = boxes().filter((b) => b.checked).map((b) => b.value);
    n.textContent = ids.length;
    btn.disabled = ids.length === 0;
    clear.hidden = ids.length === 0;
    return ids;
  };
  document.addEventListener("change", (e) => { if (e.target.classList && e.target.classList.contains("pick-box")) update(); });
  btn.addEventListener("click", () => {
    const ids = update();
    if (ids.length) location.href = ${JSON.stringify(base)} + "/v1/events.ics?ids=" + ids.slice(0, 100).join(",") + "&download=1";
  });
  clear.addEventListener("click", () => { for (const b of boxes()) b.checked = false; update(); });
  update();
})();`;

export function renderListPage(items: EventWithVenue[], base: string, opts: ListPageOptions = {}): string {
  const p = opts.params ?? {};
  const st = opts.staticPreview;
  const pg = opts.paging;
  const sort = p.sort || opts.defaultSort || "start";
  return `<!doctype html>
<html lang="ja"><head>
${head({ title: `${SITE_NAME} | ${SITE_TAGLINE}`, description: "全国の展示会・学会・技術イベントを、会場・主催者の公式情報から毎日自動で集めています。カレンダー登録、埋め込み、AI エージェントからの利用に対応。", url: `${base}/`, image: `${base}/og.png` }, base, LIST_CSS)}
</head><body${pg ? ' data-paged="1"' : ""}>
${siteHeader(base, st)}
<main class="wrap">
<p class="muted">全国の展示会・学会・技術イベントを、会場・主催者の公式情報から毎日集めています（いまは近畿・名古屋・関東が厚く、ほかの地域を順に増やしています）。</p>
<form class="filters" ${st ? 'onsubmit="return false"' : 'method="get" action="/"'}>
${sel("f-pref", PREF_OPTIONS, p.pref ?? "")}
<input type="search" id="f-q" name="q" placeholder="キーワード（例: AI、ロボット、学会）" value="${h(p.q ?? "")}">
${p.venue ? `<input type="hidden" name="venue" value="${h(p.venue)}">` : ""}${pg ? '<button type="submit" class="linkbtn">検索</button>' : ""}
<label class="muted" style="font-size:.85rem;display:inline-flex;gap:4px;align-items:center"><input type="checkbox" id="f-online" name="online" value="1"${p.online === "1" ? " checked" : ""}> オンライン開催を含む</label>
<label class="muted" style="font-size:.85rem;display:inline-flex;gap:4px;align-items:center">始まる日 <input type="date" id="f-starts-from" name="starts_from" value="${h(p.starts_from ?? "")}"> 〜 <input type="date" id="f-starts-to" name="starts_to" value="${h(p.starts_to ?? "")}"></label>
<label class="muted" style="font-size:.85rem;display:inline-flex;gap:4px;align-items:center">並び ${sel("f-sort", [["start", "開始日順"], ["ending", "終了が近い順"]], sort)}</label>
<span id="count" class="muted">${pg && pg.total !== null ? `${pg.total} 件` : ""}</span>
<label class="muted" style="font-size:.85rem;display:inline-flex;gap:4px;align-items:center"><input type="checkbox" id="f-save"> この条件を保存</label>
<button type="button" id="f-save-clear" class="linkbtn" hidden>保存した条件を消す</button>
${genreChips(p.genre ?? "")}
</form>
<p class="muted" style="font-size:.85rem;margin:4px 0 0">登録したいイベントにチェックを入れて「カレンダーに登録」を押すと、選んだものだけをカレンダーに追加できます。</p>
${opts.message ? `<p class="chip warn">${h(opts.message)}</p>` : ""}
${groupedList(items, base, "", true, sort)}
<p id="empty" class="muted"${pg && !items.length ? "" : " hidden"}>条件に合う催事はありません。</p>
${pg && (pg.next || pg.first) ? `<nav class="pager">${pg.first ? `<a href="${h(pg.first)}">← 最初から</a>` : "<span></span>"}${pg.next ? `<a href="${h(pg.next)}">次の ${items.length} 件 →</a>` : ""}</nav>` : ""}
<div class="calbar"><div class="inner"><button type="button" id="cal-add" disabled>カレンダーに登録（<span id="cal-n">0</span> 件）</button><button type="button" class="clear" id="cal-clear" hidden>選択を外す</button><span class="muted" style="font-size:.8rem">.ics ファイルを開くと、お使いのカレンダーに追加されます</span></div></div>
</main>
${siteFooter(base)}
<script>${SAVE_SCRIPT}${FILTER_SCRIPT}${GENRE_CHIP_SCRIPT}${PICK_SCRIPT(base)}${STATS_SCRIPT(base)}</script>
</body></html>`;
}
