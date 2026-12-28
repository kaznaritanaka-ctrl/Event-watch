// 抽出器の共通出力。抽出器はページの事実だけを返し、会場・主催者の解決や分類は正規化の段で行う。
export interface RawEvent {
  name: string;
  /** 日付の原文（start が無い場合に解析する） */
  dateText?: string;
  start?: string; // YYYY-MM-DD
  end?: string;
  startTime?: string | null;
  endTime?: string | null;
  url?: string;
  venueName?: string;
  address?: string;
  lat?: number;
  lng?: number;
  hall?: string;
  organizerName?: string;
  /** カテゴリ表示など、分類の手がかり */
  hints?: string[];
  externalId?: string;
  /** 出典のページ（1 件ごとに別のページから読むソース用。無ければソースの URL） */
  sourceUrl?: string;
  attendanceMode?: "offline" | "online" | "mixed";
  status?: "scheduled" | "cancelled" | "postponed";
  admission?: "free" | "paid" | "registration" | "invitation" | "unknown";
  /** 一覧の 1 件の地の文（題名・会期以外の説明を含む）。「土日のみ」「休館日」など開催日の条件を見るためだけに使う */
  scheduleNote?: string;
  /** 抽出器の名前（jsonld / ics / rss / doorkeeper / connpass / atc-api / studio-api / gcal-api / html:table / html:blocks / aggregator:jsonld） */
  extractor: string;
}

export interface ExtractContext {
  url: string;
  /** 年を補うときの基準日 */
  refDate: string;
}
