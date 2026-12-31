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
  /**
   * 催しの URL の作り方（「/event/{id}」など）。{キー} を項目の値で置き換え、一覧のページからの相対で解決する。
   * url キーが無い（項目に ID しかない）サイトで使う
   */
  urlTemplate?: string;
  /** 題名がこの正規表現に合う項目は催しではないとして除く（営業時間・駐車場・クーポンのお知らせなど） */
  excludePattern?: string;
  /**
   * 一覧が JSON ではなく、HTML に埋め込まれたデータにあるとき。"nuxt": Nuxt の <script id="__NUXT_DATA__">（devalue 形式）を
   * 元のオブジェクトに戻してから itemsPath で項目を探す（イオンモールの各店のイベント一覧など）
   */
  embedded?: "nuxt";
}

const NUXT_WRAPPERS = new Set(["Reactive", "ShallowReactive", "Ref", "ShallowRef"]);

/** Nuxt の __NUXT_DATA__（devalue 形式の平らな配列）を元のオブジェクトに戻す。読めなければ undefined */
export function decodeNuxtData(html: string): unknown {
  const m = html.match(/<script[^>]*id=["']__NUXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i);
  if (!m) return undefined;
  let arr: unknown[];
  try {
    arr = JSON.parse(m[1]);
  } catch {
    return undefined;
  }
  if (!Array.isArray(arr) || !arr.length) return undefined;
  const memo = new Map<number, unknown>();
  const hydrate = (i: unknown, depth: number): unknown => {
    if (typeof i !== "number" || i < 0 || i >= arr.length || depth > 60) return undefined; // 負の数は undefined などの特別な値
    if (memo.has(i)) return memo.get(i);
    const v = arr[i];
    let out: unknown = v;
    if (Array.isArray(v)) {
      if (typeof v[0] === "string" && NUXT_WRAPPERS.has(v[0])) out = hydrate(v[1], depth + 1);
      else if (v[0] === "Date") out = v[1];
      else if (v[0] === "Set") out = v.slice(1).map((x) => hydrate(x, depth + 1));
      else if (typeof v[0] === "string" && v.length === 2 && /^(EmptyRef|EmptyShallowRef|NuxtError|Island)$/.test(v[0])) out = undefined;
      else {
        const list: unknown[] = [];
        memo.set(i, list);
        for (const x of v) list.push(hydrate(x, depth + 1));
        return list;
      }
    } else if (v && typeof v === "object") {
      const obj: Record<string, unknown> = {};
      memo.set(i, obj);
      for (const [k, x] of Object.entries(v)) obj[k] = hydrate(x, depth + 1);
      return obj;
    }
    memo.set(i, out);
    return out;
  };
  return hydrate(0, 0);
}

function at(obj: unknown, path: string | undefined): unknown {
  if (!path) return obj;
  let cur: any = obj;
  for (const k of path.split(".")) cur = cur?.[k];
  return cur;
}

/** itemsPath の項目を集める。「,」で区切ると複数の場所をつなぐ。「*」はその階層のどのキーでもよい（キーにページの ID が入るときなど） */
function collect(obj: unknown, path: string | undefined, checkTotals = false): unknown {
  if (!path || (!path.includes(",") && !path.includes("*"))) return at(obj, path);
  const out: unknown[] = [];
  for (const one of path.split(",").map((p) => p.trim()).filter(Boolean)) {
    let curs: unknown[] = [obj];
    const keys = one.split(".");
    if (checkTotals && keys.pop() !== "items") throw new Error("Invalid Nuxt items path");
    for (const k of keys) {
      curs = curs.flatMap((c: any) => (c && typeof c === "object" ? (k === "*" ? Object.values(c) : [c[k]]) : []));
    }
    if (checkTotals) {
      const groups = curs.filter(c => c !== undefined);
      if (!groups.length) throw new Error("Missing Nuxt group: " + one);
      for (const group of groups) {
        const items = at(group, "items");
        if (!Array.isArray(items) || at(group, "total") !== items.length)
          throw new Error("Incomplete Nuxt group: " + one);
        out.push(...items);
      }
      continue;
    }
    for (const c of curs) if (Array.isArray(c)) out.push(...c);
  }
  return out;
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
  if (cfg.embedded === "nuxt") {
    data = decodeNuxtData(body);
    if (data === undefined) throw new Error("Missing Nuxt data");
  } else {
    try {
      data = JSON.parse(body);
    } catch {
      return [];
    }
  }
  let items = collect(data, cfg.itemsPath, cfg.embedded === "nuxt");
  if (cfg.itemsByDate && items && typeof items === "object" && !Array.isArray(items)) {
    items = Object.values(items as Record<string, unknown>).flatMap((v) => (Array.isArray(v) ? v : []));
  }
  if (!Array.isArray(items)) return [];
  const out: RawEvent[] = [];
  const seenIds = new Set<string>();
  const exclude = cfg.excludePattern ? new RegExp(cfg.excludePattern, "i") : undefined;
  for (const it of items) {
    if (cfg.embedded === "nuxt") {
      if (cfg.id && !str(at(it, cfg.id))) throw new Error("Missing Nuxt event ID");
      if (at(it, "isRepeat") === true || at(it, "isEventDate") === false || at(it, "repeatFrequency")) continue;
    }
    const name = str(at(it, cfg.name));
    if (!name || exclude?.test(name)) continue;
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
    const href = cfg.url
      ? str(at(it, cfg.url))
      : cfg.urlTemplate
        ? cfg.urlTemplate.replace(/\{([^}]+)\}/g, (_, k: string) => encodeURIComponent(str(at(it, k))))
        : "";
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
      if ((cfg.itemsByDate || cfg.embedded === "nuxt") && seenIds.has(id)) continue;
      seenIds.add(id);
      ev.externalId = id;
    }
    out.push(ev);
  }
  return out;
}
