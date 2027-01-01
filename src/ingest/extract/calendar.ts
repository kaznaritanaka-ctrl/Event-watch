import { PREFS } from "../../lib/prefs";
// 会場の催事カレンダー（HTML）を読む。LLM を使わず、次の 2 つの方法で読む。
//   table  : 見出し行に「開催日」「催事名」などがある表を列の対応づけで読む
//   blocks : 日付と題名のリンクを含む繰り返しの塊を探す
// 会場ごとの設定（CalendarConfig）でセレクタを指定すれば、推測より優先する。
import { parse, HTMLElement, Node } from "node-html-parser";
import { extractDayList } from "./daylist";
import { extractMonthTable } from "./monthtable";
import type { RawEvent, ExtractContext } from "../types";
import { parseDateRange, contextFromUrl, type DateContext } from "../dates";
import { cleanText } from "../../lib/text";

export interface CalendarConfig {
  mode?: "auto" | "table" | "blocks" | "selectors" | "daylist" | "monthtable";
  /** selectors モード: 1 件を囲む要素 */
  itemSelector?: string;
  nameSelector?: string;
  dateSelector?: string;
  linkSelector?: string;
  organizerSelector?: string;
  hallSelector?: string;
  categorySelector?: string;
  /** 題名から取り除く文字列（正規表現） */
  stripFromName?: string;
  /**
   * selectors モード: 題名の末尾のかっこに会期全体（「（2027年8月5日(木)～6日(金)）」）があれば、そこから終了日を取り、
   * かっこを題名から除く（日本薬学会の学術集会カレンダー。日付の欄は開始日しか無い）
   */
  rangeFromName?: boolean;
  /** 催事ページの URL がこの正規表現に合うものだけを残す（トップページのお知らせを除くなど） */
  linkPattern?: string;
  /** 催事ページの URL がこの正規表現に合うものを除く（同じ一覧に並ぶお知らせの記事など） */
  excludeLinkPattern?: string;
  /** 会場内の場所（hall）がこの正規表現に合うものだけを残す（複合施設の一覧から会議場の分だけを取るなど） */
  hallPattern?: string;
  /** 分類の表示（「イベント」「お知らせ」など）がこの正規表現に合うものだけを残す */
  categoryPattern?: string;
  /** 題名がこの正規表現に合うものを除く（貸切の「PRIVATE」や式典など） */
  excludePattern?: string;
  /** selectors モード: 日付を項目の要素の属性から読む（表示は「12/1」でも属性に「2026年12月1〜3日」があるもの） */
  dateAttribute?: string;
  /** selectors モード: 会場名の要素（主催者や学会の一覧のように、会場がまちまちのもの）。オンラインなら attendanceMode を online にする */
  venueSelector?: string;
  /** venueSelector の文字列から会場名を取り出す正規表現（1 番目のかっこ）。「2027/05/12 - 14 大阪 (インテックス大阪)」など */
  venuePattern?: string;
  /** selectors モード: 年の見出し（「2027年」の h2 など）。項目を含む最も近い祖先の中でこのセレクタに合う要素から年を読み、月日だけの日付に使う */
  yearSelector?: string;
  /** 日付が項目の外（項目を囲む祖先）にあるとき、その祖先のセレクタ。dl の中で 1 つの dt（会期）に複数の dd（催し）が並ぶ一覧など */
  dateScope?: string;
  /** 催事ページのリンクが「/track-link?url=…」のような中継 URL なら、その問い合わせ引数の名前 */
  urlParam?: string;
  /** selectors モード: 日付が項目そのものの地の文にある（「<li>2027-06-14：<a>名前</a></li>」など）。題名の要素を除いた項目の文字列から会期を読む */
  dateInItem?: boolean;
  /** selectors モード: 日付が別々の要素に分かれている（「<div class="m">12</div><div class="d">18</div>」など）。順に読んで datePartJoin でつなぐ */
  datePartSelectors?: string[];
  /**
   * datePartSelectors をつなぐ文字（既定は「/」。「2026.12」と「19」なら「.」）。
   * 配列なら部品の間ごとに使う（名古屋の国際会議の表: 年・開始日・終了日を ["/", "〜"] で「2026/12/15〜12/17」にする）
   */
  datePartJoin?: string | string[];
  /** selectors モード: 日付が項目の直前の兄弟要素にある（dl の中で dt が日付、dd が催しの一覧など）。その兄弟のセレクタ */
  datePrevSibling?: string;
}

