// llms.txt の多言語版（英語・韓国語・中国語繁体字・中国語簡体字）。
// 日本語版（llms.ts）と同じ構成にし、案内の内容が言語間でずれないようにする。
// 翻訳は機械的に作成したものなので、表現の正確さより「使い方・条件・注意」が伝わることを優先している。

export function llmsTxtEn(base: string): string {
  return `# ExpoGraph

> A public dataset of technology trade shows, academic conferences and tech events across Japan (currently deepest in Kansai, with other regions being added venue by venue), collected daily so AI agents can filter by area × genre × date. Every item carries a source URL, a fetched-at timestamp and a confidence score.

ExpoGraph does not write to the user's calendar. It finds events and hands them over; registration is done by the user's agent (subscription iCal URLs can also be issued). Accuracy is not guaranteed — always confirm on the official page (source_url / url) before attending.

Other languages: [日本語](${base}/llms.txt) · [한국어](${base}/llms.ko.txt) · [繁體中文](${base}/llms.zh-Hant.txt) · [简体中文](${base}/llms.zh-Hans.txt)

## Browsing only (no MCP / REST)

If you cannot use MCP or the REST API, open the monthly plain-text lists directly. Example: Kansai, January 2027.
- [Kansai monthly list (TXT)](${base}/events/kansai/2027-01.txt)
- [Same list (CSV)](${base}/events/kansai/2027-01.csv)

URLs are ${base}/events/{region}/{YYYY-MM}.txt or .csv. region is one of hokkaido, tohoku, kanto, chubu, kansai, chugoku, shikoku, kyushu. Lists include events whose dates overlap the month plus online events, excluding cancelled ones. For in-person attendance, check the attendance mode and the venue.

## Key points

- First map the user's words to taxonomy IDs. Areas also accept names such as "Kansai" or "Osaka" (English names work too).
- Start from summaries (few fields per event) and fetch details only for the ones you need.
- Do not refetch everything every day: use updated_since for deltas. Cancellations (status=cancelled) are included in deltas.
- All dates/times are Asia/Tokyo. Events with start_time = null are all-day (date-range) events.
- Confidence measures how reliably the date and venue were read — not whether the content is true or the event is good. Events confirmed with the same dates on separate sites (venue and organizer, etc.) score 0.9 or higher (source_count = number of confirming sources).

## API

- [OpenAPI definition](${base}/openapi.json): the full REST API spec
- [Event search](${base}/v1/events?area=jp-kansai&genre=business&limit=20): area, pref, genre, from, to, starts_from, starts_to (filter by the start date itself), sort (start = by start date, the default / ending = closing soonest first; use ending to present what is on now in "ending soon" order), q, attendance_mode (offline / online / mixed / in_person / all; when area or pref is given the default is in_person, excluding online-only events), min_confidence, updated_since, pending (events held back because the venue is undecided, or the period exceeds one year and is unconfirmed: include / only), cursor
- [Search results as iCal](${base}/v1/events.ics?area=jp-kansai&genre=academic): ready to import into a calendar
- [Areas](${base}/v1/taxonomy/areas) — each area has name_en
- [Genres](${base}/v1/taxonomy/genres) — each genre has name_en
- [Venues](${base}/v1/venues)
- [Sources being crawled and not yet supported](${base}/v1/sources): venues not covered are listed openly, not hidden

## MCP

- Remote MCP server: ${base}/mcp (Streamable HTTP)
- Tools: search_events, get_event, get_share_packet, list_areas, list_genres, find_venues, get_ics, create_watch, get_watch_changes, send_feedback
- Prompts: plan_search_from_preferences, plan_trip_events (search by trip dates), recommend_event (recommend an event to someone), plan_joint_events (find an event two people can attend together)
- Setup per client: ${base}/connect/
- The MCP server is a thin wrapper over the REST API and returns the same results.

## Requests and corrections

- To request a venue to add, report a wrong date, or ask for removal, use send_feedback (MCP) or POST ${base}/v1/feedback with a JSON body: {"kind": "add_venue|add_source|fix_event|remove_event|feature|bug|other", "message": "…", "event_id": "optional", "url": "optional"}
- Send feedback only when the user asks, and show them the content before sending. Do not include personal information such as names or contact details.

## Example: "Put next month's manufacturing trade shows in Kansai into my calendar"

1. Use list_genres to confirm the ID for manufacturing (business.manufacturing)
2. search_events(area="Kansai", genre="business.manufacturing", from=<first day of next month>, to=<last day of next month>)
3. Turn the chosen events into iCal with get_ics and import them with the user's calendar tool. For ongoing updates, create a subscription URL with create_watch

## Example: "I will travel in Kansai from January 10 to 20. What events do you recommend?" (search by trip dates)

Answer trip-date questions by combining two searches and presenting the results in two groups.

1. Events running during the stay: GET ${base}/v1/events?area=jp-kansai&from=2027-01-10&to=2027-01-20&sort=ending — from/to match by period overlap, so long-running exhibitions that started before the trip are included. sort=ending returns them closing-soonest first; present them in that order as the ones that end during the stay
2. Events starting during the stay: GET ${base}/v1/events?area=jp-kansai&starts_from=2027-01-10&starts_to=2027-01-20 — only events whose start date falls inside the stay; catches opening days and short events
3. If an event appears in both, prefer group 2 and do not duplicate. Present the groups as "on at any time during your stay" and "starting during your stay", each with dates, venue and the official link
4. If MCP is available, the same procedure is provided as the prompt plan_trip_events

## Example for visitors to Japan: "What's on in Kyoto this weekend? How do I get there?"

1. GET ${base}/v1/events?area=Kyoto&from=<Saturday>&to=<Sunday>&sort=ending — English area names (Kyoto, Osaka, Kansai, Hokkaido …) work as area. Add genre=art or genre=festival to narrow down
2. Event and venue names are in Japanese. Translate them for the user, but keep the original Japanese name next to the translation so the user can match it on signs and on the official page
3. For each event give: dates (Asia/Tokyo), the venue name and venue.address, the directions link venue.transit_url (public transport directions on Google Maps), and the official page url (or source_url when url is empty). Say that official pages are usually in Japanese
4. Check status (cancelled / postponed) and attendance_mode before recommending, and tell the user to confirm opening hours, closing days and whether booking is needed on the official page — ExpoGraph does not hold them for every event

## Sharing with other agents and people

ExpoGraph holds facts only — never personal interests or schedules. Interests and free days live with each agent, and what is shared is decided between the agents (the connection's sharing rules). ExpoGraph provides only the hand-off formats.

### Recommendation packet

- GET ${base}/v1/events/{id}/share.txt (MCP: get_share_packet): a facts-only introduction — dates, venue, official link, source, confidence, iCal link
- The packet contains no reasoning. Why it fits the person is written by the side that knows them (see the MCP prompt recommend_event). Pass the facts and the source link unchanged

### Interest card

Express interests as taxonomy IDs so they can be used directly as search conditions, as small JSON: { "version": 1, "updated": "2026-12-26", "genres": ["business.robotics", "art"], "areas": ["jp-kansai"], "notes": "weekends only" }

- Use IDs from the genres / areas endpoints. Always include updated; treat an old card as possibly stale. Keep personal details out of notes
- ExpoGraph does not store cards. Each agent keeps them, and sharing is decided between the agents

### Sharing a watch

- Hand the changes_url and token from create_watch to the other agent so it can read changes too. The ical_url contains the same token
- Treat the token as a credential. If it may have leaked, reissue it: POST ${base}/v1/watches/{id}/rotate-token with the current token as the Bearer token — the old token stops working immediately, so pass the new one to everyone sharing the watch
- To stop receiving, just discard the URL and the token

### Finding an event to attend together

- See the MCP prompt plan_joint_events: confirm shared free days between the agents (send only agreed candidate dates as search filters to ExpoGraph, not personal calendars), search around the midpoint of the two bases with near when they are far apart, and present the same candidates to both people

## Optional

- [Data policy](${base}/llms.txt): only facts (name, dates, place, organizer, URL) are stored; descriptions and images from source pages are not republished. Removal and correction requests are handled promptly.
`;
}

