// 自治体の「イベント情報集約サイト」（株式会社インフォモーションの仕組み。奈良県・大津市・四日市市など）を読む。
// 各サイトは sitemap.xml に全イベントのページを更新日時（lastmod）付きで載せ、各ページに schema.org/Event の JSON-LD と
// 元の情報（市町村の広報誌・施設のページなど）の「参照URL」を持つ。一覧は JavaScript で描くので、sitemap から個別ページを読む。
// CPU を節約するため HTML 全体は解析せず、正規表現で必要な部分だけを取り出す（1 ページ 400KB 近くある）。
import type { RawEvent, ExtractContext } from "../types";
import { mapJsonLdEvent } from "./jsonld";

export interface SitemapEntry {
  loc: string;
  lastmod: string | null;
}

/** sitemap.xml（urlset）の loc と lastmod。include を含む URL だけを返す */
export function parseSitemap(xml: string, include?: string): SitemapEntry[] {
  const out: SitemapEntry[] = [];
  const seen = new Set<string>();
  for (const m of xml.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
    const loc = /<loc>\s*([^<\s]+)\s*<\/loc>/.exec(m[1])?.[1];
    if (!loc || seen.has(loc)) continue;
    if (include && !loc.includes(include)) continue;
    seen.add(loc);
    const lastmod = /<lastmod>\s*([^<\s]+)\s*<\/lastmod>/.exec(m[1])?.[1] ?? null;
    out.push({ loc: decodeXml(loc), lastmod });
  }
  return out;
}

function decodeXml(s: string): string {
  return s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'");
}

/** 表の「参照URL」の行のリンク（元の情報）。http(s) 以外は使わない */
export function referenceUrl(html: string): string | undefined {
  const m = /参照URL<\/td>\s*<td[^>]*>\s*<a[^>]*href="([^"]+)"/.exec(html);
  if (!m) return undefined;
  const u = decodeXml(m[1]);
  return /^https?:\/\//i.test(u) ? u : undefined;
}

/** 表の「参照サイト」の行（元の情報の名前。広報誌名や施設名） */
export function referenceSite(html: string): string | undefined {
  const m = /参照サイト<\/td>\s*<td[^>]*>([^<]{1,80})<\/td>/.exec(html);
  return m ? m[1].trim() || undefined : undefined;
}

/**
 * 集約サイトのイベントページ 1 件を読む。
 * url は元の情報（参照URL）にし、集約サイトのページは sourceUrl（出典）として残す。参照URL が無ければ集約サイトのページを url にする
 */
export function extractAggregatorEventPage(html: string, ctx: ExtractContext): RawEvent[] {
  const out: RawEvent[] = [];
  const ref = referenceUrl(html);
  const site = referenceSite(html);
  for (const m of html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)) {
    let data: any;
    try {
      data = JSON.parse(m[1]);
    } catch {
      continue;
    }
    for (const node of Array.isArray(data) ? data : [data]) {
      const t = node?.["@type"];
      if (!(t === "Event" || (Array.isArray(t) && t.includes("Event")))) continue;
      // JSON-LD の url は集約サイト自身を指すことがあるので、参照URL を優先する
      const ev = mapJsonLdEvent({ ...node, url: undefined }, ctx);
      if (!ev) continue;
      out.push({
        ...ev,
        url: ref ?? ctx.url,
        sourceUrl: ctx.url,
        hints: [...(ev.hints ?? []), ...(site ? [site] : [])],
        externalId: ctx.url,
        extractor: "aggregator:jsonld",
      });
    }
  }
  return out;
}