const HEADER_PATTERNS: Record<"date" | "name" | "organizer" | "hall" | "category", RegExp> = {
  date: /開催日|会期|日程|期間|日時|日付|期日|開催年月日|開催月日|^月日$|^date|period|schedule/i,
  name: /催事名|催し物|イベント名|行事名|展示会名|学会名|大会名|会議名|名称|タイトル|^event|title|催事|^研究会$|集会名/i,
  organizer: /主催|organizer|host/i,
  hall: /会場|ホール|場所|施設|venue|hall|room/i,
  category: /種別|分類|ジャンル|カテゴリ|category|type/i,
};

function txt(el: Node | null | undefined): string {
  return el ? cleanText(el.text) : "";
}

function absUrl(href: string | undefined, base: string): string | undefined {
  if (!href) return undefined;
  const h = href.trim();
  if (!h || h.startsWith("#") || /^(javascript|mailto|tel):/i.test(h)) return undefined;
  try {
    return new URL(h, base).toString();
  } catch {
    return undefined;
  }
}

function dateCtx(ctx: ExtractContext): DateContext {
  const u = contextFromUrl(ctx.url);
  return { refDate: ctx.refDate, defaultYear: u.year };
}

// ---------- table ----------

/** 開始日と終了日が別々の要素に入っているときは「開始〜終了」にまとめる */
function dateTextOf(cell: HTMLElement | undefined, dctx: DateContext): string {
  if (!cell) return "";
  // 年と月日を別の <p> に分けた書き方（「<p>2026</p><p>12/16</p>」）もあるので、ブロック要素の境目に空白を入れて読む
  const btxt = (el: HTMLElement) => cleanText(el.structuredText);
  const kids = cell.childNodes.filter((c): c is HTMLElement => c instanceof HTMLElement && parseDateRange(btxt(c), dctx) !== null);
  if (kids.length >= 2) return `${btxt(kids[0])}〜${btxt(kids[kids.length - 1])}`;
  return btxt(cell);
}

/** 月の切り替えボタンや日付だけの文字列、URL そのものは題名にしない */
export function isDateOnlyLabel(t: string): boolean {
  const s = t.replace(/\s+/g, "");
  if (!s) return true;
  if (/^(https?:\/\/|www\.)\S+$/i.test(s)) return true;
  return /^[0-9０-９年月日度\/.\-〜~～()（）月火水木金土日曜祝・,、]+$/.test(s) || /^(前|次|翌|先|今)(の)?月/.test(s);
}

function headerCells(table: HTMLElement): { cells: HTMLElement[]; headerRow: HTMLElement } | null {
  // <thead> の直下に <th> を並べる（<tr> を省く）書き方もある
  const thead = table.querySelector("thead");
  if (thead) {
    const direct = thead.childNodes.filter((c): c is HTMLElement => c instanceof HTMLElement && c.tagName === "TH");
    if (direct.length >= 2) return { cells: direct, headerRow: thead };
  }
  // <table> の直下に <th> を並べ、<tr> も <thead> も省く書き方（沖縄コンベンションセンターの印刷用ページ）
  const bare = table.childNodes.filter((c): c is HTMLElement => c instanceof HTMLElement && c.tagName === "TH");
  if (bare.length >= 2) return { cells: bare, headerRow: bare[0] };
  const rows = table.querySelectorAll("tr");
  for (const tr of rows.slice(0, 2)) {
    const ths = tr.querySelectorAll("th");
    const cells = ths.length >= 2 ? ths : tr.querySelectorAll("td");
    if (cells.length < 2) continue;
    return { cells, headerRow: tr };
  }
  return null;
}

/** 文字が無く、画像（会場のアイコンなど）だけのセルは alt を読む */
function cellTextOrAlt(cell: HTMLElement | undefined): string | undefined {
  if (!cell) return undefined;
  const t = txt(cell);
  if (t) return t;
  const alts = cell.querySelectorAll("img").map((i) => cleanText(i.getAttribute("alt") ?? "")).filter(Boolean);
  return alts.length ? [...new Set(alts)].join("、") : undefined;
}

/** 「主催・お問い合わせ先」の列から、電話番号などの連絡先を除いて主催者名だけを残す */
function organizerText(cell: HTMLElement | undefined): string | undefined {
  const t = txt(cell);
  const name = t.split(/\s*(?:TEL|ＴＥＬ|Tel|電話|FAX|ＦＡＸ)\s*[:：]/)[0].trim();
  return name || undefined;
}

