export interface Env {
  DB: D1Database;
  /** 公開 URL（末尾のスラッシュなし） */
  PUBLIC_BASE_URL: string;
  /** クローラーの User-Agent に入れる連絡先 */
  CONTACT_URL: string;
  /** 1 回の Cron で処理するソース数の上限 */
  SOURCES_PER_RUN?: string;
  /** 1 回の Cron で使うサブリクエストの枠（既定 200。src/ingest/crawl.ts の crawlBudget） */
  CRAWL_BUDGET?: string;
  /** connpass API v2 のキー（任意） */
  CONNPASS_API_KEY?: string;
  /** Doorkeeper API の Public API Access トークン（任意。未設定なら Doorkeeper のソースは取得しない） */
  DOORKEEPER_TOKEN?: string;
  /** Google カレンダー API のキー（任意。Calendar API だけに制限したもの。未設定なら kind "gcal" のソースは取得しない） */
  GOOGLE_CALENDAR_API_KEY?: string;
  /** 管理用エンドポイント（手動巡回）のトークン（任意。未設定なら管理用エンドポイントは無効） */
  ADMIN_TOKEN?: string;
  /** 中継取得（/relay/plan・/relay/ingest）のトークン。未設定なら中継の受け口は無効 */
  RELAY_TOKEN?: string;
  /** 利用統計（Workers Analytics Engine。未設定なら記録しない） */
  USAGE?: AnalyticsEngineDataset;
  /** Browser Rendering（JavaScript で一覧を描く会場だけに使う。src/ingest/render.ts） */
  BROWSER?: Fetcher;
  /** 利用統計を /admin/usage で読むための Cloudflare アカウント ID と API トークン（Account Analytics: Read）。任意 */
  CF_ACCOUNT_ID?: string;
  CF_ANALYTICS_TOKEN?: string;
  /** ChatGPT（OpenAI Apps）のドメイン確認の値（任意。/.well-known/openai-apps-challenge で返す） */
  OPENAI_APPS_CHALLENGE?: string;
}
