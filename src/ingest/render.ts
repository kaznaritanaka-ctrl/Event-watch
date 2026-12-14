// JavaScript で一覧を描くページを、Cloudflare Browser Rendering（ヘッドレス Chrome）で描画してから読む。
// 使うのは config.render が true のソースだけ。無料枠（1 日 10 分）に収めるため、
// 1 回の Cron で描画するソースは 1 件まで（crawl.ts）、巡回は 1 日 1 回（frequency_hours: 24）にする。
import puppeteer, { type Browser } from "@cloudflare/puppeteer";

export interface Renderer {
  render(url: string, userAgent: string, waitFor?: string): Promise<{ status: number; html: string }>;
  close(): Promise<void>;
}

/** 1 ページの描画にかける上限。超えたらその時点の DOM を読む */
const NAV_TIMEOUT_MS = 25_000;
/** 描画後、一覧の読み込みを待つ時間 */
const SETTLE_MS = 1_500;

export function browserRenderer(binding: Fetcher): Renderer {
  let browser: Browser | null = null;
  return {
    async render(url, userAgent, waitFor) {
      browser ??= await puppeteer.launch(binding);
      const page = await browser.newPage();
      try {
        await page.setUserAgent(userAgent);
        await page.setExtraHTTPHeaders({ "Accept-Language": "ja,en;q=0.5" });
        // 画像・動画・フォントは読まない（描画時間と相手のサーバーの負担を減らす）
        await page.setRequestInterception(true);
        page.on("request", (req) => {
          if (["image", "media", "font"].includes(req.resourceType())) req.abort();
          else req.continue();
        });
        let status = 0;
        try {
          const res = await page.goto(url, { waitUntil: "networkidle2", timeout: NAV_TIMEOUT_MS });
          status = res?.status() ?? 0;
        } catch (e) {
          // 時間切れでも、描けた分は読む
          if (!/timeout/i.test((e as Error).message)) throw e;
          status = 200;
        }
        // 一覧が後から読み込まれるページは、催事の要素が現れるまで待つ（config.renderWaitFor）
        if (waitFor) await page.waitForSelector(waitFor, { timeout: 10_000 }).catch(() => {});
        else await new Promise((r) => setTimeout(r, SETTLE_MS));
        return { status, html: await page.content() };
      } finally {
        await page.close().catch(() => {});
      }
    },
    async close() {
      if (browser) await browser.close().catch(() => {});
      browser = null;
    },
  };
}