export function extractTables(root: HTMLElement, ctx: ExtractContext): RawEvent[] {
  const out: RawEvent[] = [];
  const dctx = dateCtx(ctx);
  if (dctx.defaultYear) dctx.defaultMonth = contextFromUrl(ctx.url).month;
  for (const table of root.querySelectorAll("table")) {
    const h = headerCells(table);
    if (!h) continue;
    const col: Partial<Record<keyof typeof HEADER_PATTERNS, number>> = {};
    h.cells.forEach((c, i) => {
      const t = txt(c);
      if (t.length > 20) return;
      for (const key of ["date", "name", "organizer", "hall", "category"] as const) {
        if (col[key] === undefined && HEADER_PATTERNS[key].test(t)) {
          col[key] = i;
          break;
        }
      }
    });
    if (col.date === undefined || col.name === undefined) continue;
    // 「開催年」の列は年の最初の行にだけ書いてあることが多い（日本生化学会の学術集会カレンダー）。空の行は前の行の年を引き継ぐ
    const yearCol = h.cells.findIndex((c) => /^(開催)?年$/.test(txt(c)));
    let carryYear: string | null = null;
    for (const tr of table.querySelectorAll("tr")) {
      if (tr === h.headerRow || isAncestor(h.headerRow, tr)) continue;
      const cells = tr.querySelectorAll("td, th").filter((c) => c.parentNode === tr);
      if (cells.length < 2) continue;
      if (yearCol >= 0) {
        const y = txt(cells[yearCol]).match(/(\d{4})\s*年?/);
        if (y) carryYear = y[1];
      }
      let dateText = dateTextOf(cells[col.date], dctx);
      if (carryYear && dateText && !/\d{4}/.test(dateText)) dateText = `${carryYear}年${dateText}`;
      const nameCell = cells[col.name];
      const name = txt(nameCell);
      if (!name || !dateText) continue;
      const range = parseDateRange(dateText, dctx);
      if (!range) continue;
      const link = nameCell?.querySelector("a") ?? tr.querySelector("a");
      out.push({
        name,
        dateText,
        start: range.start,
        end: range.end,
        startTime: range.startTime,
        endTime: range.endTime,
        url: absUrl(link?.getAttribute("href"), ctx.url),
        organizerName: col.organizer !== undefined ? organizerText(cells[col.organizer]) : undefined,
        hall: col.hall !== undefined ? cellTextOrAlt(cells[col.hall]) : undefined,
        hints: col.category !== undefined ? [txt(cells[col.category])].filter(Boolean) : undefined,
        extractor: "html:table",
      });
    }
  }
  return out;
}

// ---------- blocks ----------

const BLOCK_TAGS = new Set(["li", "article", "section", "div", "dl", "tr", "tbody", "table", "ul", "a"]);
const NAV_WORDS = /^(詳細|詳細を見る|詳細はこちら|詳しく|詳しくはこちら|もっと見る|more|read more|一覧|戻る|次へ|前へ|top|page top|公式サイト|公式|サイト|link|リンク|ホームページ|hp)$/i;

function elementsWithDates(root: HTMLElement, dctx: DateContext): HTMLElement[] {
  // 日付として読める、もっとも小さい要素
  const found: HTMLElement[] = [];
  const walk = (el: HTMLElement) => {
    const t = txt(el);
    if (!t || t.length > 120) {
      for (const c of el.childNodes) if (c instanceof HTMLElement) walk(c);
      return;
    }
    if (!parseDateRange(t, dctx)) return;
    const childHit = el.childNodes.some((c) => c instanceof HTMLElement && parseDateRange(txt(c), dctx));
    if (childHit) {
      for (const c of el.childNodes) if (c instanceof HTMLElement) walk(c);
      // 子に分かれた日付（開始と終了が別要素）の場合も、親の文字列の方が範囲を表せるので親を使う
      const kids = el.childNodes.filter((c) => c instanceof HTMLElement && parseDateRange(txt(c), dctx));
      if (kids.length >= 2 && t.length <= 60) {
        for (const k of kids) {
          const i = found.indexOf(k as HTMLElement);
          if (i >= 0) found.splice(i, 1);
        }
        found.push(el);
      }
      return;
    }
    found.push(el);
  };
  walk(root);
  return found;
}

interface TitleCandidate {
  text: string;
  href?: string;
  hints: string[];
}

