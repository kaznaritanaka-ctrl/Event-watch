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
  /** 申込・購入（schema.org の offers や公式 API など、ページが構造化して示すときだけ） */
  offers?: RawOffers;
  /** 抽出器の名前（jsonld / ics / rss / doorkeeper / connpass / atc-api / studio-api / gcal-api / html:table / html:blocks / aggregator:jsonld） */
  extractor: string;
}

/** 申込・購入の情報。購入するエージェントへ渡す（ExpoGraph は申し込み・購入はしない） */
export interface RawOffers {
  /** チケットの購入先 */
  ticketUrl?: string;
  /** 事前申込・来場登録の受付先（無料の登録制など） */
  registrationUrl?: string;
  priceMin?: number;
  priceMax?: number;
  /** ISO 4217（JPY など） */
  currency?: string;
  /** available: 受付中、limited: 残りわずか、sold_out: 満席・完売、presale: 受付前、ended: 受付終了 */
  availability?: "available" | "limited" | "sold_out" | "presale" | "ended";
  /** 販売・受付の期間（YYYY-MM-DD） */
  salesStart?: string;
  salesEnd?: string;
}

export interface ExtractContext {
  url: string;
  /** 年を補うときの基準日 */
  refDate: string;
}
