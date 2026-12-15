// 要望の自動処理: D1 から未処理（status = 'new'）の要望を読み、.feedback/input.json に書く。
//   node scripts/feedback/fetch.mjs [件数]
// 送信元のハッシュや User-Agent は渡さない（処理に要らない情報は Claude に見せない）。
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";

const limit = Math.max(1, Math.min(20, Number(process.argv[2] ?? 10) || 10));
const sql = `SELECT id, kind, message, event_id, url, via, created_at FROM feedback WHERE status = 'new' ORDER BY created_at LIMIT ${limit}`;
const out = execFileSync("npx", ["wrangler", "d1", "execute", "expograph", "--remote", "--json", "--command", sql], {
  encoding: "utf8",
  stdio: ["ignore", "pipe", "inherit"],
});
const items = JSON.parse(out)?.[0]?.results ?? [];
mkdirSync(".feedback", { recursive: true });
writeFileSync(".feedback/input.json", JSON.stringify(items, null, 2));
console.log(`未処理の要望: ${items.length} 件`);
if (process.env.GITHUB_OUTPUT) writeFileSync(process.env.GITHUB_OUTPUT, `count=${items.length}\n`, { flag: "a" });