function titleIn(item: HTMLElement, dateText: string, base: string): TitleCandidate | null {
  const heading = item.querySelector("h1, h2, h3, h4, h5, h6, .title, .ttl, [class*=title], [class*=name]");
  // 飛び先のないリンク（問い合わせ先の装飾など）は題名の候補にしない
  const links = item.querySelectorAll("a").filter((a) => {
    const t = txt(a);
    return t.length >= 3 && !NAV_WORDS.test(t) && !isDateOnlyLabel(t) && t !== dateText && absUrl(a.getAttribute("href"), base) !== undefined;
  });
  // リンクの中に短いラベル（カテゴリ）と題名が分かれている場合は、長い方を題名にする
  const fromLink = (a: HTMLElement): TitleCandidate => {
    const parts = a.childNodes.map((c) => txt(c)).filter((t) => t.length > 0);
    if (parts.length >= 2) {
      const longest = parts.reduce((x, y) => (y.length > x.length ? y : x));
      return { text: longest, href: absUrl(a.getAttribute("href"), base), hints: parts.filter((p) => p !== longest && p.length <= 15) };
    }
    return { text: txt(a), href: absUrl(a.getAttribute("href"), base), hints: [] };
  };
  if (heading) {
    const ht = txt(heading);
    if (ht.length >= 3 && ht !== dateText && !isDateOnlyLabel(ht) && !parseDateRange(ht, { refDate: "2000-01-01" })) {
      const inner = heading.querySelector("a");
      if (inner) return fromLink(inner);
      const outer = heading.closest("a") as HTMLElement | null;
      if (outer) {
        const c = fromLink(outer);
        return { ...c, text: ht };
      }
      return { text: ht, href: absUrl(links[0]?.getAttribute("href"), base), hints: [] };
    }
  }
  if (links.length) {
    const best = links.map(fromLink).sort((x, y) => y.text.length - x.text.length)[0];
    if (best.text.length >= 3 && !isDateOnlyLabel(best.text)) return best;
  }
  return null;
}

export function extractBlocks(root: HTMLElement, ctx: ExtractContext): RawEvent[] {
  const dctx = dateCtx(ctx);
  const body = root.querySelector("main") ?? root.querySelector("body") ?? root;
  // 見出し・ナビ・フッターは除く
  for (const el of body.querySelectorAll("header, nav, footer, script, style, noscript, form")) el.remove();
  // 月の切り替え（「開催月」のスライダーなど）やページ送りも除く
  for (const el of body.querySelectorAll("[class*=nav], [class*=pager], [class*=pagination], [class*=swiper]")) el.remove();
  const dateEls = elementsWithDates(body, dctx);
  const items = new Map<HTMLElement, { dateEl: HTMLElement; title: TitleCandidate }>();
  for (const dateEl of dateEls) {
    const dateText = txt(dateEl);
    let cur: HTMLElement | null = dateEl;
    for (let depth = 0; cur && depth < 8; depth++) {
      const parent: HTMLElement | null = cur.parentNode as HTMLElement | null;
      if (!parent || parent === body) break;
      cur = parent;
      if (!BLOCK_TAGS.has(cur.tagName?.toLowerCase() ?? "")) continue;
      const others = dateEls.filter((d) => d !== dateEl && isAncestor(cur!, d));
      if (others.length > 1) break; // 複数件を含む一覧そのものまで上がった
      const t = txt(cur);
      if (t.length > 800) break;
      const title = titleIn(cur, dateText, ctx.url);
      if (title) {
        items.set(cur, { dateEl, title });
        break;
      }
    }
  }
  // 入れ子になった候補は内側を残す
  const keys = [...items.keys()];
  const out: RawEvent[] = [];
  const seen = new Set<string>();
  for (const k of keys) {
    if (keys.some((o) => o !== k && isAncestor(k, o))) continue;
    const { dateEl, title } = items.get(k)!;
    const dateText = txt(dateEl);
    // 「【ゆず湯】12月22日 【ざぼん湯】1月1日〜3日」のように見出し付きの会期が並ぶときは、見出しごとに分ける（間の日を開催日にしない）
    const labeled = labeledRanges(dateText, dctx);
    if (labeled) {
      for (const { label, range: r } of labeled) {
        const name = `${title.text}（${label}）`;
        const key = `${name}|${r.start}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ name, dateText, start: r.start, end: r.end, startTime: r.startTime, endTime: r.endTime, url: title.href, hints: title.hints.length ? title.hints : undefined, scheduleNote: noteOf(k), extractor: "html:blocks" });
      }
      continue;
    }
    const range = parseDateRange(dateText, dctx);
    if (!range) continue;
    const key = `${title.text}|${range.start}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      name: title.text,
      dateText,
      start: range.start,
      end: range.end,
      startTime: range.startTime,
      endTime: range.endTime,
      url: title.href,
      hints: title.hints.length ? title.hints : undefined,
      scheduleNote: noteOf(k),
      extractor: "html:blocks",
    });
  }
  return out;
}

/**
 * 見出し（【…】）付きの会期が 2 つ以上並ぶ日付の文字列を、見出しと会期の組に分ける。
 * どれか 1 つでも日付として読めなければ null（ふつうの 1 つの会期として読む）。
 */
