// プライバシーポリシー（/privacy/）・利用規約（/terms/）・サポート（/support/）。
// ChatGPT（Apps）と Claude（コネクタ一覧）への掲載申請で URL を求められるので、英語の要約も付ける。
import { SITE_NAME, head, siteHeader, siteFooter } from "./common";

export const ISSUES_URL = "https://github.com/kaznaritanaka-ctrl/event-watch/issues";
const ENACTED = "2026 年 12 月 14 日 制定";
const CSS = `h2{font-size:1.05rem;margin-top:28px}main section[lang=en]{border-top:1px solid var(--line);margin-top:36px}`;

function page(base: string, path: string, title: string, description: string, body: string): string {
  const url = `${base}${path}`;
  return `<!doctype html>
<html lang="ja"><head>${head({ title: `${title} | ${SITE_NAME}`, description, url, image: `${base}/og.png` }, base, CSS)}</head><body>
${siteHeader(base)}
<main class="wrap">
<h1 style="font-size:1.3rem">${title}</h1>
${body}
</main>
${siteFooter(base)}
</body></html>`;
}

export function renderPrivacyPage(base: string): string {
  return page(
    base,
    "/privacy/",
    "プライバシーポリシー",
    "ExpoGraph が記録する情報と記録しない情報。",
    `<p>${SITE_NAME}（以下「本サービス」）は、ウェブ・REST API・MCP サーバー・iCal で、公開されている展示会・学会の情報を提供します。アカウントの登録なしで使え、氏名・メールアドレスなど個人を特定できる情報は集めません。</p>

<h2>AI アシスタント（ChatGPT・Claude など）から使うとき</h2>
<p>本サービスが受け取るのは、AI アシスタントが本サービスのツールを呼ぶときに送る引数（検索の条件、イベント ID、要望の文面など）だけです。会話の内容、AI アシスタントのアカウント情報、メモリ、ファイルなどは受け取らず、求めることもありません。</p>

<h2>利用統計</h2>
<p>サービスの改善と、どの展示会・学会に関心が集まっているかを知るために、個人を特定しない形で利用状況を集計しています。記録するのは、検索の条件（キーワード・ジャンル・地域など）、取得・閲覧・カレンダー登録されたイベント、使われた経路（ウェブ・API・MCP・iCal）、アクセス元の大まかな種類（「ブラウザ」「AI エージェント」など）だけです。</p>
<p>IP アドレス、User-Agent の原文、Cookie などの端末の識別子は記録しません。検索キーワードに含まれるメールアドレス・URL・電話番号のような数字の並びは伏せてから記録します。</p>
<p>集計した統計（例: よく検索されたキーワードや、関心を集めたイベントの順位）は、個人や個々の利用者が分からない形に限り、公開したり第三者に提供したりすることがあります。</p>

<h2>要望の送信</h2>
<p>AI エージェントや API から送られた要望（掲載の追加・訂正など）は、内容・送信経路・User-Agent の先頭 120 文字を保存します。連投を防ぐため、送信元は日ごとに変わる値から作ったハッシュでだけ扱い、IP アドレスそのものは保存しません。要望の文面（メールアドレスや電話番号らしき部分は伏せたもの）は、対応のために本サービスの GitHub リポジトリで公開の Issue として掲載します。要望の文面に個人情報を書かないでください。</p>

<h2>ウォッチ（保存した検索条件）</h2>
<p>ウォッチを作ると、検索条件・表示名と、購読 URL に使う秘密の値（トークン）をサーバーに保存します。トークンを知っている人だけがその購読カレンダーを読めます。</p>

<h2>ブラウザに保存するもの</h2>
<p>一覧ページで「この条件を保存」をオンにしたときだけ、絞り込みの条件をお使いのブラウザ（localStorage）に保存します。この内容はサーバーに送られません。「保存した条件を消す」で削除できます。Cookie は使いません。</p>

<h2>外部サービスと第三者への提供</h2>
<p>配信・データベース・統計の記録には Cloudflare（Cloudflare, Inc.）を使っています。Cloudflare は配信の過程で IP アドレスなどの通信の情報を処理し、障害調査用のログを短期間（最長 7 日程度）保持します。これ以外の第三者に、個人に結び付く情報を提供・販売することはありません。法令に基づく開示を求められた場合はこの限りではありません。</p>

<h2>保存期間</h2>
<ul>
<li>利用統計: 記録から約 3 か月（Cloudflare Workers Analytics Engine の保持期間）。それより前の分は、個人や個々の利用者が分からない集計値としてだけ残すことがあります。</li>
<li>要望: 対応が済んでから 1 年以内に削除します。</li>
<li>ウォッチ: 削除の依頼があるまで保存します。</li>
</ul>

<h2>お問い合わせ・削除の依頼</h2>
<p>このポリシーへの質問や、要望・ウォッチの削除の依頼は、<a href="${base}/support/">サポートのページ</a>の窓口へお寄せください。</p>

<h2>改定</h2>
<p>内容を変えるときはこのページを更新し、日付を改めます。</p>
<p class="muted">${ENACTED}</p>

<section lang="en">
<h2>Privacy Policy (English summary)</h2>
<p>${SITE_NAME} provides public information about trade shows and academic conferences in Japan through a website, a REST API, an MCP server and iCal feeds. No account is required and we do not collect names, email addresses or other personally identifying information.</p>
<ul>
<li><b>AI assistants:</b> when ChatGPT, Claude or another assistant calls our tools, we receive only the tool arguments (search filters, event IDs, feedback text). We do not receive or request conversation content, account data, memory or files.</li>
<li><b>Usage statistics:</b> we record anonymous usage (search filters and keywords, events retrieved or added to calendars, channel such as web/API/MCP/iCal, and a coarse client type such as "browser" or "AI agent"). We do not record IP addresses, raw User-Agent strings, cookies or device identifiers. Emails, URLs and long digit sequences in keywords are masked. Aggregated statistics that cannot identify any person or user may be published or shared.</li>
<li><b>Feedback:</b> stored with its channel and the first 120 characters of the User-Agent. Senders are handled only through a daily-rotating salted hash for rate limiting; IP addresses are not stored. The feedback text (with anything that looks like an email address or phone number masked) is posted as a public issue in our GitHub repository so it can be handled; do not include personal data.</li>
<li><b>Watches (saved searches):</b> we store the filters, the display name and a secret token used in the subscription URL.</li>
<li><b>Browser storage:</b> saved list filters stay in your browser's localStorage and are never sent to us. No cookies are used.</li>
<li><b>Third parties:</b> hosting, database and analytics run on Cloudflare, which processes network data such as IP addresses and keeps operational logs for a few days (up to about 7 days). We do not sell or share personal data with other third parties, except where required by law.</li>
<li><b>Retention:</b> usage statistics about 3 months (aggregates may be kept); feedback deleted within one year after it is resolved; watches kept until deletion is requested.</li>
<li><b>Contact:</b> see <a href="${base}/support/">Support</a>.</li>
</ul>
<p class="muted">Effective December 14, 2026.</p>
</section>`,
  );
}

