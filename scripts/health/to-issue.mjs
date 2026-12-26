// 取りこぼしの兆候の週次まとめ: D1 の sources.health に兆候のある巡回中のソースを、1 つの Issue（ラベル source-health）にまとめる。
// 開いている Issue があれば本文を書き換え、無ければ作る。兆候が 0 件なら、開いている Issue に「0 件」と書くだけで新しくは作らない。
//   node scripts/health/to-issue.mjs
// 必要な環境変数: GITHUB_TOKEN・GITHUB_REPOSITORY（Actions が渡す）、CLOUDFLARE_API_TOKEN・CLOUDFLARE_ACCOUNT_ID
// 載せるのはソースの ID・名前・URL と数字だけ（どれも data/sources.json と GET /v1/sources で公開しているもの）。
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const LABELS = {
  page_capped: "ページ送りの上限で止めたが続きがあった",
  horizon_short: "月別ページの最後の月まで催しが届かない",
  mostly_held: "これからの催しの半分以上が保留で非公開",
  count_dropped: "件数が前回の半分未満に減った",
};
const md = (s) => String(s ?? "").replace(/[|`<>@\r\n]/g, " ").trim();

/** rows: { id, name, url, health }（health は JSON 文字列）。兆候のあるものだけを種類ごとの表にする */
export function buildHealthIssue(rows, today) {
  const flagged = [];
  for (const r of rows) {
    let h;
    try {
      h = JSON.parse(r.health ?? "null");
    } catch {
      h = null;
    }
    if (h && Array.isArray(h.flags) && h.flags.length) flagged.push({ ...r, h });
  }
  const lines = [
    `巡回中のソースのうち、最新の巡回で取りこぼしの兆候があったものです（${today} 時点、${flagged.length} 件）。`,
    "兆候は不具合とは限りません。会場のページを開いて、載っている催しが取れているかを確かめてください。週に 1 回、この本文を書き換えます。",
    "",
  ];
  for (const [flag, label] of Object.entries(LABELS)) {
    const hit = flagged.filter((f) => f.h.flags.includes(flag));
    if (!hit.length) continue;
    lines.push(`## ${label}（${hit.length} 件）`, "", "| ソース | 件数 | 最も先の日付 | 保留 / これから | 確認日 |", "| --- | --- | --- | --- | --- |");
    for (const f of hit) {
      const h = f.h;
      const count = h.prev_count !== null && h.prev_count !== undefined ? `${h.count}（前回 ${h.prev_count}）` : String(h.count);
      const furthest = h.expected_until ? `${h.furthest_date ?? "なし"}（${h.expected_until} まで読む設定）` : (h.furthest_date ?? "なし");
      lines.push(`| \`${md(f.id)}\` [${md(f.name)}](${md(f.url)}) | ${count} | ${furthest} | ${h.held} / ${h.upcoming} | ${md(String(h.checked_at).slice(0, 10))} |`);
    }
    lines.push("");
  }
  if (!flagged.length) lines.push("兆候のあるソースはありません。");
  return { title: "取りこぼしの兆候（週次まとめ）", body: lines.join("\n"), count: flagged.length };
}

function d1(sql) {
  const out = execFileSync("npx", ["wrangler", "d1", "execute", "expograph", "--remote", "--json", "--command", sql], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
  return JSON.parse(out)?.[0]?.results ?? [];
}

async function main() {
  const repo = process.env.GITHUB_REPOSITORY;
  const token = process.env.GITHUB_TOKEN;
  if (!repo || !token) throw new Error("GITHUB_REPOSITORY と GITHUB_TOKEN が必要です");
  const headers = { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "Content-Type": "application/json", "User-Agent": "expograph-health" };
  if ((await fetch(`https://api.github.com/repos/${repo}/labels/source-health`, { headers })).status === 404) {
    await fetch(`https://api.github.com/repos/${repo}/labels`, { method: "POST", headers, body: JSON.stringify({ name: "source-health", color: "d93f0b", description: "巡回の取りこぼしの兆候の週次まとめ" }) });
  }
  const rows = d1("SELECT id, name, url, health FROM sources WHERE status = 'active' AND health IS NOT NULL ORDER BY priority, id");
  const issue = buildHealthIssue(rows, new Date().toISOString().slice(0, 10));
  console.log(`兆候のあるソース: ${issue.count} 件`);
  const open = await (await fetch(`https://api.github.com/repos/${repo}/issues?labels=source-health&state=open&per_page=1`, { headers })).json();
  if (Array.isArray(open) && open[0]) {
    const res = await fetch(`https://api.github.com/repos/${repo}/issues/${open[0].number}`, { method: "PATCH", headers, body: JSON.stringify({ title: issue.title, body: issue.body }) });
    if (!res.ok) throw new Error(`Issue を更新できませんでした（${res.status}）: ${await res.text()}`);
    console.log(`更新: ${open[0].html_url}`);
  } else if (issue.count > 0) {
    const res = await fetch(`https://api.github.com/repos/${repo}/issues`, { method: "POST", headers, body: JSON.stringify({ title: issue.title, body: issue.body, labels: ["source-health"] }) });
    if (!res.ok) throw new Error(`Issue を作れませんでした（${res.status}）: ${await res.text()}`);
    console.log(`作成: ${(await res.json()).html_url}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