export function labeledRanges(dateText: string, dctx: DateContext): { label: string; range: NonNullable<ReturnType<typeof parseDateRange>> }[] | null {
  const parts = [...dateText.matchAll(/【([^】]{1,20})】([^【]+)/g)];
  if (parts.length < 2) return null;
  const out: { label: string; range: NonNullable<ReturnType<typeof parseDateRange>> }[] = [];
  for (const m of parts) {
    const range = parseDateRange(m[2], dctx);
    if (!range) return null;
    out.push({ label: cleanText(m[1]), range });
  }
  return out;
}

function isAncestor(a: HTMLElement, b: Node): boolean {
  let p = b.parentNode;
  while (p) {
    if (p === a) return true;
    p = p.parentNode;
  }
  return false;
}

// ---------- selectors ----------

/** 「開催日」「主催」などの項目名と値の組（th/td・dt/dd）を集める */
function labeledFields(item: HTMLElement): { label: string; el: HTMLElement }[] {
  const out: { label: string; el: HTMLElement }[] = [];
  for (const lab of item.querySelectorAll("th, dt")) {
    let v = lab.nextElementSibling as HTMLElement | null;
    while (v && !["TD", "DD"].includes(v.tagName)) v = v.nextElementSibling as HTMLElement | null;
    if (v) out.push({ label: txt(lab), el: v });
  }
  return out;
}

/** 要素の文字列から、中に入っている別の項目（日付・分類）の文字列を除く */
/** 1 件の地の文（開催日の条件を見るため。長い説明は先頭だけ） */
function noteOf(el: HTMLElement): string | undefined {
  const t = txt(el).slice(0, 400);
  return t || undefined;
}

function textWithout(el: HTMLElement | null, exclude: (HTMLElement | null)[]): string {
  if (!el) return "";
  let t = el.text;
  for (const x of exclude) if (x && x !== el && isAncestor(el, x)) t = t.replace(x.text, " ");
  return cleanText(t);
}

const ONLINE_RE = /^(オンライン|online|web開催|ウェブ開催|zoom|webex|teams|ライブ配信)|オンライン開催/i;

/** 会場の文字列を会場名とオンラインかどうかに分ける */
export function splitVenue(text: string, pattern?: string): { venueName?: string; online: boolean } {
  let t = cleanText(text);
  if (pattern) {
    const m = t.match(new RegExp(pattern));
    t = m ? cleanText(m[1] ?? "") : "";
  }
  if (!t) return { online: false };
  if (ONLINE_RE.test(t)) return { online: true };
  return { venueName: t.slice(0, 100), online: false };
}

function unwrapUrl(url: string | undefined, param: string | undefined): string | undefined {
  if (!url || !param) return url;
  try {
    const inner = new URL(url).searchParams.get(param);
    return inner && /^https?:\/\//.test(inner) ? inner : url;
  } catch {
    return url;
  }
}

/** 日付の要素が開始日と終了日に分かれている（表の「開始日」「終了日」の列など）ときは、つないで 1 つの期間にする */
function dateTextFromAll(item: HTMLElement, selector: string, dctx: DateContext): { el: HTMLElement | null; text: string } {
  const els = item.querySelectorAll(selector).filter((e) => txt(e));
  if (els.length >= 2 && els.every((e) => parseDateRange(txt(e), dctx))) return { el: els[0], text: `${txt(els[0])}〜${txt(els[els.length - 1])}` };
  return { el: els[0] ?? null, text: dateTextOf(els[0], dctx) };
}

/** 直前の兄弟要素のうち、セレクタに合う最初のもの（dt の日付に続く dd の催しなど） */
function prevSibling(item: HTMLElement, selector: string): HTMLElement | null {
  const parent = item.parentNode as HTMLElement | null;
  if (!parent) return null;
  const matches = new Set(parent.querySelectorAll(selector));
  const kids = parent.childNodes.filter((c): c is HTMLElement => c instanceof HTMLElement);
  for (let i = kids.indexOf(item) - 1; i >= 0; i--) if (matches.has(kids[i])) return kids[i];
  return null;
}

/** 別々の要素に分かれた日付（月・日など）を順に読んでつなぐ。どれかが欠けたら空 */
function datePartsText(root: HTMLElement, selectors: string[], join: string | string[]): string {
  let parts = selectors.map((sel) => txt(root.querySelector(sel)));
  if (!parts.every(Boolean)) {
    // 配列でつなぐときは、後ろの部品（終了日）だけが無いものを 1 日の催しとして読む（北九州観光コンベンション協会）
    const n = parts.findIndex((p) => !p);
    if (!Array.isArray(join) || n < 1 || parts.slice(n).some(Boolean)) return "";
    parts = parts.slice(0, n);
  }
  if (!Array.isArray(join)) return parts.join(join);
  return parts.reduce((acc, part, i) => (i === 0 ? part : acc + (join[i - 1] ?? join[join.length - 1] ?? "/") + part), "");
}