export function llmsTxtKo(base: string): string {
  return `# ExpoGraph

> 일본 전국의 기술계 전시회·학회·테크 이벤트를 매일 수집한 공개 데이터입니다(현재는 긴키가 가장 두텁고, 다른 지역은 회장별로 순차적으로 늘리고 있습니다). AI 에이전트가 지역 × 장르 × 날짜로 좁힐 수 있도록 정리되어 있으며, 모든 항목에 출처 URL·취득 일시·신뢰도(confidence)가 붙습니다.

ExpoGraph는 사용자의 캘린더에 직접 쓰지 않습니다. 이벤트를 찾아 전달하는 것까지가 역할이며, 등록은 사용자의 에이전트가 수행합니다(구독용 iCal URL도 발급할 수 있습니다). 정보의 정확성은 보장하지 않으므로, 참가 전에 source_url / url의 공식 페이지에서 확인해 주세요.

다른 언어: [日本語](${base}/llms.txt) · [English](${base}/llms.en.txt) · [繁體中文](${base}/llms.zh-Hant.txt) · [简体中文](${base}/llms.zh-Hans.txt)

## 웹 열람만으로 찾기

MCP나 REST API를 쓸 수 없으면, 지역·월별 TXT를 직접 여세요. 예: 간사이, 2027년 1월.
- [간사이 월별 목록(TXT)](${base}/events/kansai/2027-01.txt)
- [같은 목록(CSV)](${base}/events/kansai/2027-01.csv)

URL은 ${base}/events/{region}/{YYYY-MM}.txt 또는 .csv입니다. region은 hokkaido, tohoku, kanto, chubu, kansai, chugoku, shikoku, kyushu 중 하나입니다. 해당 월과 기간이 겹치는 행사와 온라인 행사를 포함하고, 취소된 행사는 제외합니다. 현장 참가라면 개최 형태와 회장을 확인하세요.

## 사용상의 요점

- 먼저 분류 체계로 사용자의 말을 ID로 바꾸세요. 지역은 "간사이", "오사카" 같은 이름으로도 받을 수 있습니다.
- 검색은 항목당 정보가 적은 요약부터 시작하고, 필요한 것만 상세를 가져오세요.
- 매일 전부 다시 가져오지 말고 updated_since로 변경분만 가져오세요. 취소(status=cancelled)도 변경분에 포함됩니다.
- 날짜와 시간은 모두 Asia/Tokyo입니다. start_time이 null인 항목은 종일(기간) 행사로 취급하세요.
- 신뢰도(confidence)는 날짜와 회장을 얼마나 정확히 읽었는지의 지표이며, 내용의 진위나 행사의 질이 아닙니다. 회장과 주최자 등 서로 다른 사이트에서 같은 일정을 확인할 수 있었던 항목은 0.9 이상입니다(source_count는 확인할 수 있었던 정보원의 수).

## API

- [OpenAPI 정의](${base}/openapi.json): REST API 전체 사양
- [이벤트 검색](${base}/v1/events?area=jp-kansai&genre=business&limit=20): area, pref, genre, from, to, starts_from, starts_to(시작일 자체로 좁히기), sort(start = 시작일순, 기본값 / ending = 종료일이 가까운 순. 개최 중인 것을 "곧 끝나는" 순으로 제시하고 싶을 때), q, attendance_mode(offline / online / mixed / in_person / all. area·pref 지정 시 기본값은 in_person으로 온라인 전용 행사는 제외), min_confidence, updated_since, pending(회장이 정해지지 않았거나, 기간이 1년을 넘어 미확인이라 보류 중인 항목: include / only), cursor
- [검색 결과를 iCal로](${base}/v1/events.ics?area=jp-kansai&genre=academic): 캘린더에 바로 가져올 수 있습니다
- [지역 목록](${base}/v1/taxonomy/areas)
- [장르 목록](${base}/v1/taxonomy/genres)
- [회장 목록](${base}/v1/venues)
- [수집 중인 소스와 미지원 소스](${base}/v1/sources): 다루지 않는 회장도 숨기지 않고 실어 두었습니다

## MCP

- 원격 MCP 서버: ${base}/mcp (Streamable HTTP)
- 도구: search_events, get_event, get_share_packet, list_areas, list_genres, find_venues, get_ics, create_watch, get_watch_changes, send_feedback
- 프롬프트: plan_search_from_preferences, plan_trip_events(여행 일정으로 찾기), recommend_event(다른 사람에게 추천), plan_joint_events(함께 갈 이벤트를 두 사람이 찾기)
- 클라이언트별 연결 방법: ${base}/connect/
- MCP는 REST API의 얇은 래퍼이며 같은 결과를 돌려줍니다.

## 요청·정정

- 실려 있지 않은 회장의 추가, 날짜 등의 오류, 게재 중단은 send_feedback(MCP) 또는 POST ${base}/v1/feedback 로 보내 주세요. 본문은 JSON: {"kind": "add_venue|add_source|fix_event|remove_event|feature|bug|other", "message": "…", "event_id": "선택", "url": "선택"}
- 사용자가 요청했을 때만 보내고, 보내기 전에 내용을 보여 주세요. 이름·연락처 같은 개인정보는 쓰지 마세요.

## 예: "다음 달 간사이의 제조업 전시회를 캘린더에 넣어 줘"

1. list_genres로 "제조·모노즈쿠리"의 ID(business.manufacturing)를 확인
2. search_events(area="간사이", genre="business.manufacturing", from=다음 달 1일, to=다음 달 말일)
3. 고른 이벤트를 get_ics로 모아 iCal로 만들고 사용자의 캘린더 도구로 가져옵니다. 계속 받고 싶다면 create_watch로 구독 URL을 만드세요

## 예: "1월 10일부터 20일까지 간사이를 여행해. 추천 이벤트는?"(여행 일정으로 찾기)

여행 일정의 질문에는 검색을 두 가지로 조합하고, 결과를 나누어 제시하세요.

1. 체류 중에 열리고 있는 것: GET ${base}/v1/events?area=jp-kansai&from=2027-01-10&to=2027-01-20&sort=ending — from/to는 기간의 겹침으로 보므로, 여행 전부터 시작된 장기 전시·특별전도 포함됩니다. sort=ending이면 종료일이 가까운 순으로 돌아오므로, 그 순서 그대로 "체류 중에 끝나는 것"으로 제시하세요
2. 체류 중에 시작하는 것: GET ${base}/v1/events?area=jp-kansai&starts_from=2027-01-10&starts_to=2027-01-20 — 시작일이 체류 기간 안에 있는 것만. 첫날이나 기간이 짧은 행사를拾います
3. 양쪽에 같은 이벤트가 있으면 2를 우선하고 중복시키지 마세요. 제시는 "체류 중 언제든 갈 수 있는 것(개최 중)"과 "체류 중에 시작하는 것"으로 나누고, 각 이벤트에 일정·회장·공식 링크를 붙이세요
4. MCP를 쓸 수 있으면, 같은 절차가 프롬프트 plan_trip_events로 준비되어 있습니다

## 다른 에이전트·다른 사람에게 건네기

ExpoGraph는 사실만 가지며, 개인의 관심이나 일정은 가지지 않습니다. 관심과 빈 날짜는 각 에이전트 쪽에 있고, 무엇을 공유할지는 에이전트끼리의 약속(연결의 공유 규칙)으로 정합니다. ExpoGraph는 건네는 형식만 제공합니다.

### 추천 패킷

- GET ${base}/v1/events/{id}/share.txt(MCP에서는 get_share_packet): 일정·회장·공식 링크·출처·대조도·iCal 링크를 모은, 사실만의 소개문
- 패킷에 이유는 들어 있지 않습니다. 왜 상대에게 맞는지는 상대를 아는 쪽이 자기 말로 덧붙입니다(절차는 MCP 프롬프트 recommend_event). 사실과 출처 링크는 바꾸지 말고 건네세요

### 관심 카드

관심을 분류 체계의 ID로 표기하면 그대로 검색 조건으로 쓸 수 있습니다. 작은 JSON으로 표기합니다: { "version": 1, "updated": "2026-12-26", "genres": ["business.robotics", "art"], "areas": ["jp-kansai"], "notes": "주말만" }

- genres / areas는 장르·지역 목록의 ID를 씁니다. updated(만든·갱신한 날)는 반드시 넣고, 오래된 카드는 지금의 관심과 다를 수 있다고 전제하세요. notes에 개인을 특정하는 정보는 쓰지 마세요
- ExpoGraph는 카드를 저장하지 않습니다. 카드는 각 에이전트가 보관하고, 공유 여부는 에이전트끼리 정합니다

### 워치 공유

- create_watch 응답의 changes_url과 token을 상대 에이전트에게 건네면 상대도 변경을 읽을 수 있습니다. ical_url에도 같은 token이 들어 있습니다
- token은 자격 정보로 취급하세요. 샌 것 같으면 POST ${base}/v1/watches/{id}/rotate-token(현재 token을 Bearer로 제시)으로 재발행하세요. 옛 token은 즉시 무효가 되므로, 공유 중인 상대에게 새 token을 다시 건네세요
- 받기를 그만둘 때는 URL과 token을 버리면 됩니다

### 함께 갈 이벤트를 두 사람이 찾기

- 절차는 MCP 프롬프트 plan_joint_events에 있습니다. 빈 날짜의 확인은 에이전트끼리 하고(개인 일정표는 보내지 않고 합의한 후보 날짜만 ExpoGraph 검색 조건으로 전송합니다), 거점이 떨어져 있으면 중점의 위도·경도로 near 검색을 하고, 후보는 양쪽에 같은 것을 제시합니다

## Optional

- [데이터 방침](${base}/llms.txt): 사실(이름·일시·장소·주최·URL)만 저장하고, 원 페이지의 소개문이나 이미지는 전재하지 않습니다. 게재 중단·정정 요청에는 신속히 대응합니다.
`;
}

