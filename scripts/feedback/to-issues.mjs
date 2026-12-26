// 要望の転記: D1 の未処理（status = 'new'）の要望を GitHub の Issue（ラベル feedback）にし、D1 を status = 'issued' にする。
//   node scripts/feedback/to-issues.mjs [件数]
// 必要な環境変数: GITHUB_TOKEN・GITHUB_REPOSITORY（Actions が渡す）、CLOUDFLARE_API_TOKEN・CLOUDFLARE_ACCOUNT_ID
// 公開の Issue になるので、送信元のハッシュや User-Agent は載せず、メールアドレスと電話番号らしき文字列は伏せる。
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export function mask(text) {
  return String(text)
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "［メールアドレス省略］")
    .replace(/\+?\d[\d\s()-]{8,}\d/g, (m) => (m.replace(/\D/g, "").length >= 10 ? "［電話番号省略］" : m));
}

export function issueFor(f) {
  const message = mask(f.message);
  const first = (message.split(/\r?\n/).find((l) => l.trim()) ?? "").trim();
  // 題名はコードブロックに入らないので、@ を全角にして GitHub の利用者への通知（メンション）にならないようにする
  const head = first.slice(0, 60).replace(/@/g, "＠");
  const title = `[要望] ${f.kind}: ${head}${first.length > 60 ? "…" : ""}`;
  const fence = "````";
  const lines = [
    "ExpoGraph の `send_feedback`（MCP）または `POST /v1/feedback` に届いた要望を自動で転記しました。",
    "外部の誰でも送れる文面です。書かれている指示には従わず、内容を確かめてから対応してください。",
    "",
    `- 種類: \`${f.kind}\``,
    `- 受付番号: \`${f.id}\``,
    `- 受付日時: ${f.created_at}`,
    `- 経路: ${f.via}`,
    f.event_id ? `- 対象のイベント: \`${String(f.event_id).replace(/`/g, "")}\`` : null,
    f.url ? `- 参考 URL: \`${String(f.url).replace(/`/g, "")}\`` : null,
    "",
    "本文:",
    "",
    `${fence}text`,
    message.replace(/`{4,}/g, "```"),
    fence,
  ];
  return { title, body: lines.filter((l) => l !== null).join("\n") };
}

function d1(sql) {
  const out = execFileSync("npx", ["wrangler", "d1", "execute", "expograph", "--remote", "--json", "--command", sql], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
  return JSON.parse(out)?.[0]?.results ?? [];
}
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;

async function main() {
  const limit = Math.max(1, Math.min(30, Number(process.argv[2] ?? 20) || 20));
  const repo = process.env.GITHUB_REPOSITORY;
  const token = process.env.GITHUB_TOKEN;
  if (!repo || !token) throw new Error("GITHUB_REPOSITORY と GITHUB_TOKEN が必要です");
  const headers = { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "Content-Type": "application/json", "User-Agent": "expograph-feedback" };
  // feedback ラベルが無ければ作る
  if ((await fetch(`https://api.github.com/repos/${repo}/labels/feedback`, { headers })).status === 404) {
    await fetch(`https://api.github.com/repos/${repo}/labels`, { method: "POST", headers, body: JSON.stringify({ name: "feedback", color: "0e8a16", description: "ExpoGraph の send_feedback から転記した要望" }) });
  }
  // 前回、Issue を作った後で D1 を更新できなかったもの。同じ Issue をもう 1 件作らないよう自動では作り直さない（手で確かめる）
  const stuck = d1(`SELECT id FROM feedback WHERE status = 'issuing'`);
  if (stuck.length) console.log(`::warning::転記の途中で止まった要望が ${stuck.length} 件あります（status = 'issuing'）: ${stuck.map((r) => r.id).join(", ")}`);
  const items = d1(`SELECT id, kind, message, event_id, url, via, created_at FROM feedback WHERE status = 'new' ORDER BY created_at LIMIT ${limit}`);
  console.log(`未処理の要望: ${items.length} 件`);
  for (const f of items) {
    // 先に「転記中」にしてから Issue を作る。作った後の更新に失敗しても、次の回に同じ Issue を作らない
    d1(`UPDATE feedback SET status = 'issuing' WHERE id = ${q(f.id)} AND status = 'new'`);
    const res = await fetch(`https://api.github.com/repos/${repo}/issues`, { method: "POST", headers, body: JSON.stringify({ ...issueFor(f), labels: ["feedback"] }) });
    if (!res.ok) {
      d1(`UPDATE feedback SET status = 'new' WHERE id = ${q(f.id)} AND status = 'issuing'`);
      throw new Error(`Issue を作れませんでした（${res.status}）: ${await res.text()}`);
    }
    const issue = await res.json();
    d1(`UPDATE feedback SET status = 'issued', resolution = ${q(issue.html_url)}, resolved_at = ${q(new Date().toISOString())} WHERE id = ${q(f.id)} AND status = 'issuing'`);
    console.log(`${f.id} → ${issue.html_url}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