/** 項目の祖先をたどり、年の見出しを含む最初の祖先から年を読む */
function yearFromHeading(item: HTMLElement, selector: string): number | undefined {
  for (let a = item.parentNode as HTMLElement | null; a && a instanceof HTMLElement; a = a.parentNode as HTMLElement | null) {
    const h = a.querySelector(selector);
    if (!h) continue;
    const m = txt(h).match(/((?:19|20)\d{2})\s*年?/);
    return m ? Number(m[1]) : undefined;
  }
  return undefined;
}

export function extractWithSelectors(root: HTMLElement, cfg: CalendarConfig, ctx: ExtractContext): RawEvent[] {
  if (!cfg.itemSelector || !cfg.nameSelector) return [];
  const baseCtx = dateCtx(ctx);
  const out: RawEvent[] = [];
  for (const item of root.querySelectorAll(cfg.itemSelector)) {
    const year = cfg.yearSelector ? yearFromHeading(item, cfg.yearSelector) : undefined;
    const dctx: DateContext = year ? { ...baseCtx, defaultYear: year } : baseCtx;
    const fields = labeledFields(item);
    const field = (re: RegExp) => fields.find((f) => f.label.length <= 20 && re.test(f.label))?.el ?? null;
    const dateRoot = cfg.datePrevSibling ? prevSibling(item, cfg.datePrevSibling) : cfg.dateScope ? ((item.closest(cfg.dateScope) as HTMLElement | null) ?? item) : item;
    if (!dateRoot) continue;
    const partsText = cfg.datePartSelectors ? datePartsText(dateRoot, cfg.datePartSelectors, cfg.datePartJoin ?? "/") : "";
    const dateFromAll = cfg.dateSelector ? dateTextFromAll(dateRoot, cfg.dateSelector, dctx) : null;
    const dateEl = dateFromAll ? dateFromAll.el : field(HEADER_PATTERNS.date);
    const catEl = cfg.categorySelector ? item.querySelector(cfg.categorySelector) : field(HEADER_PATTERNS.category);
    const orgEl = cfg.organizerSelector ? item.querySelector(cfg.organizerSelector) : field(/^主催/);
    const hallEl = cfg.hallSelector ? item.querySelector(cfg.hallSelector) : field(/^(会場|場所|使用施設|ホール)/);
    const nameEl = item.querySelector(cfg.nameSelector);
    const name = textWithout(nameEl, [dateEl, catEl]);
    const attrDate = cfg.dateAttribute ? cleanText(item.getAttribute(cfg.dateAttribute) ?? "") : "";
    const dateText = attrDate || partsText || (cfg.datePrevSibling && !cfg.dateSelector ? dateTextOf(dateRoot, dctx) : "") || (dateFromAll ? dateFromAll.text : cfg.dateInItem && !dateEl ? textWithout(item, [nameEl]) : dateTextOf(dateEl ?? undefined, dctx));
    if (!name || !dateText || isDateOnlyLabel(name)) continue;
    let range = parseDateRange(dateText, dctx);
    if (!range) continue;
    let finalName = name;
    if (cfg.rangeFromName) {
      const m = name.match(/^(.*?)\s*[（(]([^（）()]*\d{1,2}\s*月\s*\d{1,2}\s*日[^（）()]*(?:\([^()]*\)[^（）()]*)*)[）)]\s*$/);
      const inName = m ? parseDateRange(m[2], dctx) : null;
      if (m && inName && inName.start === range.start && m[1]) {
        if (inName.end > range.end) range = { ...range, end: inName.end };
        finalName = m[1];
      }
    }
    const link = cfg.linkSelector
      ? item.querySelector(cfg.linkSelector)
      : (nameEl?.querySelector("a") ?? (nameEl?.closest("a") as HTMLElement | null) ?? (item.tagName === "A" ? item : item.querySelector("a[href^=http]") ?? item.querySelector("a")));
    const venueEl = cfg.venueSelector ? item.querySelector(cfg.venueSelector) : null;
    let venue = venueEl ? splitVenue(venueEl.text, cfg.venuePattern) : null;
    if (cfg.rangeFromName && !venue) {
      // 薬学会ではリンク直後のテキストが開催場所。題名は末尾が明示的な地名の場合だけ使う。
      const label = finalName.match(/[（(]([^（）()]+)[）)]$/)?.[1];
      const fallback = label && PREFS.some(p => p.name === label || p.short === label) ? label : "";
      const detail = textWithout(item.querySelector(".event-title"), [nameEl]);
      venue = splitVenue(detail || fallback);
    }
    const ev: RawEvent = {
      name: finalName,
      dateText,
      start: range.start,
      end: range.end,
      startTime: range.startTime,
      endTime: range.endTime,
      url: unwrapUrl(absUrl(link?.getAttribute("href"), ctx.url), cfg.urlParam),
      organizerName: txt(orgEl) || undefined,
      hall: (hallEl ? cleanText(hallEl.structuredText) : "") || undefined,
      // 分類の表示が複数並ぶ（「資源・エネルギー」「大阪」など）ときは全部を手がかりにする
      hints: cfg.categorySelector ? item.querySelectorAll(cfg.categorySelector).map((c) => txt(c)).filter(Boolean) : catEl ? [txt(catEl)].filter(Boolean) : undefined,
      scheduleNote: noteOf(item),
      extractor: "html:selectors",
    };
    if (venue?.venueName) ev.venueName = venue.venueName;
    if (venue?.online) ev.attendanceMode = "online";
    out.push(ev);
  }
  return out;
}

