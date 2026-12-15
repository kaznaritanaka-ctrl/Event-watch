// 要望の自動処理: Claude が書いた .feedback/result.json を検証し、
//   - PR 本文（.feedback/pr-body.md）
//   - D1 の状態を更新する SQL（.feedback/update.sql）
// を作る。PR の URL は引数で受け取る（PR を作らなかったときは空）。
//   node scripts/feedback/apply.mjs <PR の URL または空> <テストの結果 ok|fail|none>
import { readFileSync, writeFileSync } from "node:fs";

const prUrl = process.argv[2] ?? "";
const tests = process.argv[3] ?? "none";
const input = JSON.parse(readFileSync(".feedback/input.json", "utf8"));
const known = new Map(input.map((f) => [f.id, f]));

let raw;
try {
  raw = JSON.parse(readFileSync(".feedback/result.json", "utf8"));
} catch {
  raw = { items: [] };
}
const DECISIONS = new Set(["change", "hold", "reject"]);
const clip = (s, n) => String(s ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, n);
const items = [];
for (const r of Array.isArray(raw?.items) ? raw.items : []) {
  if (!known.has(r?.id) || !DECISIONS.has(r?.decision)) continue; // 知らない ID や不正な判定は無視する
  if (items.some((x) => x.id === r.id)) continue;
  items.push({ id: r.id, kind: known.get(r.id).kind, decision: r.decision, summary: clip(r.summary, 200), reason: clip(r.reason, 300) });
}
// 判定が付かなかった要望は保留にする（翌日以降に人が見る）
for (const f of input) {
  if (!items.some((x) => x.id === f.id)) items.push({ id: f.id, kind: f.kind, decision: "hold", summary: "", reason: "自動処理で判定が付かなかった" });
}
// 変更を含む判定なのに PR が無い（差分なし・テスト前に失敗など）ときは保留に回す
if (!prUrl) for (const x of items) if (x.decision === "change") { x.decision = "hold"; x.reason = `変更を試みたが PR にならなかった。${x.reason}`; }

const label = { change: "対応", hold: "保留（人の判断待ち）", reject: "見送り" };
const md = (s) => s.replace(/[|<>]/g, " ");
const lines = [];
lines.push("利用者からの要望（ExpoGraph の `send_feedback` / `POST /v1/feedback`）を Claude が自動で処理した結果です。");
lines.push("**内容を確認して、問題なければマージしてください。この PR は自動マージしません。**");
lines.push("");
lines.push(`テスト（typecheck と npm test）: ${tests === "ok" ? "通過" : tests === "fail" ? "**失敗**（下書きの PR にしています）" : "未実行"}`);
lines.push("");
lines.push("| 要望 ID | 種類 | 判定 | 要約 | 理由・対応 |");
lines.push("|---|---|---|---|---|");
for (const x of items) lines.push(`| \`${x.id}\` | ${x.kind} | ${label[x.decision]} | ${md(x.summary)} | ${md(x.reason)} |`);
lines.push("");
lines.push("要望の原文は公開リポジトリに載せず、D1 の `feedback` 表にだけ残しています。保留・見送りは `/admin/feedback?status=hold` / `?status=rejected` で見られます。");
writeFileSync(".feedback/pr-body.md", lines.join("\n") + "\n");

const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
const status = { change: "accepted", hold: "hold", reject: "rejected" };
const now = new Date().toISOString();
const sql = items.map((x) => {
  const resolution = x.decision === "change" ? `${prUrl} ${x.reason}`.trim() : x.reason;
  return `UPDATE feedback SET status = ${q(status[x.decision])}, resolution = ${q(resolution.slice(0, 500))}, resolved_at = ${q(now)} WHERE id = ${q(x.id)} AND status = 'new';`;
});
writeFileSync(".feedback/update.sql", sql.join("\n") + "\n");
const n = (d) => items.filter((x) => x.decision === d).length;
console.log(`対応 ${n("change")} 件・保留 ${n("hold")} 件・見送り ${n("reject")} 件`);
