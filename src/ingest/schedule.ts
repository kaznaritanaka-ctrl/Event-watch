// 観光一覧の「土日のみ」「毎週日曜」「休館日を除く」のような限定開催を見分ける。
// 今の events は開始日〜終了日の連続した会期しか持てないので、こうした催しは連日開催として配信してしまう。
// 開催日単位で扱えるようになるまで、config.skipRestrictedSchedule のソースでは保存しない。
import type { RawEvent } from "./types";

const RESTRICTED = new RegExp(
  [
    "毎週",
    "隔週",
    "毎月第?[1-5一二三四五]",
    "第[1-5一二三四五](?:・[1-5一二三四五])*[月火水木金土日]",
    "期間中の[月火水木金土日]",
    "の[月火水木金土日][~〜・][月火水木金土日]曜",
    "特定日",
    "土日",
    "土・日",
    "土曜・日曜",
    "土曜日?・日曜",
    "日祝",
    "土祝",
    "週末",
    "平日のみ",
    "[月火水木金土日](?:・[月火水木金土日])*曜日?(?:のみ|限定|開催|運行|運航|ごと)",
    "[月火水木金土日](?:・[月火水木金土日])*(?:祝日?)?(?:のみ|限定)",
    "を除[くき]",
    "除外日",
    "休[館園業]",
    "閉[館園]",
    "定休",
    "運休",
    "は休み",
    "お休み",
  ].join("|"),
);

/** 会期の欄に日付が並べて書いてある（「1月9日(土)、10日(日)、16日(土)」「7月18日(土)・8月15日」） */
const LISTED_DAYS = /\d(?:日|\/\d{1,2})(?:\([^)]*\))?[、,・]\d/;

/** 会期の欄が途中で切れている（「2026年11月20日(金)~2027年...」）。終了日が読めないので会期が誤る */
const TRUNCATED = /(?:\.{3}|…)/;

/** 終了日が「12月中旬」のようにぼかしてあり、日付として読めない */
const VAGUE_END = /[~〜～から].*[上中下]旬/;

function compact(s: string | undefined): string {
  return (s ?? "").normalize("NFKC").replace(/\s+/g, "");
}

function spanDays(start: string, end: string): number {
  return Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000) + 1;
}

const HAS_DATE = /\d{1,2}月\d{1,2}日|\d{1,2}\/\d{1,2}/;

/**
 * 一覧の地の文（説明欄）に、催しそのものの開催日を限る文があるか。
 * 説明欄の曜日の語は催しの一部の話（「期間中の土曜・日曜には送迎バス」「土日祝にはキッチンカー」「週末の夜にはライトアップ」
 * 「毎週日曜日あさ8:30より放送中」）のことが多いので、次のときだけ数える。
 * - 同じ文に日付がある（「1月17日から3月7日までの毎週日曜日」）
 * - 日付が無くても、語の後に「には」が無く、平日と分けた時間や放送の話でもない（「期間中の土曜日に運行」「月曜休館」）
 */
function noteRestricted(note: string | undefined): boolean {
  for (const raw of (note ?? "").normalize("NFKC").split(/[。※!?]/)) {
    const s = compact(raw);
    const m = s.match(RESTRICTED);
    if (!m) continue;
    if (HAS_DATE.test(s)) return true;
    const after = s.slice((m.index ?? 0) + m[0].length);
    // 「平日17:00~19:00 土日祝17:00~20:00」は曜日ごとの時間の違いで、開催日の限定ではない
    const hoursByDay = /平日/.test(s) && /\d{1,2}:\d{2}/.test(s);
    if (!/には/.test(after) && !hoursByDay && !/放送/.test(s)) return true;
  }
  return false;
}

/** 開催日が飛び飛び（曜日限定・休館日あり・日付の列挙）と読める文があるか。会期の欄・題名・一覧の地の文を見る */
export function isRestrictedSchedule(raw: Pick<RawEvent, "name" | "dateText" | "scheduleNote">): boolean {
  const date = compact(raw.dateText);
  return LISTED_DAYS.test(date) || RESTRICTED.test(date) || RESTRICTED.test(compact(raw.name)) || noteRestricted(raw.scheduleNote);
}

/**
 * 連続した会期として保存すると誤るもの。3 日以上にわたる会期で限定開催と読めるもの（2 日以内は連日と変わらない）と、
 * 会期の欄や題名が途中で切れているもの、終了日が「中旬」のようにぼかしてあるもの。
 */
export function scheduleProblem(raw: Pick<RawEvent, "name" | "dateText" | "scheduleNote">, start: string, end: string): "restricted" | "truncated" | null {
  if (TRUNCATED.test(raw.dateText ?? "") || TRUNCATED.test(raw.name) || VAGUE_END.test(raw.dateText ?? "")) return "truncated";
  if (spanDays(start, end) >= 3 && isRestrictedSchedule(raw)) return "restricted";
  return null;
}