/**
 * 中身を持たない列定義（<colgroup> <col>）を除く。閉じタグを省いた <colgroup> を node-html-parser は
 * 開いたままの要素として扱い、続く <thead> や <tr> を取り込んで <table> そのものを壊す（京都パルスプラザ）
 */
export function stripColumnTags(html: string): string {
  return html.replace(/<\/?(?:colgroup|col)\b[^>]*>/gi, "");
}

export function extractCalendar(html: string, cfg: CalendarConfig, ctx: ExtractContext): RawEvent[] {
  const root = parse(stripColumnTags(html), { blockTextElements: { script: false, style: false, noscript: false } });
  const mode = cfg.mode ?? "auto";
  let events: RawEvent[] = [];
  if (mode === "daylist") events = extractDayList(html, ctx);
  else if (mode === "monthtable") events = extractMonthTable(html, ctx);
  else if (mode === "selectors") events = extractWithSelectors(root, cfg, ctx);
  else if (mode === "table") events = extractTables(root, ctx);
  else if (mode === "blocks") events = extractBlocks(root, ctx);
  else {
    events = extractTables(root, ctx);
    if (events.length === 0) events = extractBlocks(root, ctx);
  }
  if (ctx.url.startsWith("https://www.rsj.or.jp/event/acrsj/")) {
    const table = root.querySelector("table");
    const location = table?.querySelectorAll("tr").find(row => txt(row.querySelector("th")).includes("開催地"));
    const place = location && txt(location.querySelector("td"));
    const dates = table && parseDateRange(txt(table.querySelector("td")), { refDate: ctx.refDate });
    if (place && dates) for (const ev of events) {
      if (ev.start === dates.start || (!ev.start && ev.dateText && parseDateRange(ev.dateText, { refDate: ctx.refDate })?.start === dates.start)) ev.venueName = place;
    }
  }
  if (cfg.linkPattern) {
    const re = new RegExp(cfg.linkPattern);
    events = events.filter((e) => e.url && re.test(e.url));
  }
  if (cfg.excludeLinkPattern) {
    const re = new RegExp(cfg.excludeLinkPattern);
    events = events.filter((e) => !(e.url && re.test(e.url)));
  }
  if (cfg.hallPattern) {
    const re = new RegExp(cfg.hallPattern);
    events = events.filter((e) => e.hall && re.test(e.hall));
  }
  if (cfg.categoryPattern) {
    const re = new RegExp(cfg.categoryPattern);
    events = events.filter((e) => e.hints?.some((h) => re.test(h)));
  }
  if (cfg.excludePattern) {
    const re = new RegExp(cfg.excludePattern);
    events = events.filter((e) => !re.test(e.name));
  }
  events = mergeDailyRepeats(events);
  if (cfg.stripFromName) {
    const re = new RegExp(cfg.stripFromName, "g");
    events = events.map((e) => ({ ...e, name: cleanText(e.name.replace(re, " ")) })).filter((e) => e.name);
  }
  return events;
}

/**
 * 同じ催事が 1 日ずつ別の行に出るカレンダー（京セラドームなど）をまとめる。
 * 名前と URL が同じで、日付が続いている（または重なる）ものを 1 件にする。完全に同じものは 1 件にする。
 */
