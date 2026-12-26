// LLM 抽出の試作を測る。test/fixtures/llm/cases.json の各ページを Workers AI に読ませ、正解と突き合わせて
// JSON の成功・取りこぼし・終了日の正しさ・時間・消費 Neurons を出す。
//
//   CF_ACCOUNT_ID=… CF_AI_TOKEN=… npx tsx scripts/llm-proto/run.ts [--models a,b] [--out results.json]
//   npx tsx scripts/llm-proto/run.ts --dry-run   # トークン無しで、正解をそのまま返すつもりで採点の流れだけ確かめる
//
// トークンは Workers AI の読み書き（Workers AI - Read / Workers AI - Edit）だけを持つものを使う。値はログに出さない。
import { readFileSync, writeFileSync } from "node:fs";
import { buildMessages, EVENT_SCHEMA, NEURONS_PER_M, neuronsFor, parseModelJson, trimPageText, validateEvents } from "../../src/ingest/llm/extract";
import { scoreEvents, type GoldEvent } from "../../src/ingest/llm/score";

interface Case {
  id: string;
  venueName: string;
  sourceUrl: string;
  refDate: string;
  text: string;
  gold: string;
}

const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const dryRun = args.includes("--dry-run");
const models = (opt("--models") ?? Object.keys(NEURONS_PER_M).filter((m) => !m.includes("70b")).join(",")).split(",");
const outPath = opt("--out");
const dir = new URL("../../test/fixtures/llm/", import.meta.url);
const cases = (JSON.parse(readFileSync(new URL("cases.json", dir), "utf8")) as { cases: Case[] }).cases;

const account = process.env.CF_ACCOUNT_ID;
const token = process.env.CF_AI_TOKEN;
if (!dryRun && (!account || !token)) {
  console.error("CF_ACCOUNT_ID と CF_AI_TOKEN が要ります（トークン無しで流れを確かめるなら --dry-run）");
  process.exit(1);
}

/** Workers AI の返事から本文と使ったトークン数を取り出す。古い形（result.response）と OpenAI 互換の形（result.choices）の両方 */
function readResult(body: any): { content: unknown; inputTokens?: number; outputTokens?: number } {
  const r = body?.result ?? {};
  const content = r.response ?? r.choices?.[0]?.message?.content ?? null;
  const u = r.usage ?? {};
  return { content, inputTokens: u.prompt_tokens, outputTokens: u.completion_tokens };
}

async function callModel(model: string, messages: { role: string; content: string }[]): Promise<{ status: number; body: any; ms: number }> {
  const req: Record<string, unknown> = { messages, max_tokens: 6000, temperature: 0 };
  // JSON Mode に対応するモデルだけ形を渡す（対応外のモデルは指示文で JSON を求める）
  if (NEURONS_PER_M[model]?.jsonMode) req.response_format = { type: "json_schema", json_schema: EVENT_SCHEMA };
  const t0 = Date.now();
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${model}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(req),
  });
  const body = await res.json().catch(() => null);
  return { status: res.status, body, ms: Date.now() - t0 };
}

const results: unknown[] = [];
for (const c of cases) {
  const text = readFileSync(new URL(c.text, dir), "utf8");
  const gold = JSON.parse(readFileSync(new URL(c.gold, dir), "utf8")) as GoldEvent[];
  const messages = buildMessages(text, { refDate: c.refDate, venueName: c.venueName });
  const promptChars = messages.reduce((n, m) => n + m.content.length, 0);
  console.log(`\n===== ${c.id}（正解 ${gold.length} 件、入力 ${promptChars} 文字、一覧部分 ${trimPageText(text).length} 文字）`);
  for (const model of dryRun ? ["dry-run"] : models) {
    let content: unknown;
    let ms = 0;
    let status = 200;
    let inputTokens: number | undefined;
    let outputTokens: number | undefined;
    let error: string | undefined;
    if (dryRun) {
      content = JSON.stringify({ events: gold.map((g) => ({ ...g, date_text: (g as any).date_text ?? "" })) });
    } else {
      try {
        const r = await callModel(model, messages);
        ({ status, ms } = r);
        ({ content, inputTokens, outputTokens } = readResult(r.body));
        if (!r.body?.success) error = JSON.stringify(r.body?.errors ?? r.body).slice(0, 300);
      } catch (e) {
        error = (e as Error).message;
      }
    }
    const parsed = parseModelJson(content);
    const v = validateEvents(parsed, { refDate: c.refDate, sourceUrl: c.sourceUrl });
    const s = scoreEvents(v.events, gold);
    // トークン数が返らないモデルは、日本語 1 文字 ≒ 1 トークンとして見積もる（目安）
    const inTok = inputTokens ?? promptChars;
    const outTok = outputTokens ?? (typeof content === "string" ? content.length : JSON.stringify(content ?? "").length);
    const neurons = dryRun ? 0 : neuronsFor(model, inTok, outTok);
    const row = {
      case: c.id,
      model,
      status,
      error,
      json_ok: parsed !== null,
      accepted: v.events.length,
      rejected: v.rejected.length,
      recall: +s.recall.toFixed(3),
      precision: +s.precision.toFixed(3),
      start_correct: `${s.startCorrect}/${s.matched}`,
      end_correct: `${s.endCorrect}/${s.matched}`,
      end_dropped: s.endDropped,
      ms,
      input_tokens: inTok,
      output_tokens: outTok,
      tokens_estimated: inputTokens === undefined,
      neurons: neurons === null ? null : +neurons.toFixed(1),
      missing: s.missing,
      extra: s.extra,
      wrong_dates: s.wrongDates,
      rejected_reasons: v.rejected.map((r) => r.reason),
    };
    results.push(row);
    console.log(
      `${model}: HTTP ${status}${error ? ` エラー ${error}` : ""} | JSON ${row.json_ok ? "○" : "×"} | 採用 ${row.accepted}・不採用 ${row.rejected} | 再現率 ${row.recall}・適合率 ${row.precision} | 開始日 ${row.start_correct}・終了日 ${row.end_correct}（終了日の取りこぼし ${row.end_dropped}） | ${ms} ms | ${inTok}+${outTok} トークン${row.tokens_estimated ? "（見積もり）" : ""} | ${row.neurons ?? "?"} Neurons`,
    );
    for (const m of s.missing) console.log(`  抜け: ${m}`);
    for (const x of s.extra) console.log(`  余分: ${x}`);
    for (const w of s.wrongDates) console.log(`  日付違い: ${w.name} 正解 ${w.gold} 出力 ${w.got}`);
  }
}
if (outPath) writeFileSync(outPath, JSON.stringify(results, null, 2));
