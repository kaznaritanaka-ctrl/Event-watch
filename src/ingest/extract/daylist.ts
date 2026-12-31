// 自治体のホームページ CMS に多い「イベントカレンダー」（/calendar/index.php）を読む。高崎市・太田市など。
// 月の見出し（<h2>2026年12月</h2>）の下に、1 日分ずつ dl.calendar_day が並ぶ。
// 日付の欄（dt）には「20日」としか無く、催しの欄（.cal_event_box）には題名・開催期間・開催時間・開催場所がある。
// 項目名は文字ではなく画像（<img alt="開催期間">）で書かれている。
import { scheduleProblem } from "../schedule";
import { parse, type HTMLElement } from "node-html-parser";
import type { RawEvent, ExtractContext } from "../types";
import { parseDateRange, type DateContext } from "../dates";
import { cleanText } from "../../lib/text";

function txt(el: HTMLElement | null | undefined): string {
  return el ? cleanText(el.text) : "";
}

/** 項目名（img の alt か文字）と値の組 */
function fieldsOf(box: HTMLElement): Map<string, HTMLElement> {
  const out = new Map<string, HTMLElement>();
  for (const dl of box.querySelectorAll("dl")) {
    const dt = dl.querySelector("dt");
    const dd = dl.querySelector("dd");
    if (!dt || !dd) continue;
    const label = txt(dt) || cleanText(dt.querySelector("img")?.getAttribute("alt") ?? "");
    if (label) out.set(label, dd);
  }
  return out;
}

function absUrl(href: string | undefined, base: string): string | undefined {
  if (!href || /^(javascript:|#)/i.test(href)) return undefined;
  try {
    return new URL(href, base).toString();
  } catch {
    return undefined;
  }
}

/** 「午後2時30分～午後5時」を「14:30～17:00」にする（時刻の読み取りは 24 時間表記を前提にしている） */
export function jpTime(t: string): string {
  return t
    .normalize("NFKC")
    .replace(/(午前|午後)\s*(\d{1,2})\s*時\s*(?:(\d{1,2})\s*分|半)?/g, (all, ap: string, h: string, m: string | undefined) => {
      let hh = Number(h);
      if (ap === "午後" && hh < 12) hh += 12;
      if (ap === "午前" && hh === 12) hh = 0;
      const mm = all.endsWith("半") ? 30 : Number(m ?? 0);
      return `${hh}:${String(mm).padStart(2, "0")}`;
    });
}

export function extractDayList(html: string, ctx: ExtractContext): RawEvent[] {
  const root = parse(html, { blockTextElements: { script: false, style: false, noscript: false } });
  // 「イベント検索」などの見出しもあるので、年月の形のものを探す
  const ym = root
    .querySelectorAll("h2")
    .map((h) => txt(h).match(/^((?:19|20)\d{2})年\s*(\d{1,2})月$/))
    .find((m) => m);
  if (!ym) return [];
  const year = Number(ym[1]);
  const month = Number(ym[2]);
  const dctx: DateContext = { refDate: ctx.refDate, defaultYear: year, defaultMonth: month };
  const out: RawEvent[] = [];
  // 1 日分の dl の中に催しごとの dl が入れ子になっていて、解析器によっては入れ子が崩れるので、
  // 日付（.t_day）と催し（.cal_event_box）を文書の順に読み、直前の日付をその催しの日にする。
  // 日付の無い欄（「まもなく終了するイベント」など）の催しは「開催期間」から読む。同じ催しが何度も出るので最後にまとめる
  const scope = root;
  const seen = new Set<string>();
  let dayText: string | null = null;
  for (const el of scope.querySelectorAll(".t_day, .cal_event_box")) {
    if (el.classList.contains("t_day")) {
      const d = txt(el).match(/(\d{1,2})/)?.[1];
      dayText = d ? `${year}年${month}月${d}日` : null;
      continue;
    }
    const box = el;
    {
      const a = box.querySelector(".article_title a") ?? box.querySelector("a");
      const name = txt(box.querySelector(".article_title a") ?? box.querySelector(".article_title"));
      if (!name) continue;
      const f = fieldsOf(box);
      const period = txt(f.get("開催期間"));
      const scheduleNote = txt(f.get("開催時間"));
      const time = jpTime(scheduleNote);
      // 期間が書かれていればそれを、無ければその日を会期にする。時刻は「午後2時～午後5時」の形なら読む
      const base = parseDateRange(period, dctx) ?? (dayText ? parseDateRange(dayText, dctx) : null);
      if (!base || scheduleProblem({ name, dateText: period, scheduleNote }, base.start, base.end)) continue;
      const withTime = time ? parseDateRange(`${dayText ?? `${base.start.slice(0, 4)}年${Number(base.start.slice(5, 7))}月${Number(base.start.slice(8, 10))}日`} ${time}`, dctx) : null;
      const place = txt(f.get("開催場所"));
      const url = absUrl(a?.getAttribute("href"), ctx.url);
      const key = JSON.stringify([name, base.start, base.end, url, place]);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        name,
        dateText: period || dayText || undefined,
        start: base.start,
        end: base.end,
        startTime: withTime?.startTime ?? null,
        endTime: withTime?.endTime ?? null,
        url,
        venueName: place ? place.slice(0, 100) : undefined,
        hints: box.querySelectorAll(".cal_event_icon span").map((s) => txt(s)).filter(Boolean),
        extractor: "html:daylist",
      });
    }
  }
  return out;
}
