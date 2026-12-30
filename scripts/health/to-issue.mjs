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

const REVIEW = {
  moved_other_site: "別のサイトへ移転した（自動では採らない）",
  moved_to_top: "トップページへ転送される（一覧が無くなった可能性）",
  moved_few_events: "移転先で催しが減った・前回と同じ催しが無い",
  gone: "ページが無い（404・410 が続き、代わりの一覧も見つからない）",
  gone_candidate: "ページが無い。代わりの一覧の候補あり（前回と同じ催しが無いので自動では採らない）",
  blocked: "サイトに拒否された（401・403・451）",
  long_outage: "一時的な失敗が 7 日以上続いている",
  zero_events: "取得はできるが 0 件（ページの作りが変わった疑い）",
};
const TEMPORARY = new Set(["temporary", "maintenance", "network"]);
const KIND_LABEL = { temporary: "サーバーの不調（5xx・429）", maintenance: "メンテナンス中の表示", network: "接続の失敗・時間切れ", gone: "ページが無い", blocked: "拒否", client_error: "その他の 4xx", other: "読み取りの失敗など" };

/**
 * rows: { id, name, url, health, failure_kind?, failure_since?, consecutive_failures?, review_reason?, review_detail?, review_since? }（health は JSON 文字列）。
 * extra.changes: この 1 週間に自動で変えた収集先 { source_id, old_url, new_url, reason, evidence, changed_at }
 * extra.drops: この 1 週間に件数が半分未満に減った回 { source_id, name, url, count, prev_count, checked_at }（最新の巡回で印が消えていても載せる）
 */
export function buildHealthIssue(rows, today, extra = {}) {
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
  const reviews = rows.filter((r) => r.review_reason);
  const failing = rows.filter((r) => r.failure_kind && !r.review_reason);
  const changes = extra.changes ?? [];
  const flaggedDrop = new Set(flagged.filter((f) => f.h.flags.includes("count_dropped")).map((f) => f.id));
  const drops = (extra.drops ?? []).filter((d) => !flaggedDrop.has(d.source_id));
  const lines = [
    `巡回中のソースのうち、取りこぼしの兆候・失敗・確認が要るものです（${today} 時点）。`,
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
  if (drops.length) {
    lines.push(`## この 1 週間に件数が半分未満に減った回（${drops.length} 件、最新の巡回では印が消えているもの）`, "", "| ソース | 件数 | 確認日 |", "| --- | --- | --- |");
    for (const d of drops) lines.push(`| \`${md(d.source_id)}\` [${md(d.name)}](${md(d.url)}) | ${d.count}（前回 ${d.prev_count}） | ${md(String(d.checked_at).slice(0, 10))} |`);
    lines.push("");
  }
  if (reviews.length) {
    lines.push(`## 確認が要るソース（${reviews.length} 件）`, "", "| ソース | 理由 | 材料 | いつから |", "| --- | --- | --- | --- |");
    for (const r of reviews) lines.push(`| \`${md(r.id)}\` [${md(r.name)}](${md(r.url)}) | ${md(REVIEW[r.review_reason] ?? r.review_reason)} | ${md(r.review_detail)} | ${md(String(r.review_since ?? "").slice(0, 10))} |`);
    lines.push("");
  }
  if (failing.length) {
    const temp = failing.filter((r) => TEMPORARY.has(r.failure_kind));
    const other = failing.filter((r) => !TEMPORARY.has(r.failure_kind));
    for (const [label, list] of [["一時的な失敗（読み直しを続けている）", temp], ["失敗が続いている（まだ確認待ちには回していない）", other]]) {
      if (!list.length) continue;
      lines.push(`## ${label}（${list.length} 件）`, "", "| ソース | 種類 | 連続 | いつから |", "| --- | --- | --- | --- |");
      for (const r of list) lines.push(`| \`${md(r.id)}\` [${md(r.name)}](${md(r.url)}) | ${md(KIND_LABEL[r.failure_kind] ?? r.failure_kind)} | ${Number(r.consecutive_failures ?? 0)} 回 | ${md(String(r.failure_since ?? "").slice(0, 10))} |`);
      lines.push("");
    }
  }
  if (changes.length) {
    lines.push(`## この 1 週間に自動で変えた収集先（${changes.length} 件）`, "", "| ソース | 前 | 後 | 理由 | 材料 |", "| --- | --- | --- | --- | --- |");
    for (const c of changes) lines.push(`| \`${md(c.source_id)}\` | ${md(c.old_url)} | ${md(c.new_url)} | ${c.reason === "redirect" ? "移転（301・308）" : "404 のあと同じサイトで見つけた"} | ${md(c.evidence)} |`);
    lines.push("");
  }
  const count = flagged.length + drops.length + reviews.length + failing.length + changes.length;
  if (!count) lines.push("兆候のあるソースはありません。");
  return { title: "取りこぼしの兆候（週次まとめ）", body: lines.join("\n"), count };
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
  const rows = d1(
    "SELECT id, name, url, health, failure_kind, failure_since, consecutive_failures, review_reason, review_detail, review_since FROM sources WHERE status = 'active' AND (health IS NOT NULL OR failure_kind IS NOT NULL OR review_reason IS NOT NULL) ORDER BY priority, id",
  );
  const weekAgo = new Date(Date.now() - 7 * 86400_000).toISOString();
  const changes = d1(`SELECT source_id, old_url, new_url, reason, evidence, changed_at FROM source_url_changes WHERE applied = 1 AND changed_at >= '${weekAgo}' ORDER BY changed_at`);
  // 件数の急減の印は次の巡回で消えるので、この 1 週間の巡回の記録から拾う（ソースごとに最新の 1 回）
  const drops = d1(
    `SELECT r.source_id, s.name, s.url, json_extract(r.health, '$.count') AS count, json_extract(r.health, '$.prev_count') AS prev_count, r.started_at AS checked_at FROM crawl_runs r JOIN sources s ON s.id = r.source_id WHERE s.status = 'active' AND r.started_at >= '${weekAgo}' AND r.health LIKE '%count_dropped%' AND r.started_at = (SELECT MAX(r2.started_at) FROM crawl_runs r2 WHERE r2.source_id = r.source_id AND r2.health LIKE '%count_dropped%') ORDER BY r.source_id`,
  );
  const issue = buildHealthIssue(rows, new Date().toISOString().slice(0, 10), { changes, drops });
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
