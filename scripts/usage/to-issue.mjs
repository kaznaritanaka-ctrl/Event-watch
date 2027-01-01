// 利用統計の週次まとめ: Analytics Engine（expograph_usage）の直近 7 日分を、経路（Web・TXT・REST・MCP・iCal）と
// 利用元の区分（AI・ブラウザ・スクリプト・クローラー・自前・判別不能）ごとに数え、1 つの Issue（ラベル usage-weekly）に毎週コメントで足す。
//   node scripts/usage/to-issue.mjs
// 必要な環境変数: GITHUB_TOKEN・GITHUB_REPOSITORY（Actions が渡す）、CLOUDFLARE_ACCOUNT_ID、
//   CF_ANALYTICS_TOKEN（Account Analytics: Read の権限を持つ Cloudflare のトークン）
// 公開リポジトリに載るので、検索キーワード・イベント ID・会場などの中身は載せない。数だけを載せる。
import { pathToFileURL } from "node:url";

export const CLASS_OF = {
  claude: "ai", chatgpt: "ai", cursor: "ai", vscode: "ai", other_ai: "ai",
  browser: "browser", script: "script", bot: "crawler", self: "self", other: "unknown",
};
const CLASS_LABEL = { ai: "AI", browser: "ブラウザ", script: "スクリプト", crawler: "クローラー", self: "自前の巡回・試験", unknown: "判別不能" };
const CHANNEL_LABEL = { web: "Web（HTML）", txt: "TXT・CSV", api: "REST", mcp: "MCP", ical: "iCal" };
const KIND_LABEL = {
  search: "検索", hit: "検索結果に出た催し", event_view: "催しの詳細", event_share: "共有用テキスト", calendar_add: "カレンダー登録対象（催し数）", calendar_request: "カレンダー取得（要求数）",
  ical_feed: "iCal 購読", mcp_tool: "MCP のツール呼び出し", page_view: "一覧ページ・llms.txt",
};

const n = (v) => Math.round(Number(v) || 0);
const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : "-");

/**
 * rows.byChannel: { channel, client, kind, n }、rows.search: { channel, total, zero }、rows.tools: { tool, n }、rows.pages: { page, n }
 * 数はサンプリングを戻した推定値（_sample_interval の合計）。
 */
export function buildUsageComment(rows, from, to) {
  const classes = Object.keys(CLASS_LABEL);
  const channels = Object.keys(CHANNEL_LABEL);
  // 催し単位の記録と MCP ツール内の処理は要求数に重ねて加えない。
  const req = {};
  for (const r of rows.byChannel ?? []) {
    if (r.kind === "hit" || r.kind === "calendar_add") continue;
    if (r.channel === "mcp" && r.kind !== "mcp_tool") continue;
    const cls = CLASS_OF[r.client] ?? "unknown";
    req[r.channel] ??= {};
    req[r.channel][cls] = (req[r.channel][cls] ?? 0) + n(r.n);
  }
  const lines = [`## ${from} 〜 ${to}`, "", "### 経路と利用元ごとの要求数", "", `| 経路 | ${classes.map((c) => CLASS_LABEL[c]).join(" | ")} | 合計 |`, `| --- | ${classes.map(() => "---").join(" | ")} | --- |`];
  let grand = 0;
  for (const ch of channels) {
    const row = req[ch] ?? {};
    const total = classes.reduce((s, c) => s + (row[c] ?? 0), 0);
    grand += total;
    lines.push(`| ${CHANNEL_LABEL[ch]} | ${classes.map((c) => row[c] ?? 0).join(" | ")} | ${total} |`);
  }
  lines.push("", `合計 ${grand} 件。`, "", "### 検索の結果が 0 件だった割合", "", "| 経路 | 検索 | 0 件 | 割合 |", "| --- | --- | --- | --- |");
  for (const r of rows.search ?? []) lines.push(`| ${CHANNEL_LABEL[r.channel] ?? r.channel} | ${n(r.total)} | ${n(r.zero)} | ${pct(n(r.zero), n(r.total))} |`);
  if (!(rows.search ?? []).length) lines.push("| - | 0 | 0 | - |");
  const kinds = {};
  for (const r of rows.byChannel ?? []) kinds[r.kind] = (kinds[r.kind] ?? 0) + n(r.n);
  lines.push("", "### 種類ごと", "", "| 種類 | 件数 |", "| --- | --- |");
  for (const [k, v] of Object.entries(kinds).sort((a, b) => b[1] - a[1])) lines.push(`| ${KIND_LABEL[k] ?? k} | ${v} |`);
  if ((rows.tools ?? []).length) {
    lines.push("", "### MCP のツール", "", "| ツール | 件数 |", "| --- | --- |");
    for (const r of rows.tools) lines.push(`| \`${String(r.tool).replace(/[|`<>@\r\n]/g, " ")}\` | ${n(r.n)} |`);
  }
  if ((rows.pages ?? []).length) {
    lines.push("", "### 一覧ページ・テキスト", "", "| ページ | 件数 |", "| --- | --- |");
    for (const r of rows.pages) lines.push(`| ${String(r.page).replace(/[|`<>@\r\n]/g, " ")} | ${n(r.n)} |`);
  }
  return lines.join("\n");
}

export const ISSUE_BODY = [
  "MCP はツール呼び出し単位、カレンダーの一括取得は1要求として集計します。要求単位の記録開始前のカレンダー登録は種類別のみに含みます。",
  "ExpoGraph の利用統計を、毎週月曜にこの Issue へコメントで足します（Actions の「Usage weekly」）。",
  "",
  "- 数は Cloudflare Workers Analytics Engine の記録（サンプリングを戻した推定値）。載せるのは数だけで、検索キーワード・イベント・会場などの中身は載せない。",
  "- 利用元の区分は User-Agent の大まかな種類から付ける。AI＝Claude・ChatGPT・Cursor・VS Code ほか AI エージェントを名乗るもの、クローラー＝bot・crawler など、自前＝ExpoGraph の巡回と試験、判別不能＝User-Agent が無いか当てはまらないもの。",
  "- 限界: 同じ人・同じエージェントの再利用は数えられない（端末の識別子を持たないため）。AI が自分の名を名乗らずに取りに来た分はスクリプトか判別不能に入る。要求の成否（エラーの割合）は今は記録していない。",
].join("\n");

async function aeSql(sql) {
  const account = process.env.CLOUDFLARE_ACCOUNT_ID;
  const token = process.env.CF_ANALYTICS_TOKEN;
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/analytics_engine/sql`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: sql });
  if (!res.ok) {
    const err = new Error(`Analytics Engine の SQL API が ${res.status} を返しました: ${(await res.text()).slice(0, 200)}`);
    err.status = res.status;
    throw err;
  }
  return (await res.json()).data ?? [];
}

