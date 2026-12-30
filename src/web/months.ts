import { eventPath, h, head, siteHeader, siteFooter, jaDateRange, venueLabel, hallLabel } from "./common";
import { AREAS, type EventWithVenue } from "../api/search";

export const regions = AREAS.filter(a => a.level === "region");
export const size = 100;
export const regionPath = (id: string) => "/events/" + id.slice(3) + "/";
export const pagePath = (id: string, ym: string, n = 1) => regionPath(id) + ym + "/" + (n > 1 ? "page/" + n + "/" : "");
export function shift(ym: string, delta: number) {
  return new Date(Date.UTC(+ym.slice(0,4), +ym.slice(5)-1+delta, 1)).toISOString().slice(0,7);
}
const label = (ym: string) => ym.slice(0,4) + "年" + Number(ym.slice(5)) + "月";
const css = `
.archive{overflow-wrap:anywhere}
.archive h1{font-size:clamp(1.25rem,4vw,1.8rem);line-height:1.45}
.archive nav,.archive .links{display:flex;gap:8px 18px;align-items:center;flex-wrap:wrap;font-size:.92rem}
.archive .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,195px),1fr));gap:12px;padding:0;list-style:none}
.archive .grid a,.archive article{display:block;background:var(--card);border:1px solid var(--line);padding:16px;border-radius:12px}
.archive .grid a{font-weight:600;text-decoration:none}
.archive .grid a:hover{border-color:var(--accent)}
.archive .grid span{display:block;margin-top:4px;font-weight:400}
.archive article{margin:12px 0}
.archive h2{font-size:1.1rem;margin:6px 0}
.archive article p{margin:4px 0;font-size:.95rem}
.archive article .links{margin-top:10px}
.archive nav{margin:16px 0}
`;
type Link = { name: string; path: string; note?: string };
function layout(base: string, title: string, path: string, crumbs: Link[], body: string, items: Link[], offset = 0, alt = "") {
  const trail = [{ name: "トップ", path: "/" }, ...crumbs];
  const graph = [
    { "@type": "BreadcrumbList", itemListElement: [...trail, { name: title, path }].map((x,i) =>
      ({ "@type": "ListItem", position: i+1, name: x.name, item: base+x.path })) },
    { "@type": "ItemList", name: title, itemListElement: items.map((x,i) =>
      ({ "@type": "ListItem", position: offset+i+1, name: x.name, url: base+x.path })) },
  ];
  return `<!doctype html><html lang="ja"><head>${head({ title: title+" | ExpoGraph", url: base+path,
    description: title+"。展示会・学会・テックイベントの日程、会場、公式情報を確認できます。オンライン開催を含みます。",
    image: base+"/og.png", jsonld: { "@context": "https://schema.org", "@graph": graph }, noindex: !items.length }, base, css)}
    ${alt}</head><body>${siteHeader(base)}<main class="wrap archive">
    <nav aria-label="パンくずリスト">${trail.map(x=>`<a href="${h(x.path)}">${h(x.name)}</a>`).join(" › ")}</nav>
    <h1>${h(title)}</h1>${body}</main>${siteFooter(base)}</body></html>`;
}
const root = { name: "地域別イベント一覧", path: "/events/" };
type Region = typeof regions[number];
const link = (a: Region) => ({ name: a.name, path: regionPath(a.id) });
function grid(items: Link[]) {
  return `<ul class="grid">${items.map(x=>`<li><a href="${h(x.path)}">${h(x.name)}${x.note ? `<span class="muted">${h(x.note)}</span>` : ""}</a></li>`).join("")}</ul>`;
}
export function national(base: string) {
  const links = regions.map(link);
  return layout(base, root.name, root.path, [], "<p>地域を選び、月ごとの展示会・学会を探せます。</p>"+grid(links), links);
}
export function regional(base: string, region: Region, months: { ym: string; total: number }[]) {
  const links = months.map(m=>({ name: label(m.ym), path: pagePath(region.id,m.ym), note: m.total+"件" }));
  return layout(base, region.name+"の月別イベント一覧", regionPath(region.id), [root],
    links.length ? "<p>会期が重なるイベントと全国のオンライン開催を含みます。</p>"+grid(links) : "<p>掲載予定はありません。</p>", links);
}
export function monthly(base: string, region: Region, ym: string, n: number, rows: EventWithVenue[], total: number) {
  const path = pagePath(region.id,ym,n);
  const title = label(ym)+"の"+region.name+"の展示会・学会・テックイベント"+(n>1 ? "（"+n+"ページ目）" : "");
  const offset = (n-1)*size;
  const links = rows.map(e=>({ name: e.name, path: eventPath(e.id) }));
  const file = base+regionPath(region.id)+ym;
  const alt = `<link rel="alternate" type="text/plain" href="${h(file)}.txt"><link rel="alternate" type="text/csv" href="${h(file)}.csv">`;
  const pager = `<nav aria-label="ページ移動">
    ${n>1 ? `<a href="${pagePath(region.id,ym,n-1)}">← 前のページ</a>` : ""}
    <strong>全${total}件${total ? `中 ${offset+1}〜${offset+rows.length}件` : ""}</strong>
    ${offset+rows.length<total ? `<a href="${pagePath(region.id,ym,n+1)}">次のページ →</a>` : ""}</nav>`;
  const cards = rows.map((e,i)=>{
    const official = [e.url,e.source_url].find(u=>u && /^https?:\/\//i.test(u));
    const venue = [venueLabel(e), hallLabel(e)].filter(Boolean).join(" ");
    return `<article><strong>${h(jaDateRange(e))}</strong>
      <h2><a href="${h(links[i].path)}">${h(e.name)}</a></h2>
      <p>${e.attendance_mode==="online" ? "オンライン" : (e.attendance_mode==="mixed" ? "現地＋オンライン" : "現地")+" · "+h(venue)}</p>
      <div class="links">${official ? `<a href="${h(official)}" rel="noopener">公式・出典</a>` : ""}
      <a href="/v1/events/${encodeURIComponent(e.id)}.ics?download=1">iCal に追加</a></div></article>`;
  }).join("");
  const nav = (total ? [-1,1] : []).map(d=>shift(ym,d)).filter(m=>m.startsWith("20")).map(m=>
    `<a href="${pagePath(region.id,m)}">${label(m)}</a>`).join("");
  return layout(base,title,path,[root,link(region)],`<nav aria-label="前後の月">${nav}</nav>
    <p>日本時間。会期が重なるイベントと全国のオンライン開催を含みます。休催日や参加条件は公式情報をご確認ください。</p>
    <div class="links">全件を取得 <a href="${h(file)}.txt">TXT</a><a href="${h(file)}.csv">CSV</a></div>
    ${pager}${cards || "<p>この月の掲載はありません。</p>"}${total>size ? pager : ""}`,links,offset,alt);
}
