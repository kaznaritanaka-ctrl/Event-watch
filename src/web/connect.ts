// AI エージェントにつなぐ手順のページ（/connect/）。どのエージェントにも貼れる 1 文を先頭に置き、主なクライアントごとの設定を続ける。
import { h, SITE_NAME, head, siteHeader, siteFooter } from "./common";

/** どのエージェントにも貼れる最短の文 */
export function connectPrompt(base: string): string {
  return `ExpoGraph（全国の技術系の展示会・学会カレンダー）を使えるようにして。MCP サーバーは ${base}/mcp （認証なし、Streamable HTTP）。MCP を追加できないなら ${base}/llms.txt を読んで REST API を使って。つないだら、来月の関西の技術系イベントを 5 件教えて。`;
}

/** 要望をエージェント経由で送るときの例文 */
export function feedbackPrompt(): string {
  return `ExpoGraph に要望を送って: 「（ここに要望。例: 〇〇会館のイベントも載せてほしい／このイベントの日付が違う）」`;
}

interface Snippet {
  title: string;
  note: string;
  code: string;
}

function snippets(base: string): Snippet[] {
  const mcp = `${base}/mcp`;
  return [
    { title: "Claude Code", note: "ターミナルで実行します。", code: `claude mcp add --transport http expograph ${mcp}` },
    {
      title: "Claude（claude.ai・デスクトップ版）",
      note: "設定の「コネクタ」から「カスタムコネクタを追加」を選び、名前と URL を入れます。",
      code: `名前: ExpoGraph\nURL: ${mcp}`,
    },
    { title: "Cursor", note: "~/.cursor/mcp.json（プロジェクトごとなら .cursor/mcp.json）に書きます。", code: JSON.stringify({ mcpServers: { expograph: { url: mcp } } }, null, 2) },
    { title: "VS Code", note: "ターミナルで実行します。", code: `code --add-mcp '${JSON.stringify({ name: "expograph", type: "http", url: mcp })}'` },
    {
      title: "ChatGPT",
      note: "chatgpt.com/plugins の「＋」から「Add custom MCP server」を選び、名前と URL を入れて、認証は「No authentication」にします（プランや組織の設定によっては使えません）。",
      code: `名前: ExpoGraph\nURL: ${mcp}`,
    },
    { title: "その他の MCP クライアント", note: "カスタムコネクタや MCP サーバーを追加する画面に URL を入れます。認証は要りません。", code: mcp },
  ];
}

const COPY_CSS = `
.copy{position:relative;margin:8px 0 18px}
.copy pre{margin:0;padding:12px 14px;padding-right:84px;background:#f6f7f9;border:1px solid var(--line);border-radius:10px;white-space:pre-wrap;word-break:break-all;font-size:.85rem;line-height:1.6}
.copy button{position:absolute;top:8px;right:8px;font:inherit;font-size:.8rem;padding:4px 10px;border:1px solid var(--line);border-radius:8px;background:#fff;cursor:pointer}
.copy.big pre{font-size:.95rem;background:#fffbe8;border-color:#f0d878}
h2{font-size:1.05rem;margin-top:28px}h3{font-size:.95rem;margin:16px 0 0}
`;

const COPY_SCRIPT = `<script>
for (const b of document.querySelectorAll(".copy button")) {
  b.addEventListener("click", async () => {
    const t = b.parentElement.querySelector("pre").textContent;
    try { await navigator.clipboard.writeText(t); b.textContent = "コピーしました"; } catch { b.textContent = "選択してコピーしてください"; }
    setTimeout(() => (b.textContent = "コピー"), 1800);
  });
}
</script>`;

function copyBlock(code: string, big = false): string {
  return `<div class="copy${big ? " big" : ""}"><pre>${h(code)}</pre><button type="button">コピー</button></div>`;
}

export function renderConnectPage(base: string): string {
  const url = `${base}/connect/`;
  return `<!doctype html>
<html lang="ja"><head>${head({ title: `AI エージェントにつなぐ | ${SITE_NAME}`, description: "ExpoGraph を Claude・ChatGPT・Cursor などの AI エージェントから使うための設定。貼るだけの 1 文と、クライアントごとの手順。", url, image: `${base}/og.png` }, base, COPY_CSS)}</head><body>
${siteHeader(base)}
<main class="wrap">
<h1 style="font-size:1.3rem">AI エージェントにつなぐ</h1>
<p>ExpoGraph は、AI エージェントから全国の技術系の展示会・学会を探して、カレンダーに入れるためのデータです。いちばん早いのは、次の文をエージェントにそのまま貼ることです。</p>
${copyBlock(connectPrompt(base), true)}
<p class="muted">MCP を自分で追加できないエージェントでも、ウェブを読めれば llms.txt と REST API で使えます。</p>

<h2>クライアントごとの設定</h2>
${snippets(base)
  .map((s) => `<h3>${h(s.title)}</h3><p class="muted" style="margin:4px 0">${h(s.note)}</p>${copyBlock(s.code)}`)
  .join("\n")}

<h2>つないだ後の頼み方の例</h2>
<ul>
<li>来月、大阪で製造業系の展示会はある？ 良さそうなものをカレンダーに入れて</li>
<li>京都の情報系の学会を、これから 3 か月分まとめて iCal にして</li>
<li>関西の AI・データ系のイベントが新しく載ったら分かるように、購読カレンダーを作って</li>
</ul>

<h2>要望・訂正もエージェントから</h2>
<p>「この会場も載せてほしい」「日付が違う」「掲載をやめてほしい」といった要望は、つないだエージェントに頼めば送れます（MCP の <code>send_feedback</code>）。</p>
${copyBlock(feedbackPrompt())}
<p class="muted">MCP を使わない場合は <code>POST ${h(base)}/v1/feedback</code> に JSON（<code>{"kind":"add_venue","message":"…"}</code>）を送ってください。氏名や連絡先などの個人情報は書かないでください。</p>
</main>
${siteFooter(base)}
${COPY_SCRIPT}
</body></html>`;
}

