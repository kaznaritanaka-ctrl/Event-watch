// 飛び飛びの会期（土日のみ・毎週・日付の列挙・休館日あり）を読み、開催日の一覧に展開する（docs/irregular-schedule-design-2026-12-28.md）。
// 読めないものは unparsed を返し、呼び出し側は保留にする。確かに読めたものだけを返すことを優先する。
import { hasHolidayTable, isHoliday } from "../lib/holidays";

export type ScheduleKind = "weekly" | "listed" | "with_closures";
export type ScheduleRule =
  | { kind: ScheduleKind; dates: string[]; note: string; start: string; end: string }
  | { unparsed: string };

const WD = "日月火水木金土";
const wdIndex = (c: string) => WD.indexOf(c);

function pad(n: number) {
  return String(n).padStart(2, "0");
}
function ymd(y: number, m: number, d: number): string | null {
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}
function addDays(date: string, n: number): string {
  const t = new Date(date + "T00:00:00Z");
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}
function weekday(date: string): number {
  return new Date(date + "T00:00:00Z").getUTCDay();
}
function eachDay(start: string, end: string): string[] {
  const out: string[] = [];
  for (let d = start; d <= end && out.length < 800; d = addDays(d, 1)) out.push(d);
  return out;
}

/** 括弧の中の曜日だけの注記（「(土)」「(月・祝)」「(日曜日)」）を消す。規則の語を含む括弧は残す */
function stripWeekdayParens(s: string): string {
  // 曜日だけの括弧は消す。規則の語（期間中の土日・限定・毎週）を含まない括弧（「(1日1回、約15分間)」など）も消す
  return s.replace(/\(([^()]*)\)/g, (all, inner: string) => (/^[月火水木金土日祝・休振替曜日\s]*$/.test(inner) || !/期間中|限定|毎週|土日|日祝|曜/.test(inner) ? " " : all));
}

function norm(s: string | undefined): string {
  return stripWeekdayParens((s ?? "").normalize("NFKC").replace(/[〜～]/g, "~").replace(/[‐－−–—]/g, "-").replace(/\s+/g, " ").trim())
    .replace(/\d{1,2}:\d{2}(?:~\d{1,2}:\d{2})?/g, " ");
}

interface Tok {
  y?: number;
  m?: number;
  d: number;
  at: number;
  len: number;
}
// 年月日・年/月/日・月日・月/日・日だけ、と、列挙の中の裸の数字
const TOKEN_RE = /(\d{4})年(\d{1,2})月(\d{1,2})日|(\d{4})\/(\d{1,2})\/(\d{1,2})|(\d{1,2})月(\d{1,2})日|(\d{1,2})\/(\d{1,2})|(\d{1,2})日|(\d{1,2})(?=\s*[,、・\-~]|\s*$)/g;

function tokens(s: string): Tok[] {
  const out: Tok[] = [];
  for (const m of s.matchAll(TOKEN_RE)) {
    const at = m.index ?? 0;
    const g = m.slice(1).map((x) => (x === undefined ? undefined : Number(x)));
    let t: Tok | null = null;
    if (g[0] !== undefined) t = { y: g[0], m: g[1], d: g[2]!, at, len: m[0].length };
    else if (g[3] !== undefined) t = { y: g[3], m: g[4], d: g[5]!, at, len: m[0].length };
    else if (g[6] !== undefined) t = { m: g[6], d: g[7]!, at, len: m[0].length };
    else if (g[8] !== undefined) t = { m: g[8], d: g[9]!, at, len: m[0].length };
    else if (g[10] !== undefined) t = { d: g[10]!, at, len: m[0].length };
    else if (g[11] !== undefined) {
      // 裸の数字は、直前が日付で区切り記号だけを挟むときだけ日として読む
      const prev = out[out.length - 1];
      if (!prev || !/^\s*[,、・\-~]\s*$/.test(s.slice(prev.at + prev.len, at))) continue;
      t = { d: g[11]!, at, len: m[0].length };
    }
    if (t) out.push(t);
  }
  return out;
}

interface Group {
  dates: string[]; // 列挙・期間を展開した日
  ranges: number; // 期間（~）の数
  items: number; // 期間の端も含めた日付の数
  from: number;
  to: number;
}

