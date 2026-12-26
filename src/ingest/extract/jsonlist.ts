// 一覧を JSON で配るサイト（画面は JavaScript で描く）を読む。項目の配列の場所と、題名・日付・会場などのキーを設定で指定する。
import type { RawEvent, ExtractContext } from "../types";
import { parseDateRange } from "../dates";
import { cleanText } from "../../lib/text";

export interface JsonListConfig {
  /** 項目の配列の場所（「data」「result.items」など。空なら最上位の配列） */
  itemsPath?: string;
  /**
   * 項目が日付ごとの配列に分かれている（{"2027-01-27":[…],"2027-01-28":[…]}）とき true。値の配列をつないで読む。
   * 複数日の催事は日ごとに同じ項目が出るので、id が同じものは 1 件にまとめる（WordPress の My Calendar の REST API など）
   */
  itemsByDate?: boolean;
  name: string;
  /** 開始・終了の日時（ISO 形式）のキー */
  start?: string;
  end?: string;
  /** 日付の文字列（「2027年01月13日(水)」など）のキー。start が無いときに使う */
  dateText?: string;
  /** 年・月・日が別々のキー（{"year":2026,"month":9,"day":5}）のとき、その 3 つのキー */
  startParts?: [string, string, string];
  endParts?: [string, string, string];
  url?: string;
  venue?: string;
  /** 会場の文字列からこの正規表現に合う部分（「〔アクセス〕https://…」など）を取り除く */
  venueStrip?: string;
  organizer?: string;
  id?: string;
}

function at(obj: unknown, path: string | undefined): unknown {
  if (!path) return obj;
  let cur: any = obj;
  for (const k of path.split(".")) cur = cur?.[k];
  return cur;
}

const str = (v: unknown) => (typeof v === "string" || typeof v === "number" ? cleanText(String(v)) : "");
const pad = (n: number) => String(n).padStart(2, "0");
/** 年・月・日のキーから YYYY-MM-DD を作る。どれかが数でなければ undefined */
function fromParts(it: unknown, keys: [string, string, string] | undefined): string | undefined {
  if (!keys) return undefined;
  const [y, m, d] = keys.map((k) => Number(str(at(it, k))));
  if (!(y >= 1900 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return undefined;
  return `${y}-${pad(m)}-${pad(d)}`;
}
const ymd = (v: string) => (/^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : undefined);

export function extractJsonList(body: string, cfg: JsonListConfig, ctx: ExtractContext): RawEvent[] {
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    return [];
  }
  let items = at(data, cfg.itemsPath);
  if (cfg.itemsByDate && items && typeof items === "object" && !Array.isArray(items)) {
    items = Object.values(items as Record<string, unknown>).flatMap((v) => (Array.isArray(v) ? v : []));
  }
  if (!Array.isArray(items)) return [];
  const out: RawEvent[] = [];
  const seenIds = new Set<string>();
  for (const it of items) {
    const name = str(at(it, cfg.name));
    if (!name) continue;
    let start = cfg.start ? ymd(str(at(it, cfg.start))) : undefined;
    let end = cfg.end ? ymd(str(at(it, cfg.end))) : undefined;
    start ??= fromParts(it, cfg.startParts);
    end ??= fromParts(it, cfg.endParts);
    const dateText = cfg.dateText ? str(at(it, cfg.dateText)) : "";
    if (!start && dateText) {
      const r = parseDateRange(dateText, { refDate: ctx.refDate });
      if (r) ({ start, end } = r);
    }
    if (!start) continue;
    let venue = cfg.venue ? str(at(it, cfg.venue)) : "";
    if (venue && cfg.venueStrip) venue = cleanText(venue.replace(new RegExp(cfg.venueStrip), ""));
    const href = cfg.url ? str(at(it, cfg.url)) : "";
    let url: string | undefined;
    try {
      url = href ? new URL(href, ctx.url).toString() : undefined;
    } catch {
      url = undefined;
    }
    const ev: RawEvent = { name, start, end: end && end >= start ? end : start, dateText: dateText || undefined, url, extractor: "json:list" };
    if (venue) {
      if (/^(オンライン|online|web開催|ウェブ開催|zoom)/i.test(venue)) ev.attendanceMode = "online";
      else ev.venueName = venue.slice(0, 100);
    }
    const org = cfg.organizer ? str(at(it, cfg.organizer)) : "";
    if (org) ev.organizerName = org;
    const id = cfg.id ? str(at(it, cfg.id)) : "";
    if (id) {
      if (cfg.itemsByDate && seenIds.has(id)) continue;
      seenIds.add(id);
      ev.externalId = id;
    }
    out.push(ev);
  }
  return out;
}
