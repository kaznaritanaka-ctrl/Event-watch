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
    "土日",
    "土・日",
    "土曜・日曜",
    "土曜日?・日曜",
    "日祝",
    "土祝",
    "週末",
    "平日のみ",
    "[月火水木金土日](?:・[月火水木金土日])*曜日?(?:のみ|限定|開催|運行|運航)",
    "[月火水木金土日](?:・[月火水木金土日])*(?:祝日?)?(?:のみ|限定)",
    "を除[くき]",
    "除外日",
    "休[館園業]",
    "定休",
    "運休",
    "お休み",
  ].join("|"),
);

function compact(s: string | undefined): string {
  return (s ?? "").normalize("NFKC").replace(/\s+/g, "");
}

/** 開催日が飛び飛び（曜日限定・休館日あり）と読める文があるか。名前・会期・一覧の地の文を見る */
export function isRestrictedSchedule(raw: Pick<RawEvent, "name" | "dateText" | "scheduleNote">): boolean {
  return [raw.dateText, raw.scheduleNote, raw.name].some((t) => RESTRICTED.test(compact(t)));
}