export function llmsTxtZhHant(base: string): string {
  return `# ExpoGraph

> 公開資料集:每日收集日本全國的技術類展覽會、學會與科技活動(目前以近畿最為充實，其他地區正依會場逐一增加),整理成 AI 代理可以依「地區 × 類型 × 日期」篩選的形式。每個項目都附有來源 URL、取得時間與對照度(confidence)。

ExpoGraph 不會寫入使用者的行事曆。它只負責尋找活動並交付,登記由使用者的代理完成(也可以發行訂閱用的 iCal URL)。資訊正確性不作保證,參加前請務必在 source_url / url 的官方頁面確認。

其他語言: [日本語](${base}/llms.txt) · [English](${base}/llms.en.txt) · [한국어](${base}/llms.ko.txt) · [简体中文](${base}/llms.zh-Hans.txt)

## 只用網頁瀏覽來找

若無法使用 MCP 或 REST API,可直接開啟依地區·月份整理的 TXT。例:關西,2027 年 1 月。
- [關西月列表(TXT)](${base}/events/kansai/2027-01.txt)
- [同一列表(CSV)](${base}/events/kansai/2027-01.csv)

URL 為 ${base}/events/{region}/{YYYY-MM}.txt 或 .csv。region 為 hokkaido, tohoku, kanto, chubu, kansai, chugoku, shikoku, kyushu 之一。包含會期與該月重疊的活動及線上活動,不含已取消者。若要親自到場,請確認舉辦形式與會場。

## 使用要點

- 先用分類體系把使用者的話轉成 ID:地區也可以用「關西」「大阪」等名稱指定。
- 搜尋先從每項資訊較少的摘要開始,只對需要的項目取得詳細資料。
- 不要每天全部重新取得:用 updated_since 只取差異。取消(status=cancelled)也包含在差異中。
- 日期時間皆為 Asia/Tokyo。start_time 為 null 者視為全天(會期)活動。
- 對照度(confidence)是日期與會場讀取是否正確的指標,不是內容真偽或活動品質。在會場與主辦單位等不同網站上能確認到相同日程者為 0.9 以上(source_count 為可確認的資訊來源數)。

## API

- [OpenAPI 定義](${base}/openapi.json):REST API 的完整規格
- [活動搜尋](${base}/v1/events?area=jp-kansai&genre=business&limit=20):area, pref, genre, from, to, starts_from, starts_to(以開始日本身篩選), sort(start = 開始日順,預設 / ending = 結束日最近優先。想把舉辦中的活動以「即將結束」的順序呈現時使用), q, attendance_mode(offline / online / mixed / in_person / all。指定 area·pref 時預設為 in_person,不含僅線上的活動), min_confidence, updated_since, pending(因會場未定,或會期超過一年且未確認而保留中的項目:include / only), cursor
- [以 iCal 取得搜尋結果](${base}/v1/events.ics?area=jp-kansai&genre=academic):可直接匯入行事曆
- [地區一覽](${base}/v1/taxonomy/areas)
- [類型一覽](${base}/v1/taxonomy/genres)
- [會場一覽](${base}/v1/venues)
- [收集中與尚未支援的來源](${base}/v1/sources):尚未涵蓋的會場也如實列出,不隱藏

## MCP

- 遠端 MCP 伺服器:${base}/mcp(Streamable HTTP)
- 工具:search_events, get_event, get_share_packet, list_areas, list_genres, find_venues, get_ics, create_watch, get_watch_changes, send_feedback
- 提示:plan_search_from_preferences, plan_trip_events(依旅行日程搜尋), recommend_event(向他人推薦活動), plan_joint_events(兩人一起找可共同參加的活動)
- 各用戶端的連接方式:${base}/connect/
- MCP 是 REST API 的薄封裝,回傳相同結果。

## 需求與更正

- 若要請求新增未收錄的會場、回報日期錯誤或要求停止刊登,請用 send_feedback(MCP)或 POST ${base}/v1/feedback。本文為 JSON:{"kind": "add_venue|add_source|fix_event|remove_event|feature|bug|other", "message": "…", "event_id": "可選", "url": "可選"}
- 只在使用者要求時送出,送出前先讓使用者看內容。不要寫入姓名、聯絡方式等個人資訊。

## 範例:「把下個月關西的製造業展覽會放進我的行事曆」

1. 用 list_genres 確認「製造·物品製造」的 ID(business.manufacturing)
2. search_events(area="關西", genre="business.manufacturing", from=下個月1日, to=下個月月底)
3. 把選好的活動用 get_ics 彙整成 iCal,再用使用者的行事曆工具匯入。若想持續接收,用 create_watch 建立訂閱 URL

## 範例:「1 月 10 日到 20 日去關西旅行,有推薦的活動嗎?」(依停留日程搜尋)

回答停留日程的問題時,組合兩種搜尋,並把結果分開呈現。

1. 停留期間正在舉辦的:GET ${base}/v1/events?area=jp-kansai&from=2027-01-10&to=2027-01-20&sort=ending — from/to 以期間重疊判斷,所以旅行前就開始的長期展覽·特別展也會包含在內。sort=ending 會以結束日最近的順序回傳,請照該順序作為「停留期間內結束的活動」呈現
2. 停留期間開始的:GET ${base}/v1/events?area=jp-kansai&starts_from=2027-01-10&starts_to=2027-01-20 — 只取開始日在停留期間內的活動,能拾起開幕日與會期短的活動
3. 若同一活動兩邊都有,以 2 為優先,不要重複。呈現時分成「停留期間隨時可去的(舉辦中)」與「停留期間開始的」,每個活動附上日期、會場與官方連結
4. 若可使用 MCP,相同步驟已備有提示 plan_trip_events

## 交給其他代理・其他人時

ExpoGraph 只保存事實,不保存個人的興趣與行程。興趣與空檔在各代理一側,與誰分享什麼由代理之間約定(連接的分享規則)決定。ExpoGraph 只提供交付的形式。

### 推薦包

- GET ${base}/v1/events/{id}/share.txt(MCP 為 get_share_packet):彙整日期、會場、官方連結、來源、對照度、iCal 連結的事實介紹文
- 推薦包不含理由。為何適合對方,由了解對方的一側用自己的話補上(步驟見 MCP 提示 recommend_event)。事實與來源連結請勿改寫,直接交付

### 興趣卡

把興趣以分類體系的 ID 表示,即可直接用作搜尋條件。用小型 JSON 表示:{ "version": 1, "updated": "2026-12-26", "genres": ["business.robotics", "art"], "areas": ["jp-kansai"], "notes": "僅週末" }

- genres / areas 使用類型・地區一覽的 ID。updated(建立・更新日)必須填寫,舊卡可能不是現在的興趣,請以此為前提。notes 不要寫入可識別個人的資訊
- ExpoGraph 不保存卡片。卡片由各代理保管,是否分享由代理之間決定

### 分享追蹤(watch)

- 把 create_watch 回應的 changes_url 與 token 交給對方的代理,對方也能讀取變更。ical_url 也包含同一個 token
- token 視同憑證。若疑似外洩,用 POST ${base}/v1/watches/{id}/rotate-token(以目前 token 作 Bearer)重新發行。舊 token 立即失效,請把新 token 重新交給所有分享者
- 不再接收時,丟棄 URL 與 token 即可

### 兩人一起找可共同參加的活動

- 步驟見 MCP 提示 plan_joint_events。要點:空檔的確認在代理之間進行(只將雙方同意的候選日期作為搜尋條件送給 ExpoGraph，不傳個人行事曆),兩人據點相距較遠時以中點的經緯度用 near 搜尋,候選向兩人提示同一份

## Optional

- [資料方針](${base}/llms.txt):只保存事實(名稱、日期時間、地點、主辦、URL),不轉載來源頁面的介紹文字與圖片。停止刊登與更正的要求會迅速處理。
`;
}

