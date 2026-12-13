// デプロイ用: D1 データベースが無ければ作り、その ID を wrangler.jsonc の database_id に書き込む。
//   node scripts/ensure-d1.mjs <データベース名>
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const name = process.argv[2] ?? "expograph";
const wrangler = (...args) => execFileSync("npx", ["wrangler", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });

let db = JSON.parse(wrangler("d1", "list", "--json")).find((d) => d.name === name);
if (!db) {
  console.log(`D1 データベース ${name} を作ります`);
  wrangler("d1", "create", name);
  db = JSON.parse(wrangler("d1", "list", "--json")).find((d) => d.name === name);
}
if (!db?.uuid) throw new Error(`D1 データベース ${name} の ID が取れません`);
const path = new URL("../wrangler.jsonc", import.meta.url);
const conf = readFileSync(path, "utf8").replace(/"database_id":\s*"[^"]*"/, `"database_id": "${db.uuid}"`);
writeFileSync(path, conf);
console.log(`database_id = ${db.uuid}`);
