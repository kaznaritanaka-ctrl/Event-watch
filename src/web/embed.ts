// 他のサイトに埋め込む一覧（iframe）。条件は URL の ?pref=&genre=&venue=&q=&limit= で指定する。
import type { EventWithVenue } from "../api/search";
import { h, BASE_CSS, SITE_NAME, PREF_OPTIONS, genreSelect } from "./common";
import { groupedList, FILTER_SCRIPT, LIST_CSS } from "./list";

/** opts を渡したときはサーバーで絞り込み済み（total: 条件に合う件数、more: 続きを本体の一覧で見る URL） */
export function renderEmbedPage(items: EventWithVenue[], base: string, opts?: { total: number | null; more: string | null; sort?: string }): string {
  return `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${SITE_NAME} 埋め込み一覧</title><meta name="robots" content="noindex">
<base target="_blank">
<style>${BASE_CSS}${LIST_CSS}
body{background:transparent}.wrap{padding:0}.month h2{margin:8px 0 4px;font-size:.85rem}
.embed-foot{font-size:.75rem;color:var(--sub);text-align:right;margin-top:6px}
</style></head><body${opts ? ' data-paged="1"' : ""}>
<div class="wrap">
${groupedList(items, base, "", false, opts?.sort)}
<p id="empty" class="muted"${opts && !items.length ? "" : " hidden"}>予定されている催事はありません。</p>
${opts?.more ? `<p class="embed-foot"><a href="${h(opts.more)}">すべて見る（${opts.total ?? ""} 件）</a></p>` : ""}
<p class="embed-foot">情報: <a href="${base}/">${SITE_NAME}</a>（会場の公式情報から自動で収集）</p>
</div>
<script>${FILTER_SCRIPT}</script>
</body></html>`;
}

/** 埋め込みの説明ページ。条件を選ぶとコードができる */
export function renderEmbedHelp(base: string, venues: { id: string; name: string }[]): string {
  const opt = (o: [string, string][]) => o.map(([v, l]) => `<option value="${h(v)}">${h(l)}</option>`).join("");
  return `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>一覧を埋め込む | ${SITE_NAME}</title>
<style>${BASE_CSS}
label{display:block;margin:8px 0 2px;font-size:.9rem}select,input,textarea{font:inherit;padding:6px 8px;border:1px solid var(--line);border-radius:8px;width:100%;max-width:420px}
textarea{max-width:none;height:7em;font-family:ui-monospace,monospace;font-size:.8rem}
iframe{width:100%;border:1px solid var(--line);border-radius:12px;background:#fff}
</style></head><body>
<header class="site-head"><div class="wrap"><a class="brand" href="${base}/">${SITE_NAME}</a></div></header>
<main class="wrap">
<h1 style="font-size:1.3rem">一覧をブログなどに埋め込む</h1>
<p class="muted">条件を選ぶと、貼り付け用のコードができます。予定は毎日自動で更新されます。iframe が使えない場所（note など）では、イベントごとのページの URL を貼ると、リンクカードで表示されます。</p>
<label>地域</label><select id="pref">${opt(PREF_OPTIONS)}</select>
<label>ジャンル</label>${genreSelect("genre")}
<label>会場</label><select id="venue"><option value="">すべての会場</option>${venues.map((v) => `<option value="${h(v.id)}">${h(v.name)}</option>`).join("")}</select>
<label>キーワード</label><input id="q" placeholder="例: AI">
<label>表示する件数</label><input id="limit" type="number" min="1" max="100" value="10">
<label>貼り付け用のコード</label><textarea id="code" readonly></textarea>
<h2 style="font-size:1rem">見た目</h2>
<div id="preview"></div>
</main>
<script>
(() => {
  const base = ${JSON.stringify(base)};
  const ids = ["pref", "genre", "venue", "q", "limit"];
  const make = () => {
    const u = new URL(base + "/embed/");
    for (const k of ids) { const v = document.getElementById(k).value.trim(); if (v) u.searchParams.set(k, v); }
    const code = '<iframe src="' + u + '" style="width:100%;height:480px;border:0" loading="lazy" title="${SITE_NAME} 催事一覧"></iframe>\\n<script>addEventListener("message",e=>{if(e.data&&e.data.expograph==="height")for(const f of document.querySelectorAll(\\'iframe[src^="' + base + '/embed/"]\\'))if(f.contentWindow===e.source)f.style.height=e.data.height+"px"})<\\/script>';
    document.getElementById("code").value = code;
    document.getElementById("preview").innerHTML = '<iframe src="' + u + '" style="height:480px" loading="lazy"></iframe>';
  };
  for (const k of ids) document.getElementById(k).addEventListener("input", make);
  make();
})();
</script>
</body></html>`;
}
