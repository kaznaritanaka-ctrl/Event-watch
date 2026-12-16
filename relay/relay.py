#!/usr/bin/env python3
"""ExpoGraph の中継取得スクリプト（NAS など日本国内の常時稼働する端末で動かす）。

海外から接続できない会場サイト（インテックス大阪など）を国内から取得して、ExpoGraph に送る。
取得する URL は ExpoGraph が決める（/relay/plan）。このスクリプトは言われたページだけを取りに行く。

環境変数
  RELAY_TOKEN     … ExpoGraph の中継トークン（GitHub の Secrets に入れたものと同じ値）。必須
  EXPOGRAPH_URL   … 既定 https://event.ai-investment-research.net
  INTERVAL_HOURS  … ExpoGraph に聞きに行く間隔（時間）。既定 1。取得するのは時期が来たソース（通常 1 日 1 回）と、設定を変えたソースだけ。0 なら 1 回だけ実行して終わる
標準ライブラリだけで動く（Python 3.8 以上）。
"""
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

BASE = os.environ.get("EXPOGRAPH_URL", "https://event.ai-investment-research.net").rstrip("/")
TOKEN = os.environ.get("RELAY_TOKEN", "")
INTERVAL_HOURS = float(os.environ.get("INTERVAL_HOURS", "1"))
UA = "Mozilla/5.0 (compatible; ExpoGraphBot/0.1; +https://github.com/kaznaritanaka-ctrl/event-watch)"
# 同じサイトへの間隔（秒）
WAIT = 3


def log(*a):
    print(time.strftime("%Y-%m-%d %H:%M:%S"), *a, flush=True)


class SameOriginRedirectHandler(urllib.request.HTTPRedirectHandler):
    """リダイレクトは同じオリジン（スキーム＋ホスト＋ポート）のときだけたどる。

    別オリジンへの転送を許すと、取得先サイトの転送で NAS の内側や別サイトへ
    取りに行くことになり、付けている Authorization ヘッダーも渡ってしまう。
    """

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        old = urllib.parse.urlsplit(req.full_url)
        new = urllib.parse.urlsplit(newurl)
        if (old.scheme, old.netloc) != (new.scheme, new.netloc):
            return None
        return super().redirect_request(req, fp, code, msg, headers, newurl)


opener = urllib.request.build_opener(SameOriginRedirectHandler())


def api(path, body=None):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(BASE + path, data=data, method="POST" if data else "GET")
    req.add_header("Authorization", "Bearer " + TOKEN)
    req.add_header("User-Agent", "ExpoGraphRelay/0.1")
    if data:
        req.add_header("Content-Type", "application/json")
    with opener.open(req, timeout=120) as r:
        return json.loads(r.read().decode("utf-8"))


def decode(raw, content_type):
    m = re.search(r"charset=[\"']?([\w-]+)", content_type or "", re.I)
    charset = m.group(1) if m else None
    if not charset:
        head = raw[:4096].decode("latin-1")
        m = re.search(r"<meta[^>]+charset=[\"']?([\w-]+)", head, re.I)
        charset = m.group(1) if m else "utf-8"
    try:
        return raw.decode(charset, errors="replace")
    except LookupError:
        return raw.decode("utf-8", errors="replace")


def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "text/html,*/*;q=0.8", "Accept-Language": "ja,en;q=0.5"})
    try:
        with opener.open(req, timeout=30) as r:
            # 送る URL は要求した URL のままにする（ExpoGraph 側は計画した URL をキーに
            # ページを取り出すため）。別オリジンへのリダイレクトはハンドラが止めるので、
            # 取れた内容が別サイトのものになることはない
            return {"url": url, "status": r.status, "body": decode(r.read(3_000_000), r.headers.get("Content-Type"))}
    except urllib.error.HTTPError as e:
        return {"url": url, "status": e.code, "body": ""}


def run_once():
    plan = api("/relay/plan")["items"]
    log(f"取得するソース: {len(plan)} 件")
    for item in plan:
        pages = []
        for url in item["robots"] + item["urls"]:
            try:
                pages.append(fetch(url))
                log(f"  {item['source_id']} {url} -> HTTP {pages[-1]['status']}")
            except Exception as e:  # 接続できなかったページは 502 として送る（ExpoGraph 側の last_error に残す）
                log(f"  {item['source_id']} {url} -> 失敗 {e}")
                if not url.endswith("/robots.txt"):
                    pages.append({"url": url, "status": 502, "body": ""})
            time.sleep(WAIT)
        if not any(p["status"] == 200 and not p["url"].endswith("/robots.txt") for p in pages):
            # 取れなかったことも送る。送らないと ExpoGraph からは失敗が見えず、毎時同じ取得を繰り返す
            log(f"  {item['source_id']}: 取得できたページが無い（失敗として送る）")
        try:
            r = api("/relay/ingest", {"source_id": item["source_id"], "pages": pages})
            log(f"  {item['source_id']}: {r.get('outcome')} 抽出 {r.get('extracted')} 件 {r.get('message') or ''}")
        except urllib.error.HTTPError as e:
            log(f"  {item['source_id']}: 送信失敗 HTTP {e.code} {e.read()[:300]!r}")


def main():
    if not TOKEN:
        # すぐ終了すると Docker が再起動を繰り返すので、理由をログに残して待つ
        log("RELAY_TOKEN が未設定です。Compose の environment に値を入れてから再起動してください")
        while True:
            time.sleep(3600)
    while True:
        try:
            run_once()
        except Exception as e:
            log("失敗:", e)
        if INTERVAL_HOURS <= 0:
            return
        time.sleep(INTERVAL_HOURS * 3600)


if __name__ == "__main__":
    main()