/**
 * 日付の並びを、区切り記号（、・,）と期間（~ -）でつながる塊に分ける。年・月は前の日付から引き継ぎ、月が戻れば年を繰り上げる。
 * 塊のあいだに語が挟まれば別の塊にする。
 */
function groupsOf(s: string, baseYear: number, baseMonth = 0): { groups: Group[]; gaps: string[] } | null {
  const toks = tokens(s);
  const groups: Group[] = [];
  const gaps: string[] = [];
  let y = baseYear;
  let m = baseMonth;
  let prevDate: string | null = null;
  let cur: Group | null = null;
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    const gap = i === 0 ? s.slice(0, t.at) : s.slice(toks[i - 1].at + toks[i - 1].len, t.at);
    if (t.y) y = t.y;
    const mm = t.m ?? m;
    if (!mm) return null;
    if (!t.y && t.m && m && t.m < m) y++;
    m = mm;
    const date = ymd(y, m, t.d);
    if (!date) return null;
    const sep = /^\s*([,、・]|と|及び)?\s*$/.test(gap);
    const range = /^\s*(-|~|から)\s*$/.test(gap);
    if (i === 0 || (!sep && !range)) {
      if (cur) groups.push(cur);
      if (i > 0) gaps.push(gap);
      cur = { dates: [date], ranges: 0, items: 1, from: t.at, to: t.at + t.len };
    } else if (range && prevDate) {
      if (date < prevDate) return null;
      cur!.dates.push(...eachDay(addDays(prevDate, 1), date));
      cur!.ranges++;
      cur!.items++;
      cur!.to = t.at + t.len;
    } else {
      if (prevDate && date <= prevDate) return null;
      cur!.dates.push(date);
      cur!.items++;
      cur!.to = t.at + t.len;
    }
    prevDate = date;
  }
  if (cur) groups.push(cur);
  return { groups, gaps };
}

interface WeekRule {
  days: Set<number>;
  holidays: boolean;
  nth?: number[];
  text: string;
}

/** 曜日の規則（土日祝・金~日曜・毎週土曜・第2土曜など）。見つからなければ null */
function weekRule(s: string): WeekRule | null {
  let m: RegExpMatchArray | null;
  if ((m = s.match(/(?:毎月)?第([1-5](?:・[1-5])*)([月火水木金土日])曜/))) {
    return { days: new Set([wdIndex(m[2])]), holidays: false, nth: m[1].split("・").map(Number), text: m[0] };
  }
  if ((m = s.match(/([月火水木金土日])[~・]([月火水木金土日])曜/)) && /[~]/.test(m[0])) {
    const a = wdIndex(m[1]);
    const b = wdIndex(m[2]);
    const days = new Set<number>();
    for (let i = a; ; i = (i + 1) % 7) {
      days.add(i);
      if (i === b) break;
    }
    return { days, holidays: /祝/.test(s.slice(m.index! + m[0].length, m.index! + m[0].length + 4)), text: m[0] };
  }
  if ((m = s.match(/(土曜日?・日曜日?|土・日|土日)(?:曜日?)?(?:・|及び|と)?(祝日?|祝)?/))) {
    return { days: new Set([6, 0]), holidays: !!m[2], text: m[0] };
  }
  if ((m = s.match(/日祝/))) return { days: new Set([0]), holidays: true, text: m[0] };
  if ((m = s.match(/(?:毎週|期間中の|【毎週)([月火水木金土日])曜/)) || (m = s.match(/([月火水木金土日])曜日?(?:のみ|限定)/))) {
    return { days: new Set([wdIndex(m[1])]), holidays: false, text: m[0] };
  }
  return null;
}

function matchesWeek(date: string, r: WeekRule): boolean {
  const wd = weekday(date);
  if (r.holidays && isHoliday(date)) return true;
  if (!r.days.has(wd)) return false;
  if (r.nth) return r.nth.includes(Math.floor((Number(date.slice(8)) - 1) / 7) + 1);
  return true;
}

const CLOSURE = /休館|休園|休み|を除く|除く|休業|閉館|運休|お休み/;
const NEGATIVE = /ありません|ない|なし/;
// 読めない書き方。保留にする
const VAGUE = /特定日|公式サイト|ホームページ|カレンダーにて|カレンダーで|休業日有|休館日有|不定期|詳細は|通年|随時|要問合|要確認/;