export function renderTermsPage(base: string): string {
  return page(
    base,
    "/terms/",
    "利用規約",
    "ExpoGraph の利用条件。",
    `<p>${SITE_NAME}（以下「本サービス」）のウェブサイト・REST API・MCP サーバー・iCal 配信を使う方は、次の条件に同意したものとみなします。</p>

<h2>1. サービスの内容</h2>
<p>本サービスは、展示会場・主催者などが公開している催事の情報を自動で集め、検索・カレンダー登録できる形で無料で提供します。登録は要りません。</p>

<h2>2. 情報の正確さ</h2>
<p>掲載情報は各会場・主催者の公開ページから機械的に集めたもので、誤り・遅れ・抜けがありえます。日時・場所・参加条件などは、必ず各イベントの公式ページ（一次情報）で確かめてください。本サービスの情報を使ったことで生じた損害について、運営者は故意または重大な過失がある場合を除き責任を負いません。</p>

<h2>3. 使い方の決まり</h2>
<ul>
<li>個人・商用を問わず、本サービスの API・MCP・iCal を使ってかまいません。</li>
<li>サーバーに過度な負荷をかける使い方（短時間の大量の要求など）はしないでください。必要に応じて利用を制限することがあります。</li>
<li>要望の送信機能に、他人の個人情報、違法な内容、宣伝目的の文面を送らないでください。</li>
<li>掲載情報を再配布するときは、出典として本サービスと各イベントの公式ページを示してください。</li>
</ul>

<h2>4. 掲載の訂正・停止</h2>
<p>主催者・会場の方で掲載の訂正や停止を希望される場合は、<a href="${base}/support/">サポートのページ</a>の窓口からご連絡ください。</p>

<h2>5. 変更・停止</h2>
<p>本サービスの内容やこの規約は、予告なく変更・停止することがあります。変更後も使い続けた場合は、変更に同意したものとみなします。</p>

<h2>6. 個人情報</h2>
<p>情報の扱いは<a href="${base}/privacy/">プライバシーポリシー</a>のとおりです。</p>

<h2>7. 準拠法</h2>
<p>この規約は日本法に従って解釈します。</p>
<p class="muted">${ENACTED}</p>

<section lang="en">
<h2>Terms of Service (English summary)</h2>
<ul>
<li>${SITE_NAME} is a free service that aggregates publicly announced trade shows and academic conferences in Japan and offers them through a website, REST API, MCP server and iCal feeds. No registration is required.</li>
<li>Listings are collected automatically and may be wrong, late or incomplete. Always confirm details on each event's official page. The operator is not liable for damages arising from use of the information, except in cases of intent or gross negligence.</li>
<li>Personal and commercial use is allowed. Do not place excessive load on the service; access may be limited. Do not submit other people's personal data, unlawful content or advertising through the feedback feature. When redistributing listings, credit ${SITE_NAME} and the official event pages.</li>
<li>Organizers and venues can request corrections or removal via <a href="${base}/support/">Support</a>.</li>
<li>The service and these terms may change or end without notice. These terms are governed by the laws of Japan. Personal data is handled as described in the <a href="${base}/privacy/">Privacy Policy</a>.</li>
</ul>
<p class="muted">Effective December 14, 2026.</p>
</section>`,
  );
}

