// プライバシーポリシー（/privacy/）。何を記録し、何を記録しないか。
import { SITE_NAME, head, siteHeader, siteFooter } from "./common";

export function renderPrivacyPage(base: string): string {
  const url = `${base}/privacy/`;
  return `<!doctype html>
<html lang="ja"><head>${head({ title: `プライバシーポリシー | ${SITE_NAME}`, description: "ExpoGraph が記録する情報と記録しない情報。", url, image: `${base}/og.png` }, base)}</head><body>
${siteHeader(base)}
<main class="wrap">
<h1 style="font-size:1.3rem">プライバシーポリシー</h1>
<p>${SITE_NAME} は、アカウントの登録なしで使えます。個人を特定できる情報は集めません。</p>

<h2>利用統計</h2>
<p>サービスの改善と、どの展示会・学会に関心が集まっているかを知るために、個人を特定しない形で利用状況を集計しています。記録するのは、検索の条件（キーワード・ジャンル・地域など）、取得・閲覧・カレンダー登録されたイベント、使われた経路（ウェブ・API・MCP・iCal）、アクセス元の大まかな種類（「ブラウザ」「AI エージェント」など）だけです。</p>
<p>IP アドレス、User-Agent の原文、Cookie などの端末の識別子は記録しません。検索キーワードに含まれるメールアドレス・URL・電話番号のような数字の並びは伏せてから記録します。</p>
<p>集計した統計（例: よく検索されたキーワードや、関心を集めたイベントの順位）は、個人や個々の利用者が分からない形に限り、公開したり第三者に提供したりすることがあります。</p>

<h2>要望の送信</h2>
<p>AI エージェントから送られた要望（掲載の追加・訂正など）は、内容と送信経路を保存します。連投を防ぐため、送信元は日ごとに変わる値から作ったハッシュでだけ扱い、IP アドレスそのものは保存しません。</p>

<h2>ブラウザに保存するもの</h2>
<p>一覧ページで「この条件を保存」をオンにしたときだけ、絞り込みの条件をお使いのブラウザ（localStorage）に保存します。この内容はサーバーに送られません。「保存した条件を消す」で削除できます。Cookie は使いません。</p>

<h2>外部サービス</h2>
<p>配信と統計の記録には Cloudflare を使っています。Cloudflare は、配信の過程で通信の情報を処理します。</p>

<p class="muted">2026 年 12 月 14 日 制定</p>
</main>
${siteFooter(base)}
</body></html>`;
}