/** 休みの文から除く日と除く曜日を読む */
function closures(sentences: string[], baseYear: number, base: string[]): { dates: Set<string>; weekdays: Set<number>; nth: { wd: number; n: number }[]; substitute: boolean; unread: string | null } {
  const dates = new Set<string>();
  const weekdays = new Set<number>();
  const nth: { wd: number; n: number }[] = [];
  let substitute = false;
  for (const s of sentences) {
    if (!CLOSURE.test(s)) continue;
    let found = false;
    // 月の無い「12日は休館」は、会期が 1 か月の中に収まるときだけその月で読む
    const oneMonth = base[0].slice(0, 7) === base[base.length - 1].slice(0, 7) ? Number(base[0].slice(5, 7)) : 0;
    const g = groupsOf(s, baseYear, oneMonth);
    if (g)
      for (const gr of g.groups) {
        // 会期そのもの（「期日 12月4日~1月17日(月曜休館。」）は休みの日ではない
        if (gr.ranges && gr.dates.length >= base.length - 1) continue;
        for (const d of gr.dates) (dates.add(d), (found = true));
      }
    for (const m of s.matchAll(/第([1-5])([月火水木金土日])曜日?は?(?:お休み|休)/g)) (nth.push({ wd: wdIndex(m[2]), n: Number(m[1]) }), (found = true));
    for (const m of s.matchAll(/([月火水木金土日])曜日?(?:は)?(?:休館|休園|定休|休み)/g)) {
      if (s.slice(Math.max(0, m.index! - 2), m.index!).match(/第\d/)) continue;
      weekdays.add(wdIndex(m[1]));
      found = true;
    }
    if (/(?:祝日|休日)の場合は?(?:開館し、?|開園し、?)?翌/.test(s)) (substitute = true), (found = true);
    if (!found) return { dates, weekdays, nth, substitute, unread: `休みの日が読めない: ${s.slice(0, 40)}` };
  }
  return { dates, weekdays, nth, substitute, unread: null };
}

/**
 * dateText（会期の欄）・name・note（一覧の地の文）から開催日を読む。
 * start/end は既存の読み取りの会期（年の補完に使う）。
 */
