// イベントごとのページ（固定 URL）。note などから張ったときにリンクカードが出るよう OGP を付ける。
import type { EventWithVenue } from "../api/search";
import { eventTransitUrl, googleCalendarUrl, toJsonLd } from "../api/format";
import { h, head, siteHeader, siteFooter, jaDateRange, hallLabel, venueLabel, genreNames, eventPath, SITE_NAME } from "./common";

export interface EventPageOptions {
  staticPreview?: { generatedAt: string };
  /** 同じ会場のこれからの催事 */
  related?: EventWithVenue[];
}

const STATUS_LABEL: Record<string, string> = { cancelled: "中止", postponed: "延期" };

/** 保存済みの URL でも http(s) 以外はリンクにしない（取り込み時の検証をすり抜けた過去の行への防御） */
function safeHttpUrl(u: string | null): string | null {
  if (!u) return null;
  try {
    const p = new URL(u).protocol;
    return p === "http:" || p === "https:" ? u : null;
  } catch {
    return null;
  }
}

export function eventDescription(e: EventWithVenue): string {
  const org = e.o_name ?? e.organizer_name;
  const g = genreNames(e, 2).join("・");
  return [`${jaDateRange(e)}`, `${venueLabel(e)}${hallLabel(e) ? `（${hallLabel(e)}）` : ""}`, org ? `主催: ${org}` : "", g].filter(Boolean).join(" / ");
}

export function renderEventPage(e: EventWithVenue, base: string, opts: EventPageOptions = {}): string {
  const url = base + eventPath(e.id);
  const status = STATUS_LABEL[e.status];
  const title = `${status ? `【${status}】` : ""}${e.name} | ${SITE_NAME}`;
  const org = e.o_name ?? e.organizer_name;
  const shareText = [title, eventDescription(e), url].join("\n");
  const lineUrl = `https://line.me/R/share?text=${encodeURIComponent(shareText)}`;
  const jsonUrl = opts.staticPreview ? `${base}/v1/events/${e.id}.json` : `${base}/v1/events/${e.id}`;
  const venueUrl = safeHttpUrl(e.v_url);
  const organizerUrl = safeHttpUrl(e.o_url);
  let sourceUrl = safeHttpUrl(e.source_url);
  let sourceHost = e.source_url;
  try {
    if (sourceUrl) sourceHost = new URL(sourceUrl).host;
  } catch {
    sourceUrl = null;
  }
  const rows: [string, string][] = [
    ["日程", h(jaDateRange(e))],
    ["会場", `${venueUrl ? `<a href="${h(venueUrl)}" rel="noopener">${h(venueLabel(e))}</a>` : h(venueLabel(e))}${hallLabel(e) ? `<div class="muted">${h(hallLabel(e))}</div>` : ""}${e.v_address ? `<div class="muted">${h(e.v_address)}</div>` : ""}`],
  ];
  if (org) rows.push(["主催", organizerUrl ? `<a href="${h(organizerUrl)}" rel="noopener">${h(org)}</a>` : h(org)]);
  const genres = genreNames(e, 4);
  const transit = eventTransitUrl(e);
  if (transit) rows.push(["アクセス", `<a href="${h(transit)}" target="_blank" rel="noopener noreferrer">Google マップで公共交通の経路を調べる ↗</a>`]);
  if (genres.length) rows.push(["ジャンル", genres.map((g) => `<span class="chip">${h(g)}</span>`).join("")]);
  rows.push(["出典", `${sourceUrl ? `<a href="${h(sourceUrl)}" rel="noopener">${h(sourceHost)}</a>` : h(sourceHost)} <span class="muted">（${h(e.fetched_at.slice(0, 10))} 取得）</span>`]);

  const related = (opts.related ?? []).filter((r) => r.id !== e.id).slice(0, 6);
  return `<!doctype html>
<html lang="ja"><head>
${head({ title, description: eventDescription(e), url, image: `${base}/og.png`, type: "article", jsonld: { ...toJsonLd(e, base), "@id": url, url: e.url ?? url } }, base, EVENT_CSS)}
</head><body>
${siteHeader(base, opts.staticPreview)}
<main class="wrap">
<p class="muted"><a href="${base}/">一覧</a> › ${h(venueLabel(e))}</p>
<article class="event">
${status ? `<p class="chip warn">${h(status)}</p>` : ""}
<h1>${h(e.name)}</h1>
<table class="facts">${rows.map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join("")}</table>
<p class="actions">
${safeHttpUrl(e.url) ? `<a class="btn primary" href="${h(safeHttpUrl(e.url)!)}" rel="noopener">公式ページ</a>` : ""}
<a class="btn" href="${h(googleCalendarUrl(e))}" rel="noopener">Google カレンダーに追加</a>
<a class="btn" href="${base}/v1/events/${h(e.id)}.ics?download=1">カレンダーに登録（.ics）</a>
<a class="btn" href="${h(lineUrl)}" target="_blank" rel="noopener noreferrer">LINEで送る</a>
</p>
<p class="muted">この情報は自動で集めたものです。日程や内容は公式ページで確かめてください。 · <a href="${jsonUrl}">JSON</a></p>
</article>
${
  related.length
    ? `<section><h2>${h(venueLabel(e))}のこれからの催事</h2><ul class="related">${related
        .map((r) => `<li><span class="muted">${h(jaDateRange(r, false))}</span> <a href="${base}${eventPath(r.id)}">${h(r.name)}</a></li>`)
        .join("")}</ul></section>`
    : ""
}
</main>
${siteFooter(base)}
</body></html>`;
}

const EVENT_CSS = `
.event{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:20px}
.event h1{font-size:1.4rem;margin:.2em 0 .6em;line-height:1.4}
.facts{border-collapse:collapse;width:100%}
.facts th{width:6em;text-align:left;color:var(--sub);font-weight:400;vertical-align:top;padding:6px 8px 6px 0;font-size:.9rem}
.facts td{padding:6px 0;border-bottom:1px solid var(--line)}
.actions{display:flex;gap:8px;flex-wrap:wrap;margin:16px 0 8px}
section h2{font-size:1rem;margin:24px 0 8px}
.related{list-style:none;padding:0;margin:0;background:var(--card);border:1px solid var(--line);border-radius:12px}
.related li{padding:8px 12px;border-bottom:1px solid var(--line)}.related li:last-child{border-bottom:0}
`;
