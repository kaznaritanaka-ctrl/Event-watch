// おすすめパケット: イベントを「他の人に勧める」ための、事実だけの紹介文。
// Muse ネットワークのようにエージェント同士がイベントを受け渡す場面で、
// 受け手のエージェントがそのまま提案に使える形にする（設計メモ 2026-12-26 の案1）。
// 「なぜ合うか」の理由はここには書かない。相手の関心を知る勧める側が書くもので、
// ExpoGraph は出典つきの事実だけを渡す。
import type { EventWithVenue } from "./search";
import { eventPath, venueLabel, hallLabel, genreNames } from "../web/common";

const WEEKDAY = new Intl.DateTimeFormat("ja-JP", { weekday: "short", timeZone: "Asia/Tokyo" });

function withWeekday(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  const wd = WEEKDAY.format(new Date(Date.UTC(y, m - 1, d)));
  return `${y}年${m}月${d}日（${wd}）`;
}

const ADMISSION_LABEL: Record<string, string> = { free: "無料", paid: "有料", unknown: "不明（公式ページで確認）" };
const STATUS_LABEL: Record<string, string> = { cancelled: "中止", postponed: "延期" };

export function buildSharePacket(e: EventWithVenue, base: string): string {
  const lines: string[] = [`【イベント紹介】${e.name}`];
  const dates = e.start_date === e.end_date ? withWeekday(e.start_date) : `${withWeekday(e.start_date)} 〜 ${withWeekday(e.end_date)}`;
  const time = e.start_time ? ` ${e.start_time}${e.end_time ? `〜${e.end_time}` : ""}` : "（開催時刻未確認。公式ページで確認）";
  lines.push(`日時: ${dates}${time}（日本時間）`);
  if (e.status !== "scheduled" && STATUS_LABEL[e.status]) lines.push(`状態: ${STATUS_LABEL[e.status]}`);
  const venue = [venueLabel(e), hallLabel(e)].filter(Boolean).join(" ");
  if (venue) lines.push(`会場: ${venue}`);
  if (e.v_address) lines.push(`住所: ${e.v_address}`);
  else if (e.attendance_mode === "online") lines.push("開催形態: オンライン");
  const genres = genreNames(e, 10);
  if (genres.length) lines.push(`ジャンル: ${genres.join("・")}`);
  lines.push(`入場: ${ADMISSION_LABEL[e.admission ?? "unknown"] ?? "不明（公式ページで確認）"}`);
  if (e.url) lines.push(`公式: ${e.url}`);
  if (e.ticket_url) lines.push(`チケット: ${e.ticket_url}`);
  else if (e.registration_url && e.registration_url !== e.url) lines.push(`申込: ${e.registration_url}`);
  lines.push(`詳細（ExpoGraph）: ${base}${eventPath(e.id)}`);
  lines.push(`カレンダー登録（iCal）: ${base}/v1/events/${e.id}.ics`);
  lines.push(`出典: ${e.source_url}（取得: ${e.fetched_at}）`);
  lines.push(`照合度: ${e.confidence}（確認できた情報源 ${e.source_count} 件）。照合度は日時・会場の読み取りの確からしさです。参加前に公式ページで確認してください。`);
  return lines.join("\n") + "\n";
}
