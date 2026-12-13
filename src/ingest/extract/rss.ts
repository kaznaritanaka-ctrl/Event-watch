// RSS 2.0 / Atom のフィードを読む。告知記事の題名と本文から日付を探し、日付が読めた項目だけを返す。
import { parse } from "node-html-parser";
import type { RawEvent, ExtractContext } from "../types";
import { parseDateRange } from "../dates";
import { cleanText } from "../../lib/text";
import { jstDate } from "../../lib/time";

function stripTags(s: string): string {
  return parse(s).text;
}

export function extractRss(xml: string, ctx: ExtractContext): RawEvent[] {
  const root = parse(xml, { blockTextElements: {} });
  const items = [...root.querySelectorAll("item"), ...root.querySelectorAll("entry")];
  const out: RawEvent[] = [];
  for (const it of items) {
    const title = cleanText(stripTags(it.querySelector("title")?.text ?? ""));
    if (!title) continue;
    // HTML パーサーは <link> を空要素として扱うので、RSS の <link>URL</link> は元の文字列から読む
    const rawItem = it.toString();
    const link = rawItem.match(/<link[^>]*href=["']([^"']+)["']/i)?.[1] ?? rawItem.match(/<link>\s*([^<\s]+)/i)?.[1];
    const body = stripTags(it.querySelector("description")?.text ?? it.querySelector("summary")?.text ?? it.querySelector("content")?.text ?? "");
    const pub = it.querySelector("pubDate")?.text ?? it.querySelector("published")?.text ?? it.querySelector("updated")?.text;
    let refDate = ctx.refDate;
    if (pub) {
      const t = Date.parse(pub);
      if (!Number.isNaN(t)) refDate = jstDate(new Date(t));
    }
    // 題名の日付を優先し、なければ本文の先頭 400 文字から探す
    const range = parseDateRange(title, { refDate }) ?? parseDateRange(body.slice(0, 400), { refDate });
    if (!range) continue;
    out.push({
      name: title,
      start: range.start,
      end: range.end,
      startTime: range.startTime,
      endTime: range.endTime,
      url: link ? new URL(link, ctx.url).toString() : undefined,
      externalId: it.querySelector("guid")?.text ?? it.querySelector("id")?.text,
      extractor: "rss",
    });
  }
  return out;
}
