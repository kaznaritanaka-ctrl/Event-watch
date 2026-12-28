# 出展者リレーションと流通側の軸の設計（#37・#30）

2026-12-29。文書だけで、実装はしていない。#30 の論点のうち実装済みのものを整理し、残る「出展者リレーション」（#37）のスキーマを決める。

## #30 のいま（2026-12-29 時点）

| #30 の項目 | 状態 |
| --- | --- |
| `platform` を aggregator と分ける | 済み。`SOURCE_CATEGORIES` に `platform` があり、`/v1/sources` でも別に数える |
| connpass・Doorkeeper の取得 | 済み（公式 API）。申込先と満席かどうかは PR #160 で渡す |
| プラットフォームだけの催しの照合度 | 済み。上限 `PLATFORM_ONLY_CONFIDENCE_CAP` を付けて公開する |
| プラットフォームと主催者を独立した照合と数えるか | 済み。片方が platform で、もう片方が organizer か platform なら独立と数えない（`isIndependent`） |
| 会場未定の保留プール | 済み。府県が決まらない催しは保留し、会場が分かった時点で公開に回る |
| 学会の年間予定の収穫 | 進行中。学会は #36 で順に足している（PR #157 まで） |
| 集約サイト | 進行中（#124）。JETRO J-messe は 2026-03-31 にサービスを終えた（本人が共有した展示会ニュースの記事で確認）ので、許可の申請は要らなくなった。国内の展示会の一覧は、会場・主催者・観光公式サイトから直接集める方針を続ける |
| プレスリリースと出展者の逆引き | 未着手。この文書の残り（#37） |

## 出展者リレーション（#37）

### 何を記録するか

「企業 X が催し Y に出展する」は、その企業自身の発表が一次情報になる。催しの日時・会場の裏取りにはしないが、出展の事実としては出典つきで残せる。カレンダーの羅列との違いになる「グラフ」の部分。

記録するのは事実だけにする: 誰が・どの催しに・どの立場で（出展・協賛・登壇）・小間番号（分かれば）・告知した URL と日時。紹介文や製品の説明は転載しない。

### スキーマ（案）

企業の台帳は既存の `organizers` を使う。`org_type`（company など）と `corporate_number`（法人番号）がすでにあり、主催者と出展者が同じ会社であることも多い。別の表を作ると同じ会社が二重になる。

```sql
-- 出展・協賛・登壇の関係。1 行 = 1 つの告知で確認できた 1 つの関係
CREATE TABLE event_participations (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL,                 -- events.id（統合で消えた ID は event_versions の merged_from でたどる）
  organizer_id TEXT NOT NULL,             -- organizers.id（企業・団体の台帳）
  role TEXT NOT NULL,                     -- exhibitor | sponsor | speaker
  booth TEXT,                             -- 小間番号（告知にあれば）
  source_url TEXT NOT NULL,               -- 出展告知の URL（企業のニュースリリース、主催者の出展者一覧など）
  source_kind TEXT NOT NULL,              -- company_news | press_release | exhibitor_list
  announced_at TEXT,                      -- 告知の日付（ページにあれば）
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  withdrawn_at TEXT,                      -- 出展者一覧から消えた・出展取りやめの告知
  confidence REAL NOT NULL,               -- 企業名と催しの対応づけの確からしさ（日時・会場の照合度とは別）
  UNIQUE (event_id, organizer_id, role, source_url)
);
CREATE INDEX idx_participations_event ON event_participations(event_id);
CREATE INDEX idx_participations_org ON event_participations(organizer_id);
```

決めたこと:
- **出典ごとに 1 行**: 同じ出展を企業のリリースと主催者の出展者一覧の両方で見たら 2 行。出典の数がそのまま確からしさの材料になり、片方が消えたときも分かる。
- **`confidence` は対応づけの確からしさ**: リリースの「〇〇展に出展します」から催しを特定するのは名寄せなので、催しの照合度とは別に持つ。会期と会場名が文中にあり既存の催しと一致すれば高く、名前だけなら低くする。低いものは公開しない。
- **催しの照合度は上げない**: #30 のとおり、出展告知は日時・会場の裏取りにしない。
- **主催者の出展者一覧を優先**: 主催者が出展者一覧を構造化して出しているなら（JSON・表）、それが一番確か。企業のリリースは一覧が無い催しの補完。
- **取り下げ**: 出展者一覧から消えたら `withdrawn_at` を入れる。行は消さない（変更履歴と同じ考え方）。

### 取得の順番（案）

1. 主催者の出展者一覧（構造化されているものだけ）。対象は近畿の大きな展示会から。利用条件を先に確かめる。
2. PR TIMES などのプレスリリース。RSS や公式の配信条件を確かめてから。題名に催し名と「出展」があるものだけを候補にし、催しの名寄せは既存の `normalizeName` と会期で行う。
3. 企業のニュースリリース（個別のサイト）。数が多いので、出展者一覧に出てくる企業から順に。

### 出し方（決まっていないこと）

- 公開 API・MCP に出すか、出すならいつか（#30 の未決定事項。本人の判断）。
- 出す場合の形の案: `GET /v1/events/{id}` に `participants`（企業名・立場・小間・出典 URL）、`GET /v1/organizers/{id}/events` で企業から催しを逆引き。
- 個人名は記録しない（登壇は企業・団体の名義のときだけ）。

### 測るもの

#30 の測定指標のうち、出展者リレーションに効くもの:
- 出展者一覧がある催しの割合と、そこから取れた出展者の数
- リリースから催しを特定できた割合（低い確からしさで止めた数も）
- 誤った対応づけが後から分かった数