export function mergeDailyRepeats(events: RawEvent[]): RawEvent[] {
  const groups = new Map<string, RawEvent[]>();
  const order: string[] = [];
  for (const e of events) {
    const k = `${e.name}|${e.url ?? ""}`;
    if (!groups.has(k)) {
      groups.set(k, []);
      order.push(k);
    }
    groups.get(k)!.push(e);
  }
  const out: RawEvent[] = [];
  for (const k of order) {
    const list = groups.get(k)!.filter((e) => e.start).sort((a, b) => a.start!.localeCompare(b.start!));
    let cur = null as RawEvent | null;
    for (const e of list) {
      const end = e.end ?? e.start!;
      const prev = cur as RawEvent | null;
      if (prev && e.start! <= nextDay(prev.end ?? prev.start!)) {
        if (end > (prev.end ?? prev.start!)) cur = { ...prev, end };
        continue;
      }
      if (cur) out.push(cur);
      cur = { ...e, end };
    }
    if (cur) out.push(cur);
    out.push(...groups.get(k)!.filter((e) => !e.start));
  }
  return out;
}

function nextDay(ymd: string): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** 「次へ」のページ送りリンクを探す */
export function findNextPage(html: string, baseUrl: string): string | undefined {
  const root = parse(html);
  const candidates: string[] = [];
  const add = (href: string | undefined) => {
    const u = absUrl(href, baseUrl);
    if (u && !candidates.includes(u)) candidates.push(u);
  };
  // 本文のページ送り（a）を <head> の link rel="next" より先に見る。WordPress は head の link に
  // 絞り込みの引数（?date=202701 など）を付けないので、月別ページでそれを使うと今月の 2 ページ目を読んでしまう（グランキューブ大阪）
  for (const el of root.querySelectorAll("a")) if ((el.getAttribute("rel") ?? "").split(/\s+/).includes("next")) add(el.getAttribute("href"));
  for (const el of root.querySelectorAll("link")) if ((el.getAttribute("rel") ?? "").split(/\s+/).includes("next")) add(el.getAttribute("href"));
  for (const a of root.querySelectorAll("a")) {
    if (/^(次へ|次のページ|次ページ|next|next page|›|»|>)$/i.test(txt(a))) add(a.getAttribute("href"));
  }
  if (!candidates.length) return undefined;
  // 今のページの絞り込み（ページ番号以外の引数）を保つものを選ぶ。どれも落とすなら、それは別の一覧への
  // リンク（月の指定を落として今月に戻るページ送り。愛知県国際展示場）なので、続きは無いとみなす
  let current: URL;
  try {
    current = new URL(baseUrl);
  } catch {
    return candidates[0];
  }
  const filters = [...current.searchParams].filter(([k]) => !/^(page|paged|p|pg|pn|start|offset)$/i.test(k));
  if (!filters.length) return candidates[0];
  return candidates.find((c) => {
    const next = new URL(c);
    return filters.every(([k, v]) => next.searchParams.get(k) === v);
  });
}

export function applySocietyDetail(ev: RawEvent, html: string, refDate: string) {
  const root = parse(html);
  for (const label of root.querySelectorAll(".post-content h3")) {
    const key = txt(label).replace(/[\s:：]/g, "");
    const value = label.nextElementSibling;
    if (!value || value.tagName !== "P") continue;
    if (/^(会場|開催地|場所)$/.test(key)) {
      const venue = splitVenue(txt(value));
      if (venue.online) ev.attendanceMode = "online";
      else if (venue.venueName) {
        ev.venueName = venue.venueName;
        if (/Zoom|オンライン|ハイブリッド/i.test(venue.venueName)) ev.attendanceMode = "mixed";
      }
    }
    if (/^(期日|開催日|日時|会期)$/.test(key)) {
      const range = parseDateRange(txt(value), { refDate });
      const start = ev.start ?? (ev.dateText ? parseDateRange(ev.dateText, { refDate })?.start : null);
      if (range && start === range.start) {
        ev.start = range.start;
        ev.end = range.end;
      }
    }
  }
}

// WordPress の数字だけのページ送り。別サイト・別一覧・前ページをたどらない。
export function nextNumberedPage(html: string, current: string): string | undefined {
  const base = new URL(current);
  const match = base.pathname.match(/\/page\/(\d+)\/?$/);
  const page = match ? Number(match[1]) : 1;
  const prefix = base.pathname.replace(/\/page\/\d+\/?$/, "/").replace(/\/?$/, "/");
  let gap = false;
  for (const el of parse(html).querySelectorAll("a[href], link[rel=next]")) {
    const href = absUrl(el.getAttribute("href"), current);
    if (!href) continue;
    const target = new URL(href);
    if (target.origin !== base.origin || !target.pathname.startsWith(prefix)) continue;
    const m = target.pathname.slice(prefix.length).match(/^page\/(\d+)\/?$/);
    if (!m) continue;
    const n = Number(m[1]);
    if (n === page + 1) return new URL(prefix + "page/" + n + "/", base.origin).href;
    if (n > page + 1) gap = true;
  }
  if (gap) throw new Error("巡回: ページ送りに欠番があります");
  return undefined;
}
