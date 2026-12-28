// ルールベースの日付解析。
// 「2027年1月15日(金)〜17日(日)」「1/15〜17」「令和9年1月15日」「2027.1.15 - 1.17」などを読む。
import { isValidDate, ymd, addDays } from "../lib/time";

export interface ParsedDateRange {
  start: string; // YYYY-MM-DD
  end: string;
  startTime: string | null; // HH:MM
  endTime: string | null;
  /** 年を文脈から補ったか */
  yearInferred: boolean;
}

export interface DateContext {
  /** 年を補うときの基準日（通常は取得日）YYYY-MM-DD */
  refDate: string;
  /** ページの文脈から分かる年（月別カレンダーのページなど）。基準日より優先する */
  defaultYear?: number;
  /** ページの文脈から分かる月（日だけ書かれている場合に使う） */
  defaultMonth?: number;
}

const MONTHS_EN: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

interface Point {
  y?: number;
  m?: number;
  d: number;
  index: number;
  length: number;
}

export function normalizeDateText(input: string): string {
  let s = input.normalize("NFKC");
  // 和暦
  s = s.replace(/令和\s*(元|\d{1,2})\s*年/g, (_, n) => `${2018 + (n === "元" ? 1 : Number(n))}年`);
  s = s.replace(/平成\s*(元|\d{1,2})\s*年/g, (_, n) => `${1988 + (n === "元" ? 1 : Number(n))}年`);
  // 曜日の括弧書き（(金)（木・祝）(Fri.) など。角括弧の [土]［木・祝］も）
  s = s.replace(/[(（\[]\s*(?:[月火水木金土日祝休](?:曜日?)?(?:\s*[・･/]\s*[月火水木金土日祝休](?:曜日?)?)*|(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?(?:\s*,\s*(?:national\s+)?holiday)?)\s*[)）\]]/gi, " ");
  // 括弧なしの和文曜日（「12/08 火」「1月15日 金曜日」）。直前が空白のものだけを消す（「15日」の「日」は残す）
  s = s.replace(/(\s)[月火水木金土日祝](?:曜日?)?(?=\s|$|[~〜～,、・])/g, "$1");
  s = s.replace(/(\d{1,2}[/.]\d{1,2})[月火水木金土日祝](?:曜日?)?(?=\s|$|[~〜～,、・])/g, "$1 ");
  // 曜日を数字 1 桁で後ろに付ける書き方（神戸国際展示場の「2026.12.034」= 12月3日・木曜）
  s = s.replace(/(\d{4})\.(\d{1,2})\.(\d{2})[0-6](?!\d)/g, "$1.$2.$3");
  // 括弧なしの英語曜日（12/01 TUE）
  s = s.replace(/\b(?:MON|TUE|WED|THU|FRI|SAT|SUN)(?:DAY)?\b\.?/gi, " ");
  // 数字に続けて書いた英語曜日（インテックス大阪の「12/16WED.」）
  s = s.replace(/(\d)(?:MON|TUE|WED|THU|FRI|SAT|SUN)(?:DAY)?\b\.?/gi, "$1 ");
  // 年と月日を空白で分けた書き方（インテックス大阪の「2026 12/16」）→ 2026/12/16
  s = s.replace(/(?<!\d)(\d{4})\s+(\d{1,2})\/(\d{1,2})(?![\d/])/g, "$1/$2/$3");
  // ISO 形式の日付 2027-01-15 → 2027/01/15（範囲のハイフンと区別するため）
  s = s.replace(/(\d{4})-(\d{1,2})-(\d{1,2})/g, "$1/$2/$3");
  // 範囲の記号をそろえる
  // 「1/2 (土曜) ▶ 1/11 (月曜)」（アイテムえひめ）の三角も範囲とみなす
  s = s.replace(/[〜～~∼‐‑–—―−▶►]|から/g, "~");
  // 英語の「December 26, 2026 to March 7, 2027」（あべのハルカス美術館）の to も範囲とみなす
  s = s.replace(/(\d)\s+to\s+(?=[a-z\d])/gi, "$1~");
  s = s.replace(/(\d|日|\s)-(\s|\d)/g, "$1~$2");
  return s;
}

/** 時刻の範囲を取り出し、日付解析の邪魔にならないよう文字列から消す */
function extractTimes(s: string): { rest: string; startTime: string | null; endTime: string | null } {
  const hm = String.raw`(\d{1,2})\s*(?::|時)\s*(\d{2})?\s*分?`;
  const range = new RegExp(`${hm}\\s*~\\s*${hm}`);
  const r = s.match(range);
  if (r && r.index !== undefined) {
    const st = toTime(r[1], r[2]);
    const et = toTime(r[3], r[4]);
    if (st && et) {
      return { rest: s.slice(0, r.index) + " ".repeat(r[0].length) + s.slice(r.index + r[0].length), startTime: st, endTime: et };
    }
  }
  const single = /(\d{1,2}):(\d{2})/;
  const m = s.match(single);
  if (m && m.index !== undefined) {
    const st = toTime(m[1], m[2]);
    if (st) return { rest: s.slice(0, m.index) + " ".repeat(m[0].length) + s.slice(m.index + m[0].length), startTime: st, endTime: null };
  }
  return { rest: s, startTime: null, endTime: null };
}

function toTime(h: string, m: string | undefined): string | null {
  const hh = Number(h);
  const mm = m ? Number(m) : 0;
  if (hh > 29 || mm > 59) return null;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

const RE_YMD = /(\d{4})\s*[年/.]\s*(\d{1,2})\s*[月/.]\s*(\d{1,2})\s*日?/y;
const RE_MD = /(\d{1,2})\s*[月/.]\s*(\d{1,2})\s*日?/y;
const RE_D = /(\d{1,2})\s*日/y;
const RE_D_BARE = /(\d{1,2})(?![\d:./月年])/y;
const RE_EN = /(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?(?![a-z])\s*(\d{1,2})(?!\d)(?:st|nd|rd|th)?(?:\s*,?\s*(\d{4}))?/iy;
const RE_EN_DAY_FIRST = /(\d{1,2})(?:st|nd|rd|th)?\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?(?![a-z])(?:\s*,?\s*(\d{4}))?/iy;

function matchAt(re: RegExp, s: string, i: number): RegExpExecArray | null {
  re.lastIndex = i;
  return re.exec(s);
}

/** 位置 i から始まる日付を読む。allowDayOnly は範囲の後半でだけ真にする */
function readPoint(s: string, i: number, allowDayOnly: boolean): Point | null {
  let m = matchAt(RE_YMD, s, i);
  if (m) return { y: +m[1], m: +m[2], d: +m[3], index: i, length: m[0].length };
  m = matchAt(RE_EN, s, i);
  if (m) return { y: m[3] ? +m[3] : undefined, m: MONTHS_EN[m[1].toLowerCase().slice(0, 3)], d: +m[2], index: i, length: m[0].length };
  m = matchAt(RE_EN_DAY_FIRST, s, i);
  if (m) return { y: m[3] ? +m[3] : undefined, m: MONTHS_EN[m[2].toLowerCase().slice(0, 3)], d: +m[1], index: i, length: m[0].length };
  m = matchAt(RE_MD, s, i);
  if (m) {
    // 「2027.1」のような年.月だけの並びを月日と誤読しない
    if (!(i > 0 && /\d/.test(s[i - 1]))) return { m: +m[1], d: +m[2], index: i, length: m[0].length };
  }
  if (allowDayOnly) {
    m = matchAt(RE_D, s, i);
    if (m) return { d: +m[1], index: i, length: m[0].length };
    m = matchAt(RE_D_BARE, s, i);
    if (m) return { d: +m[1], index: i, length: m[0].length };
  }
  return null;
}

function findFirstPoint(s: string): Point | null {
  for (let i = 0; i < s.length; i++) {
    // 数字か英字の月名の先頭でだけ試す
    const c = s[i];
    if (!/[0-9a-zA-Z]/.test(c)) continue;
    if (i > 0 && /[0-9a-zA-Z]/.test(s[i - 1])) continue;
    const p = readPoint(s, i, false);
    if (p) return p;
  }
  return null;
}

/** 月別表の日付欄に限定。期間の長さやカウントダウンは日付にしない。 */
function findFirstDayOnly(s: string): Point | null {
  const m = /^\s*(\d{1,2})\s*日(?=\s*(?:$|~\s*\d))/.exec(s);
  return m ? { d: +m[1], index: 0, length: m[0].length } : null;
}

function inferYear(m: number, d: number, ctx: DateContext): { y: number; inferred: boolean } {
  if (ctx.defaultYear) {
    // 月別ページの年。ただし 1 月のページに 12 月の日付が出るような境目は考慮しない（会期の後半は下で処理）
    return { y: ctx.defaultYear, inferred: true };
  }
  const refY = Number(ctx.refDate.slice(0, 4));
  // 基準日から 120 日以上前になる日付は翌年とみなす（カレンダーは今後の予定を載せるため）
  const cand = ymd(refY, m, d);
  if (cand < addDays(ctx.refDate, -120)) return { y: refY + 1, inferred: true };
  return { y: refY, inferred: true };
}

export function parseDateRange(text: string, ctx: DateContext): ParsedDateRange | null {
  if (!text) return null;
  const norm = normalizeDateText(text);
  const { rest, startTime, endTime } = extractTimes(norm);
  // 月別のページ（URL や見出しで月が分かる）では「9日(土)」のように日だけの書き方も読む
  const first = (ctx.defaultMonth ? findFirstDayOnly(rest) : null) ?? findFirstPoint(rest);
  if (!first) return null;

  let yearInferred = false;
  let sm = first.m ?? ctx.defaultMonth;
  if (!sm) return null;
  let sy = first.y;
  if (!sy) {
    const r = inferYear(sm, first.d, ctx);
    sy = r.y;
    yearInferred = r.inferred;
  }
  if (!isValidDate(sy, sm, first.d)) return null;
  const start = ymd(sy, sm, first.d);

  // 範囲の後半（「~」の後、または「・」「,」で続く日付の最後）
  let end = start;
  let pos = first.index + first.length;
  for (let guard = 0; guard < 10; guard++) {
    const sep = /\s*(~|・|,|、|&|and)\s*/y;
    sep.lastIndex = pos;
    const sm2 = sep.exec(rest);
    if (!sm2) break;
    const isRange = sm2[1] === "~";
    const p = readPoint(rest, sep.lastIndex, true);
    if (!p) break;
    let ey = p.y;
    let em = p.m ?? sm;
    const ed = p.d;
    if (!ey) {
      ey = sy;
      // 12/28~1/5 のように年をまたぐ場合
      if (ymd(ey, em, ed) < start) ey = sy + 1;
    }
    if (!isValidDate(ey, em, ed)) break;
    const cand = ymd(ey, em, ed);
    if (cand < start) break;
    end = cand;
    pos = p.index + p.length;
    if (isRange) break;
  }

  // 会期が 400 日を超えるのは読み違いとみなす
  if (end > addDays(start, 400)) end = start;
  return { start, end, startTime, endTime, yearInferred };
}

/** URL のクエリなどから年・月の文脈を読む（例: ?date=202701、?ey=2027&em=01） */
export function contextFromUrl(url: string): { year?: number; month?: number } {
  try {
    const u = new URL(url);
    for (const [, v] of u.searchParams) {
      const m = v.match(/^(20\d{2})[-/]?(\d{2})$/);
      if (m) return { year: +m[1], month: +m[2] };
    }
    const y = u.searchParams.get("ey") ?? u.searchParams.get("yearId") ?? u.searchParams.get("year") ?? u.searchParams.get("eventYear") ?? u.searchParams.get("y");
    const mo = u.searchParams.get("em") ?? u.searchParams.get("monthId") ?? u.searchParams.get("month") ?? u.searchParams.get("eventMonth") ?? u.searchParams.get("m");
    if (y && /^20\d{2}$/.test(y)) return { year: +y, month: mo && /^\d{1,2}$/.test(mo) ? +mo : undefined };
  } catch {
    /* 無視 */
  }
  return {};
}
