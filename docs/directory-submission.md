# ChatGPT と Claude のアプリ一覧に載せる手順

ExpoGraph の MCP サーバー（`https://event.ai-investment-research.net/mcp`、認証なし）を、ChatGPT のアプリ（プラグイン）一覧と Claude のコネクタ一覧に申請するための手順と、入力する文面をまとめる。要件は 2026-12-14 に各社の公式ドキュメントで確認した。

- OpenAI: [Submit and publish](https://developers.openai.com/apps-sdk/deploy/submission)、[MCP server review requirements](https://developers.openai.com/plugins/deploy/app-review)
- Anthropic: [Submit a connector](https://claude.com/docs/connectors/building/submission)、[Connector pre-submission checklist](https://claude.com/docs/connectors/building/review-criteria)

## リポジトリ側で用意したもの

| 必要なもの | URL・ファイル |
| --- | --- |
| プライバシーポリシー（日英） | https://event.ai-investment-research.net/privacy/ |
| 利用規約（日英） | https://event.ai-investment-research.net/terms/ |
| サポート（問い合わせ先） | https://event.ai-investment-research.net/support/ |
| 使い方のドキュメント | https://event.ai-investment-research.net/connect/ |
| アイコン | `public/icon-512.png`（角丸）、`public/icon-1024.png`（正方形） |
| ChatGPT 用の申請パッケージ | `distribution/chatgpt/`（`npm run package:chatgpt` で `distribution/expograph-chatgpt.zip` を作る） |
| OpenAI のドメイン確認 | `/.well-known/openai-apps-challenge`（リポジトリの Variables に `OPENAI_APPS_CHALLENGE` を入れると返す） |
| ツールの注記 | 全ツールに `title`・`readOnlyHint`・`destructiveHint`（書き込みのもの）・`openWorldHint` |

## 申請の前に試す（両方共通）

1. Claude: 設定 →「コネクタ」→「カスタムコネクタを追加」に `https://event.ai-investment-research.net/mcp` を入れ、このページの下の方にある「[テスト用の頼み方](#テスト用の頼み方)」を一通り試す（全 10 ツールを 1 回ずつ使う順になっている）。
2. ChatGPT: chatgpt.com/plugins の「＋」→「Add custom MCP server」に同じ URL を入れ、認証は「No authentication」。同じく一通り試す。
3. 申請画面で「全ツールを試した」ことの確認を求められる。

## Claude（コネクタ一覧）

有料プラン（Pro など）のアカウントで https://claude.ai/directory/manage を開き、「Submit new」→「MCP connector」。

1. **Connection**: `https://event.ai-investment-research.net/mcp`
2. **Tools**: 自動で読み込まれる。注記の不足の警告が出ないことを確かめる。
3. **Listing**
   - 名前: `ExpoGraph – Events in Japan`（2026-12-14 利用者が決定。海外の学会参加者・旅行者も対象、エンタメ系も含める想定）
   - 一言（200 字以内）: `Find events across Japan, from trade shows and academic conferences to tech meetups, and add them to your calendar.`
   - 説明（2,000 字以内）: 下の「説明文」を貼る
   - カテゴリ: Productivity など（選択肢から近いもの）
   - Documentation URL: `https://event.ai-investment-research.net/connect/`
   - Privacy policy URL: `https://event.ai-investment-research.net/privacy/`
   - Support contact: `https://event.ai-investment-research.net/support/`（メールアドレスを求められたら、公開してよいアドレスを入れる）
   - アイコン: `public/icon-512.png`
   - スラッグ: `expograph`（公開後は変えられない）
4. **Use cases**: 下の「主な使い方」。事前に必要なもの: なし（アカウント不要）。読み書き: 両方（検索は読み取り、ウォッチ作成と要望送信は書き込み）。
5. **Company**: 個人なら運営者名と、サイト `https://event.ai-investment-research.net/`、連絡先。
6. **Authentication**: 認証なし（No authentication）。
7. **Data handling**: API は自前（own API）。健康情報・スポンサー付きコンテンツは扱わない。
8. **Test & launch**: テスト用アカウントは不要（認証なし）と書き、「テスト用の頼み方」を貼る。
9. **Compliance**: 7 項目に同意。
10. 送信。結果は同じ画面で確認できる。

## ChatGPT（アプリ・プラグイン一覧）

1. https://platform.openai.com/ の組織設定で本人確認（個人名で出すなら Individual verification）を済ませる。EU データ保存の組織では申請できない。
2. 手元で `npm run package:chatgpt`（または受け取った `expograph-chatgpt.zip`）で ZIP を用意する。
3. https://platform.openai.com/plugins →「Upload new or existing plugin」→ 確認済みの Developer identity を選び、ZIP をアップロード。
4. 「MCPs」でサーバーにつなぎ、ドメイン確認の値が表示されたら、GitHub のリポジトリ → Settings → Secrets and variables → Actions →「Variables」に `OPENAI_APPS_CHALLENGE` として登録し、Deploy のワークフローを手動実行（Actions → Deploy → Run workflow）。`https://event.ai-investment-research.net/.well-known/openai-apps-challenge` にその値が出たら確認を進める。
5. 「Scan Tools」でツールを読み込み、注記が表示されることを確かめる。
6. 「Review information」に、下の「テスト用の頼み方」（成功 5 件・失敗 3 件）、動作の様子の動画 URL（画面録画を YouTube の限定公開などに置く）、リリースノートを入れる。認証なしなのでテスト用アカウントは不要。
7. 「Submit for review」→ ポリシーに同意。承認されたら「Publish plugin」。

公開する国は `plugin.json` の `publication.countries`（日本と、英語圏・アジアの主な国）。変えるなら書き換えて ZIP を作り直す。

## 説明文

ExpoGraph – Events in Japan helps residents, international conference attendees and travelers find events held across Japan. Coverage today centers on trade shows, academic conferences and tech community events, with the strongest coverage in the Kansai region (Osaka, Kyoto, Kobe) and major national exhibition centers.

- Search events by area, genre, dates and keywords (Japanese or English area and genre names work).
- See details for an event, including venue, dates, organizer, admission and a link to the official page.
- Create an iCal file for the events you choose, or a subscription URL that keeps adding new matching events to your calendar.
- Send corrections or requests for new venues to the operator.

Listings are collected automatically every day from official venue and organizer websites. Always confirm details on the official page before attending. Most event names are in Japanese. No account is required.

## 主な使い方

1. 地域・分野・時期から展示会や学会を探す（例: 来月の関西の製造業系の展示会）。
2. 気になったイベントの詳細と公式ページを確かめる。
3. 選んだイベントを iCal にしてカレンダーに入れる、または条件に合うイベントが自動で増える購読カレンダーを作る。

## テスト用の頼み方

成功するもの:

1. 「来月、関西で開かれる製造業系の展示会を教えて」→ `list_areas`・`list_genres`・`search_events` が呼ばれ、日付・会場・名称の一覧が返る。
2. 「1 件目の詳細を教えて」→ `get_event` で会期・会場・主催・公式ページの URL が返る。
3. 「そのイベントをカレンダーに入れたいので iCal にして」→ `get_ics` で `.ics` の URL か本文が返る。
4. 「大阪の AI・データ系のイベントが増えたら分かるように購読カレンダーを作って」→ `create_watch` で購読 URL が返る。
5. 「大阪府の展示会場を一覧にして」→ `find_venues` で会場の一覧が返る。
6. 「1 件目を友人に勧めたいので、紹介用の文面の材料をちょうだい」→ `get_share_packet` で日程・会場・公式ページ・出典・照合度の入った紹介用テキストが返る（理由は書かれていない）。
7. 「さっき作った購読で、何か変わったものはある？」→ `get_watch_changes` で変更の一覧（作った直後なら 0 件）が返る。
8. 「ExpoGraph に要望を送って: テストです。返信は不要です」→ 送る前に文面の確認を求められ、OK すると `send_feedback` で受付番号が返る（書き込み。送った文面は公開の GitHub Issue に転記されるので、個人情報は書かない）。

失敗・対象外のもの:

1. 「ニューヨークの展示会を探して」→ 日本国外は対象外なので、未知のエリアというエラーか 0 件が返り、架空のイベントは出さない。
2. 「2020 年の展示会を探して」→ 過去の催事は対象外で、該当なしと返る。
3. 「存在しない ID abc のイベントの詳細」→ `get_event` が「見つからない」旨のエラーを返す。

## 申請後

- どちらも、サーバーの URL（オリジン）は公開後に変えられない。
- ツールを増やしたり説明を変えたりしたら、ChatGPT は新しいバージョンとして再申請が要る。Claude はポータルで更新を確認する。
- 掲載したことを広く告知する前に、OpenAI は press@openai.com への連絡を求めている。