async function main() {
  const repo = process.env.GITHUB_REPOSITORY;
  const gh = process.env.GITHUB_TOKEN;
  if (!repo || !gh) throw new Error("GITHUB_REPOSITORY と GITHUB_TOKEN が必要です");
  const since = "timestamp > NOW() - INTERVAL '7' DAY";
  let rows;
  try {
    rows = {
      byChannel: await aeSql(`SELECT blob2 AS channel, blob3 AS client, blob1 AS kind, SUM(_sample_interval) AS n FROM expograph_usage WHERE ${since} GROUP BY channel, client, kind`),
      search: await aeSql(`SELECT blob2 AS channel, SUM(_sample_interval) AS total, SUM(IF(double1 = 0, _sample_interval, 0)) AS zero FROM expograph_usage WHERE ${since} AND blob1 = 'search' GROUP BY channel ORDER BY total DESC`),
      tools: await aeSql(`SELECT blob9 AS tool, SUM(_sample_interval) AS n FROM expograph_usage WHERE ${since} AND blob1 = 'mcp_tool' GROUP BY tool ORDER BY n DESC`),
      pages: await aeSql(`SELECT blob9 AS page, SUM(_sample_interval) AS n FROM expograph_usage WHERE ${since} AND blob1 = 'page_view' GROUP BY page ORDER BY n DESC`),
    };
  } catch (e) {
    if (e.status === 401 || e.status === 403) {
      console.log(`::warning::${e.message}。CF_ANALYTICS_TOKEN に Account Analytics: Read の権限を持つトークンを入れてください`);
      return;
    }
    throw e;
  }
  const to = new Date().toISOString().slice(0, 10);
  const from = new Date(Date.now() - 7 * 86400_000).toISOString().slice(0, 10);
  const comment = buildUsageComment(rows, from, to);
  const headers = { Authorization: `Bearer ${gh}`, Accept: "application/vnd.github+json", "Content-Type": "application/json", "User-Agent": "expograph-usage" };
  if ((await fetch(`https://api.github.com/repos/${repo}/labels/usage-weekly`, { headers })).status === 404) {
    await fetch(`https://api.github.com/repos/${repo}/labels`, { method: "POST", headers, body: JSON.stringify({ name: "usage-weekly", color: "0e8a16", description: "利用統計の週次まとめ" }) });
  }
  const open = await (await fetch(`https://api.github.com/repos/${repo}/issues?labels=usage-weekly&state=open&per_page=1`, { headers })).json();
  let number = Array.isArray(open) && open[0] ? open[0].number : null;
  if (!number) {
    const res = await fetch(`https://api.github.com/repos/${repo}/issues`, { method: "POST", headers, body: JSON.stringify({ title: "利用統計（週次まとめ）", body: ISSUE_BODY, labels: ["usage-weekly"] }) });
    if (!res.ok) throw new Error(`Issue を作れませんでした（${res.status}）: ${await res.text()}`);
    number = (await res.json()).number;
  }
  const res = await fetch(`https://api.github.com/repos/${repo}/issues/${number}/comments`, { method: "POST", headers, body: JSON.stringify({ body: comment }) });
  if (!res.ok) throw new Error(`コメントを足せませんでした（${res.status}）: ${await res.text()}`);
  console.log(`コメント: #${number}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
