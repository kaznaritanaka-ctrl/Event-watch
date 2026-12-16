# 中継取得（NAS から会場サイトを読む）

インテックス大阪のように、海外からの接続に応答しない会場サイトを、日本国内で常時動いている端末（NAS など）が取得して ExpoGraph に送る仕組みです。

- 取りに行く URL は ExpoGraph が決めます（`GET /relay/plan`）。スクリプトは言われたページと robots.txt だけを、3 秒以上の間隔を空けて 1 日 1 回取得します。
- 受け取ったページは、通常の巡回と同じ処理（robots.txt の判定・抽出・保存）を通ります（`POST /relay/ingest`）。ソースのサイト以外のページは受け取りません。
- どちらも `Authorization: Bearer <RELAY_TOKEN>` が必要です。

## 準備（1 回だけ）

1. 長いランダムな文字列を 1 つ作る（パスワードマネージャーの生成機能や `openssl rand -hex 32` など）。これが `RELAY_TOKEN` です。
2. GitHub のリポジトリの Settings → Secrets and variables → Actions に、名前 `RELAY_TOKEN` で登録する。
3. Actions の「Deploy」を Run workflow で実行する（Worker にトークンが設定される）。

## TerraMaster（TOS 7）での動かし方

1. File Manager で `docker/expograph-relay` フォルダを作り、このフォルダの `relay.py` と `docker-compose.yml` を置く。
2. 同じフォルダに `.env` というファイルを作り、`RELAY_TOKEN=<手順 1 の文字列>` の 1 行を書く（`.env.example` が見本）。
3. Docker Manager → Compose（プロジェクト）→ 作成で、パスに手順 1 のフォルダを指定して起動する。
4. コンテナのログに次のような行が出れば動いています。

```
取得するソース: 1 件
  s-intex-osaka https://www.intex-osaka.com/ -> HTTP 200
  s-intex-osaka: ok 抽出 12 件
```

起動すると ExpoGraph に「取得してほしいページ」を聞き、その後は 1 時間ごとに聞き直します。実際に会場サイトを取得するのは時期が来たとき（通常 1 日 1 回）と、ExpoGraph 側で読み取りの設定を変えたときだけです。コンテナは NAS の再起動後も自動で立ち上がります（`restart: unless-stopped`）。

### Docker を使わない場合（タスクスケジューラー）

NAS に Python 3 が入っていれば、タスクスケジューラーで 1 日 1 回、次のコマンドを実行しても同じです。

```
RELAY_TOKEN=<トークン> INTERVAL_HOURS=0 python3 /Volume1/docker/expograph-relay/relay.py
```

## 中継するソースを増やすとき

`data/sources.json` のソースの `config` に `"fetchVia": "relay"` を付けます。Cron はそのソースを取りに行かなくなり、`/relay/plan` に載ります。最初に受信したページの骨組みは `GET /v1/sources/<ソースID>/relay-outline` で見られます（保存したページの生データが読めるため、`Authorization: Bearer <RELAY_TOKEN>` が必要です）。それを見て `config.calendar` を決めます。
