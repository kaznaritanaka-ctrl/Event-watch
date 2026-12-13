export interface Env {
  DB: D1Database;
  /** 公開 URL（末尾のスラッシュなし） */
  PUBLIC_BASE_URL: string;
  /** クローラーの User-Agent に入れる連絡先 */
  CONTACT_URL: string;
  /** 1 回の Cron で処理するソース数の上限 */
  SOURCES_PER_RUN?: string;
  /** connpass API v2 のキー（任意） */
  CONNPASS_API_KEY?: string;
  /** 管理用エンドポイント（手動巡回）のトークン（任意。未設定なら管理用エンドポイントは無効） */
  ADMIN_TOKEN?: string;
}