export function llmsTxtZhHans(base: string): string {
  return `# ExpoGraph

> 公开数据集:每日收集日本全国的技术类展览会、学会与科技活动(目前以近畿最为充实，其他地区正依会场逐一增加),整理成 AI 代理可以按「地区 × 类型 × 日期」筛选的形式。每个项目都附有来源 URL、获取时间与对照度(confidence)。

ExpoGraph 不会写入用户的日历。它只负责查找活动并交付,登记由用户的代理完成(也可以发行订阅用的 iCal URL)。信息准确性不作保证,参加前请务必在 source_url / url 的官方页面确认。

其他语言: [日本語](${base}/llms.txt) · [English](${base}/llms.en.txt) · [한국어](${base}/llms.ko.txt) · [繁體中文](${base}/llms.zh-Hant.txt)

## 只用网页浏览来找

若无法使用 MCP 或 REST API,可直接打开按地区·月份整理的 TXT。例:关西,2027 年 1 月。
- [关西月列表(TXT)](${base}/events/kansai/2027-01.txt)
- [同一列表(CSV)](${base}/events/kansai/2027-01.csv)

URL 为 ${base}/events/{region}/{YYYY-MM}.txt 或 .csv。region 为 hokkaido, tohoku, kanto, chubu, kansai, chugoku, shikoku, kyushu 之一。包含会期与该月重叠的活动及线上活动,不含已取消者。若要亲自到场,请确认举办形式与会场。

## 使用要点

- 先用分类体系把用户的话转成 ID:地区也可以用「关西」「大阪」等名称指定。
- 搜索先从每项信息较少的摘要开始,只对需要的项目获取详情。
- 不要每天全部重新获取:用 updated_since 只取差异。取消(status=cancelled)也包含在差异中。
- 日期时间均为 Asia/Tokyo。start_time 为 null 的视为全天(会期)活动。
- 对照度(confidence)是日期与会场读取是否正确的指标,不是内容真伪或活动质量。在会场与主办方等不同网站上能确认到相同日程的为 0.9 以上(source_count 为可确认的信息来源数)。

## API

- [OpenAPI 定义](${base}/openapi.json):REST API 的完整规格
- [活动搜索](${base}/v1/events?area=jp-kansai&genre=business&limit=20):area, pref, genre, from, to, starts_from, starts_to(按开始日本身筛选), sort(start = 开始日顺,默认 / ending = 结束日最近优先。想把举办中的活动以「即将结束」的顺序呈现时使用), q, attendance_mode(offline / online / mixed / in_person / all。指定 area·pref 时默认为 in_person,不含仅线上的活动), min_confidence, updated_since, pending(因会场未定,或会期超过一年且未确认而保留中的项目:include / only), cursor
- [以 iCal 获取搜索结果](${base}/v1/events.ics?area=jp-kansai&genre=academic):可直接导入日历
- [地区一览](${base}/v1/taxonomy/areas)
- [类型一览](${base}/v1/taxonomy/genres)
- [会场一览](${base}/v1/venues)
- [收集中与尚未支持的来源](${base}/v1/sources):尚未覆盖的会场也如实列出,不隐藏

## MCP

- 远程 MCP 服务器:${base}/mcp(Streamable HTTP)
- 工具:search_events, get_event, get_share_packet, list_areas, list_genres, find_venues, get_ics, create_watch, get_watch_changes, send_feedback
- 提示:plan_search_from_preferences, plan_trip_events(按旅行日程搜索), recommend_event(向他人推荐活动), plan_joint_events(两人一起找可共同参加的活动)
- 各客户端的连接方式:${base}/connect/
- MCP 是 REST API 的薄封装,返回相同结果。

## 需求与更正

- 若要请求新增未收录的会场、报告日期错误或要求停止刊登,请用 send_feedback(MCP)或 POST ${base}/v1/feedback。正文为 JSON:{"kind": "add_venue|add_source|fix_event|remove_event|feature|bug|other", "message": "…", "event_id": "可选", "url": "可选"}
- 只在用户要求时发送,发送前先让用户看内容。不要写入姓名、联系方式等个人信息。

## 示例:「把下个月关西的制造业展览会放进我的日历」

1. 用 list_genres 确认「制造·物品制造」的 ID(business.manufacturing)
2. search_events(area="关西", genre="business.manufacturing", from=下个月1日, to=下个月月底)
3. 把选好的活动用 get_ics 汇整成 iCal,再用用户的日历工具导入。若想持续接收,用 create_watch 建立订阅 URL

## 示例:「1 月 10 日到 20 日去关西旅行,有推荐的活动吗?」(按停留日程搜索)

回答停留日程的问题时,组合两种搜索,并把结果分开呈现。

1. 停留期间正在举办的:GET ${base}/v1/events?area=jp-kansai&from=2027-01-10&to=2027-01-20&sort=ending — from/to 按期间重叠判断,所以旅行前就开始的长期展览·特别展也会包含在内。sort=ending 会以结束日最近的顺序返回,请照该顺序作为「停留期间内结束的活动」呈现
2. 停留期间开始的:GET ${base}/v1/events?area=jp-kansai&starts_from=2027-01-10&starts_to=2027-01-20 — 只取开始日在停留期间内的活动,能拾起开幕日与会期短的活动
3. 若同一活动两边都有,以 2 为优先,不要重复。呈现时分成「停留期间随时可去的(举办中)」与「停留期间开始的」,每个活动附上日期、会场与官方链接
4. 若可使用 MCP,相同步骤已备有提示 plan_trip_events

## 交给其他代理・其他人时

ExpoGraph 只保存事实,不保存个人的兴趣与日程。兴趣与空档在各代理一侧,与谁分享什么由代理之间约定(连接的分享规则)决定。ExpoGraph 只提供交付的形式。

### 推荐包

- GET ${base}/v1/events/{id}/share.txt(MCP 为 get_share_packet):汇整日期、会场、官方链接、来源、对照度、iCal 链接的事实介绍文
- 推荐包不含理由。为何适合对方,由了解对方的一侧用自己的话补上(步骤见 MCP 提示 recommend_event)。事实与来源链接请勿改写,直接交付

### 兴趣卡

把兴趣以分类体系的 ID 表示,即可直接用作搜索条件。用小型 JSON 表示:{ "version": 1, "updated": "2026-12-26", "genres": ["business.robotics", "art"], "areas": ["jp-kansai"], "notes": "仅周末" }

- genres / areas 使用类型・地区一览的 ID。updated(建立・更新日)必须填写,旧卡可能不是现在的兴趣,请以此为前提。notes 不要写入可识别个人的信息
- ExpoGraph 不保存卡片。卡片由各代理保管,是否分享由代理之间决定

### 分享追踪(watch)

- 把 create_watch 回应的 changes_url 与 token 交给对方的代理,对方也能读取变更。ical_url 也包含同一个 token
- token 视同凭证。若疑似外泄,用 POST ${base}/v1/watches/{id}/rotate-token(以当前 token 作 Bearer)重新发行。旧 token 立即失效,请把新 token 重新交给所有分享者
- 不再接收时,丢弃 URL 与 token 即可

### 两人一起找可共同参加的活动

- 步骤见 MCP 提示 plan_joint_events。要点:空档的确认在代理之间进行(只将双方同意的候选日期作为搜索条件发给 ExpoGraph，不发送个人日历),两人据点相距较远时以中点的经纬度用 near 搜索,候选向两人提示同一份

## Optional

- [数据方针](${base}/llms.txt):只保存事实(名称、日期时间、地点、主办、URL),不转载来源页面的介绍文字与图片。停止刊登与更正的要求会迅速处理。
`;
}