export function renderSupportPage(base: string): string {
  return page(
    base,
    "/support/",
    "サポート",
    "ExpoGraph の使い方と問い合わせ先。",
    `<h2>使い方</h2>
<p>AI エージェント（ChatGPT・Claude など）からつなぐ方法は <a href="${base}/connect/">AI エージェントにつなぐ</a>、API は <a href="${base}/openapi.json">OpenAPI</a> と <a href="${base}/llms.txt">llms.txt</a> にまとめています。</p>

<h2>問い合わせ・不具合の報告</h2>
<ul>
<li><a href="${ISSUES_URL}">GitHub の Issue</a> に書いてください（GitHub のアカウントが要ります）。</li>
<li>つないだ AI エージェントに「ExpoGraph に要望を送って」と頼むと、MCP の <code>send_feedback</code> で送れます。個別の返信はありません。</li>
</ul>

<h2>掲載の訂正・停止（主催者・会場の方へ）</h2>
<p>イベントのページの URL と、直したい点を上のどちらかでお知らせください。確認のうえ反映します。</p>

<h2>削除の依頼</h2>
<p>送った要望や作ったウォッチの削除は、要望の受付番号またはウォッチ ID を添えて上の窓口へ。ウォッチのトークン（秘密の値）は書かないでください。</p>

<section lang="en">
<h2>Support (English)</h2>
<p>Setup for AI assistants: <a href="${base}/connect/">Connect</a>. API: <a href="${base}/openapi.json">OpenAPI</a>, <a href="${base}/llms.txt">llms.txt</a>. Questions, bug reports, correction or removal requests: <a href="${ISSUES_URL}">GitHub Issues</a>, or ask your connected assistant to send feedback through the <code>send_feedback</code> tool.</p>
</section>`,
  );
}
