/** HttpStatusError（crawl.ts）の形。循環して読み込まないよう、ここでは形だけを持つ */
export interface HttpStatusErrorLike {
  status: number;
  retryAfterSec?: number;
}
