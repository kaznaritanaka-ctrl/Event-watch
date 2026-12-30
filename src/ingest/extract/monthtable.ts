// 自治体のホームページ CMS に多い、月ごとの「イベントカレンダー」の一覧表（/event/calendar/list_calendar.html）を読む。松戸市など。
// 月は <p class="thismonth">2026年12月</p>、表の 1 行が 1 日で、日付の欄（td.date）には「1」としか無く、
// 催しの欄（td.einfo）に催しのページへのリンクが並ぶ。何日も続く催しは日ごとに出るので、続く日はあとでまとめる（mergeDailyRepeats）
import { parse, type HTMLElement } from "node-html-parser";
import type { RawEvent, ExtractContext } from "../types";
import { cleanText } from "../../lib/text";

const txt = (el: HTMLElement | null | undefined) => (el ? cleanText(el.text) : "");
const pad = (n: number) => String(n).padStart(2, "0");

export function extractMonthTable(html: string, ctx: ExtractContext): RawEvent[] {
  const root = parse(html, { blockTextElements: { script: false, style: false, noscript: false } });
  const ym = txt(root.querySelector(".thismonth")).normalize("NFKC").match(/((?:19|20)\d{2})年\s*(\d{1,2})月/);
  if (!ym) return [];
  const year = Number(ym[1]);
  const month = Number(ym[2]);
  if (month < 1 || month > 12) return [];
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const out: RawEvent[] = [];
  for (const row of root.querySelectorAll("tr")) {
    const day = Number(txt(row.querySelector("td.date")).normalize("NFKC").match(/^(\d{1,2})/)?.[1]);
    if (!(day >= 1 && day <= lastDay)) continue;
    const date = `${year}-${pad(month)}-${pad(day)}`;
    for (const a of row.querySelectorAll("td.einfo a")) {
      const name = txt(a);
      if (!name) continue;
      let url: string | undefined;
      try {
        const href = a.getAttribute("href");
        url = href && !/^(javascript:|#)/i.test(href) ? new URL(href, ctx.url).toString() : undefined;
      } catch {
        url = undefined;
      }
      out.push({ name, start: date, end: date, dateText: `${year}年${month}月${day}日`, url, extractor: "html:monthtable" });
    }
  }
  return out;
}