export function parseSchedule(input: { name: string; dateText?: string; note?: string; start: string; end: string }): ScheduleRule {
  const dateText = norm(input.dateText);
  const name = norm(input.name);
  const baseYear = Number(input.start.slice(0, 4));
  if (VAGUE.test(dateText)) return { unparsed: `読めない書き方: ${dateText.match(VAGUE)![0]}` };
  // 会期の欄を「※」で区切る。最初の文が会期、残りは注記
  const [head, ...rest] = dateText.split(/※/).map((x) => x.trim());
  const noteClosures = (input.note ? norm(input.note) : "").split(/[※。]/).filter((x) => CLOSURE.test(x) && /\d/.test(x));
  const notes = rest.concat((input.note ? norm(input.note) : "").split(/[※。]/).filter((x) => CLOSURE.test(x) && /\d/.test(x) && !x.includes(name.slice(0, 6)) ? true : false));
  const countM = head.match(/計(\d+)日間?/);
  const headBody = head.replace(/計\d+日間?/, " ").replace(/^(開催期間|開催日|期間|日時|会期)[::]?/, "");
  if (/[::]/.test(headBody.replace(/^[^::]*年度日程[】\]]?/, ""))) return { unparsed: "会期の欄に見出し付きの複数の日程がある" };
  const g = groupsOf(headBody.replace(/【[^】]*年度[^】]*】/, ""), baseYear);
  if (!g || !g.groups.length) return { unparsed: "会期の日付が読めない" };
  const nonSpace = g.gaps.filter((x) => x.trim() !== "");
  // 会期の文での規則（「~の土日」「~の間の土日と12月24日」）
  const headRule = weekRule(headBody);
  let base: string[];
  let extra: string[] = [];
  let rule: WeekRule | null = headRule;
  if (headRule && NEGATIVE.test(head)) return { unparsed: "曜日を否定する書き方" };
  if (headRule && /年末年始|祝前日|春休み|夏休み|冬休み|GW|ゴールデンウィーク|お盆|毎日/.test(dateText)) return { unparsed: "曜日の規則に年末年始・休みの期間などが加わる" };
  if (g.groups.length === 1 && g.groups[0].ranges === 1 && g.groups[0].items === 2) {
    base = g.groups[0].dates;
  } else if (g.groups.length >= 1 && g.groups[0].ranges === 1 && g.groups[0].items === 2 && headRule && g.groups.length === 2 && /と|及び/.test(g.gaps[0])) {
    // 「12月5日~12月27日の間の土日と12月24日、25日」
    base = g.groups[0].dates;
    extra = g.groups[1].dates;
  } else if (nonSpace.length === 0 && !headRule) {
    // 日付の列挙（塊が空白だけで分かれているのも同じ列挙）
    const all = g.groups.flatMap((x) => x.dates);
    if (new Set(all).size !== all.length) return { unparsed: "列挙の日付が重なる" };
    for (let i = 1; i < all.length; i++) if (all[i] <= all[i - 1]) return { unparsed: "列挙の日付が前後する" };
    const dates = all;
    if (countM && Number(countM[1]) !== dates.length) return { unparsed: `計${countM[1]}日と列挙の数（${dates.length}）が合わない` };
    return { kind: "listed", dates, note: "", start: dates[0], end: dates[dates.length - 1] };
  } else {
    return { unparsed: "会期の文の形が読めない" };
  }
  if (!rule) {
    // 会期の欄に規則が無ければ、題名・地の文の「毎週土曜」「土日限定」「期間中の土日」だけを使う
    const fromName = weekRule(name);
    const noteText = norm(input.note);
    // 地の文の規則は、同じ文に日付があるとき（「1月17日から3月7日までの毎週日曜日」）だけ使う。
    // 「期間中の土曜・日曜には送迎バス」「毎週日曜あさ放送中」のように、催しの一部や別の話のことが多いため
    const sentence = noteText.split(/[。※!！]/).find((x) => /毎週|期間中の|限定|のみ/.test(x) && /\d{1,2}月\d{1,2}日|\d{1,2}\/\d{1,2}/.test(x));
    const fromNote = sentence ? weekRule(sentence) : null;
    rule = fromName ?? fromNote;
  }
  const cl = closures(notes, baseYear, base);
  if (cl.unread) return { unparsed: cl.unread };
  // 地の文が途中で切れていて、そこから休みを読んだときは、続きに休みが書いてあるかもしれないので読まない
  const fromHead = closures(rest, baseYear, base);
  const addedByNote = [...cl.dates].some((d) => !fromHead.dates.has(d)) || [...cl.weekdays].some((w) => !fromHead.weekdays.has(w));
  if (noteClosures.length && /\.{3}|…/.test(input.note ?? "") && addedByNote) return { unparsed: "説明が途中で切れていて、休みの日を全部読めたか分からない" };
  const years = new Set(base.map((d) => Number(d.slice(0, 4))));
  if (rule?.holidays || cl.substitute) for (const y of years) if (!hasHolidayTable(y)) return { unparsed: `${y}年の祝日の表が無い` };
  let dates = base;
  if (rule) dates = dates.filter((d) => matchesWeek(d, rule!));
  const closed = new Set(cl.dates);
  for (const d of base) {
    const wd = weekday(d);
    if (cl.weekdays.has(wd)) {
      if (cl.substitute && isHoliday(d)) {
        // 祝日なら開けて、次の平日を休む
        let n = addDays(d, 1);
        while (isHoliday(n)) n = addDays(n, 1);
        closed.add(n);
      } else closed.add(d);
    }
    for (const x of cl.nth) if (x.wd === wd && Math.floor((Number(d.slice(8)) - 1) / 7) + 1 === x.n) closed.add(d);
  }
  dates = dates.filter((d) => !closed.has(d));
  dates = [...new Set([...dates, ...extra])].sort();
  if (!dates.length) return { unparsed: "開催日が 0 日になる" };
  if (countM && Number(countM[1]) !== dates.length) return { unparsed: `計${countM[1]}日と展開した数（${dates.length}）が合わない` };
  if (!rule && !closed.size && !extra.length) return { unparsed: "限定開催の語はあるが規則が見つからない" };
  const kind: ScheduleKind = rule ? "weekly" : extra.length ? "listed" : "with_closures";
  const note = [rule?.text, closed.size ? `休み${closed.size}日` : ""].filter(Boolean).join("・");
  return { kind, dates, note, start: dates[0], end: dates[dates.length - 1] };
}
