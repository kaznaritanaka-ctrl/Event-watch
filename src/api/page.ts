// 人向けの簡易一覧ページ（API の結果を表示するだけの薄い画面）
import type { EventWithVenue, SearchParams } from "./search";
import { dateLabel } from "./format";
import { genreById } from "../ingest/classify";
import { parseJsonArray } from "../db";

const h = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export interface PageOptions {
  /** GitHub Pages などの静的プレビュー。検索フォームの代わりにブラウザ内で絞り込み、API と MCP は動かない旨を出す */
  staticPreview?: { generatedAt: string };
}

export function renderIndexPage(items: EventWithVenue[], p: SearchParams, base: string, message: string | null, opts: PageOptions = {}): string {
  const st = opts.staticPreview;
  const jsonLink = (id: string) => (st ? `${base}/v1/events/${h(id)}.json` : `${base}/v1/events/${h(id)}`);
  const rows = items
    .map((e) => {
      const genres = parseJsonArray(e.genres).slice(0, 3).map((g) => `<span class="tag">${h(genreById(g)?.name ?? g)}</span>`).join(" ");
      const topGenres = parseJsonArray(e.genres).filter((g) => !g.includes(".")).join(" ");
      return `<tr data-pref="${h(e.pref_code ?? "")}" data-genres="${h(topGenres)}" data-text="${h(`${e.name} ${e.v_name ?? e.venue_name ?? ""} ${e.o_name ?? e.organizer_name ?? ""}`.toLowerCase())}"${e.status === "cancelled" ? ' class="cancelled"' : ""}>
<td class="date">${h(dateLabel(e))}</td>
<td><a href="${h(e.url ?? e.source_url)}" rel="noopener">${h(e.name)}</a>${e.status !== "scheduled" ? ` <strong>(${h(e.status)})</strong>` : ""}<div class="meta">${genres}</div></td>
<td>${h(e.v_name ?? e.venue_name ?? "")}${e.hall && e.hall !== (e.v_name ?? e.venue_name) ? `<div class="meta">${h(e.hall)}</div>` : ""}</td>
<td class="meta">${h(e.o_name ?? e.organizer_name ?? "")}</td>
<td class="meta"><a href="${base}/v1/events/${h(e.id)}.ics">.ics</a> · <a href="${jsonLink(e.id)}">JSON</a> · <a href="${h(e.source_url)}" rel="noopener">出典</a></td>
</tr>`;
    })
    .join("\n");
  const sel = (name: string, opts: [string, string][], cur?: string) =>
    `<select name="${name}">${opts.map(([v, l]) => `<option value="${h(v)}"${v === (cur ?? "") ? " selected" : ""}>${h(l)}</option>`).join("")}</select>`;
  const dynamicForm = `<form method="get" action="/">
${sel("area", [["", "近畿すべて"], ["jp-27", "大阪"], ["jp-26", "京都"], ["jp-28", "兵庫"], ["jp-29", "奈良"], ["jp-25", "滋賀"], ["jp-30", "和歌山"]], p.area)}
${sel("genre", [["", "すべてのジャンル"], ["business", "ビジネス・展示会"], ["academic", "学術・学会"], ["tech", "テック・コミュニティ"], ["business.it-dx", "IT・DX"], ["business.manufacturing", "製造・ものづくり"], ["business.medical", "医療・ヘルスケア"]], p.genre)}
<input type="date" name="from" value="${h(p.from ?? "")}" aria-label="開始日"><input type="date" name="to" value="${h(p.to ?? "")}" aria-label="終了日">
<input type="search" name="q" value="${h(p.q ?? "")}" placeholder="キーワード"><button>絞り込む</button>
<a href="${base}/v1/events.ics?${new URLSearchParams(Object.entries(p).filter(([, v]) => v) as [string, string][]).toString()}">この条件を iCal で購読</a>
</form>`;
  const staticFilter = `<form onsubmit="return false">
<select id="f-pref"><option value="">近畿すべて</option><option value="27">大阪</option><option value="26">京都</option><option value="28">兵庫</option><option value="29">奈良</option><option value="25">滋賀</option><option value="30">和歌山</option></select>
<select id="f-genre"><option value="">すべてのジャンル</option><option value="business">ビジネス・展示会</option><option value="academic">学術・学会</option><option value="tech">テック・コミュニティ</option></select>
<input type="search" id="f-q" placeholder="キーワード">
</form>
<script>
(() => {
  const f = () => {
    const p = document.getElementById("f-pref").value, g = document.getElementById("f-genre").value, q = document.getElementById("f-q").value.trim().toLowerCase();
    for (const tr of document.querySelectorAll("tbody tr[data-pref]")) {
      const ok = (!p || tr.dataset.pref === p) && (!g || tr.dataset.genres.split(" ").includes(g)) && (!q || tr.dataset.text.includes(q));
      tr.style.display = ok ? "" : "none";
    }
  };
  for (const id of ["f-pref", "f-genre", "f-q"]) document.getElementById(id).addEventListener("input", f);
})();
</script>`;
  return `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>ExpoGraph | 近畿圏の技術系展示会・学会</title>
<link rel="alternate" type="text/plain" href="${base}/llms.txt" title="llms.txt">
<link rel="service-desc" type="application/json" href="${base}/openapi.json">
<style>
body{font-family:system-ui,-apple-system,"Hiragino Sans","Noto Sans JP",sans-serif;margin:0;color:#1a1a1a;background:#fafafa}
header,main,footer{max-width:1100px;margin:0 auto;padding:16px}
h1{font-size:1.4rem;margin:.2em 0}p.lead{color:#555;margin:.2em 0 1em}
form{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px}input,select,button{font:inherit;padding:6px 8px}
table{width:100%;border-collapse:collapse;background:#fff}th,td{text-align:left;padding:8px;border-bottom:1px solid #e5e5e5;vertical-align:top}
th{font-size:.85rem;color:#555}.date{white-space:nowrap}.meta{font-size:.8rem;color:#666}.tag{display:inline-block;background:#eef3ff;color:#2a4a9a;border-radius:4px;padding:0 6px;margin-top:2px}
tr.cancelled td{color:#999;text-decoration:line-through}.notice{background:#fff7e0;border:1px solid #f0d890;padding:8px 12px;border-radius:6px}.err{color:#b00}
</style></head><body>
<header><h1>ExpoGraph</h1><p class="lead">近畿圏の技術系の展示会・学会を、エージェントが使える形で集めています。<a href="${base}/llms.txt">llms.txt</a> · <a href="${base}/openapi.json">OpenAPI</a> · ${st ? `<a href="${base}/v1/events.json">events.json</a> · <a href="${base}/v1/events.ics">events.ics</a> · <a href="${base}/v1/sources.json">収集元と網羅状況</a>` : `MCP: <code>${h(base)}/mcp</code> · <a href="${base}/v1/sources">収集元と網羅状況</a>`}</p>
${st ? `<p class="notice">これはプレビュー版です（${h(st.generatedAt)} 時点のスナップショット）。検索 API・MCP・ウォッチは公開ドメインの決定後に動かします。</p>` : ""}</header>
<main>
${st ? staticFilter : dynamicForm}
${message ? `<p class="err">${h(message)}</p>` : ""}
<table><thead><tr><th>日程</th><th>名称</th><th>会場</th><th>主催</th><th></th></tr></thead><tbody>
${rows || `<tr><td colspan="5">該当するイベントはありません。</td></tr>`}
</tbody></table>
</main>
<footer class="meta">情報は各会場・主催者の公開ページから自動で集めたもので、正確性は保証しません。参加前に公式ページをご確認ください。掲載の停止・訂正のご依頼は <a href="https://github.com/kaznaritanaka-ctrl/event-watch/issues">GitHub の Issue</a> へ。</footer>
</body></html>`;
}
