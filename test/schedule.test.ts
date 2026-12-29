import { describe, expect, it } from "vitest";
import { isRestrictedSchedule, scheduleProblem } from "../src/ingest/schedule";
import { extractCalendar } from "../src/ingest/extract/calendar";

describe("限定開催の判定（観光一覧）", () => {
  it("会期・題名・説明欄のどこかに曜日限定や休館日があれば限定開催とみなす", () => {
    // Codex のレビューで見つかった 3 件（PR #152）
    expect(isRestrictedSchedule({ name: "こたつ列車", dateText: "2026年12月19日～2027年3月28日", scheduleNote: "土日祝日限定で運行します" })).toBe(true);
    expect(isRestrictedSchedule({ name: "写真展", dateText: "2026年12月13日～2027年2月1日", scheduleNote: "※1月18日・25日は休館" })).toBe(true);
    expect(isRestrictedSchedule({ name: "冬の朝市", dateText: "2027年1月10日～3月28日", scheduleNote: "毎週日曜日 6:00～9:00" })).toBe(true);
    expect(isRestrictedSchedule({ name: "鹿寄せ", dateText: "2027/1/10（日）～2/28（日）の日祝日" })).toBe(true);
    expect(isRestrictedSchedule({ name: "特別公開", dateText: "2027/1/10（日）～2/28（日）※2027/1/24を除く" })).toBe(true);
    expect(isRestrictedSchedule({ name: "週末マルシェ", dateText: "2027年1月9日～2月28日" })).toBe(true);
    expect(isRestrictedSchedule({ name: "イルミネーション", dateText: "2026年12月1日～2027年1月31日", scheduleNote: "期間中の土・日曜は花火あり" })).toBe(true);
  });

  it("曜日を添えただけの連続した会期は限定開催にしない", () => {
    expect(isRestrictedSchedule({ name: "特別公開", dateText: "2027/1/10（日）～2/28（日）" })).toBe(false);
    expect(isRestrictedSchedule({ name: "雪まつり", dateText: "2027年2月4日(木)～11日(木・祝)", scheduleNote: "雪まつり 2027年2月4日(木)～11日(木・祝) 大通公園" })).toBe(false);
    expect(isRestrictedSchedule({ name: "初詣", dateText: "2027年1月1日（金・祝）" })).toBe(false);
    expect(isRestrictedSchedule({ name: "福めぐり", dateText: "2026/12/26(土)〜2027/01/04(月)" })).toBe(false);
    expect(isRestrictedSchedule({ name: "冬休みこども教室", dateText: "2026年12月26日～1月7日" })).toBe(false);
  });

  it("日付を並べた会期は限定開催とみなす", () => {
    expect(isRestrictedSchedule({ name: "かんじき歩き", dateText: "2027年1月9日(土)、10日(日)、16日(土)、17日(日)" })).toBe(true);
    expect(isRestrictedSchedule({ name: "ナイトミュージアム", dateText: "2026年7月18日(土)・8月15日(土)" })).toBe(true);
    expect(isRestrictedSchedule({ name: "食の市", dateText: "開催期間:2027年2/6(土)、2/7(日)、2/13(土)" })).toBe(true);
    expect(isRestrictedSchedule({ name: "光の大吊り橋", dateText: "2026年11月28日(土)~12月27日(日)の金~日曜" })).toBe(true);
    expect(isRestrictedSchedule({ name: "バスツアー", dateText: "2027年1月30日(土)~2月20日(土)※特定日催行" })).toBe(true);
    expect(isRestrictedSchedule({ name: "切り紙展", dateText: "2026年12月19日(土)~2027年1月24日(日) ※12月31日(木)/1月1日(金)は休み" })).toBe(true);
    expect(isRestrictedSchedule({ name: "浅虫ねぶた 冬の陣", dateText: "2027年1月22日(金)~2月21日(日)", scheduleNote: "期間中の土曜日に運行" })).toBe(true);
  });

  it("2 日以内の催しは週末の言及があっても保存し、途中で切れた会期は保存しない", () => {
    expect(scheduleProblem({ name: "にんにくまつり", dateText: "2027年2月27日(土)", scheduleNote: "毎年2月29日に近い週末に開く" }, "2027-02-27", "2027-02-27")).toBeNull();
    expect(scheduleProblem({ name: "冬まつり", dateText: "2027年1月9日(土)・10日(日)" }, "2027-01-09", "2027-01-10")).toBeNull();
    expect(scheduleProblem({ name: "こたつ列車", dateText: "2026年12月19日(土)~2027年3月28日(日)(期間中の土日)" }, "2026-12-19", "2027-03-28")).toBe("restricted");
    expect(scheduleProblem({ name: "イルミネーション", dateText: "2026年11月20日(金)~2027年..." }, "2026-11-20", "2026-11-20")).toBe("truncated");
    expect(scheduleProblem({ name: "青森県立美術館「志賀理江子 な...", dateText: "2026年10月31日(土)~2027年3月7日(日)" }, "2026-10-31", "2027-03-07")).toBe("truncated");
    expect(scheduleProblem({ name: "みかん狩り", dateText: "2026年10月1日(火)~12月中旬(予定)" }, "2026-10-01", "2026-10-01")).toBe("truncated");
    expect(scheduleProblem({ name: "ナカミ展", dateText: "2026年11月20日(金)~2027年1月11日(月・祝) ※2026年11月28日(日)会場は臨時閉館" }, "2026-11-20", "2027-01-11")).toBe("restricted");
    expect(scheduleProblem({ name: "雪まつり", dateText: "2027年2月4日(木)~11日(木・祝)" }, "2027-02-04", "2027-02-11")).toBeNull();
  });

  it("説明欄の曜日の語が催しの一部の話（送迎バス・出店・ライトアップ・放送）なら、限定開催にしない", () => {
    const base = { dateText: "2027年1月23日~2027年2月7日" };
    expect(isRestrictedSchedule({ ...base, name: "桜まつり", scheduleNote: "約100本の桜が植えられています。期間中の土曜・日曜には、無料送迎バスが約30分間隔で運行します。" })).toBe(false);
    expect(isRestrictedSchedule({ ...base, name: "イルミネーション", scheduleNote: "イルミネーション開催期間中の、土曜日・日曜日・祝日には、キッチンカーなどのお店も出店します。" })).toBe(false);
    expect(isRestrictedSchedule({ ...base, name: "氷柱", scheduleNote: "ライトアップ時間 平日17:00~19:00土日祝17:00~20:00 入場料:大人300円" })).toBe(false);
    expect(isRestrictedSchedule({ ...base, name: "なぞときフェスティバル", scheduleNote: "毎週日曜日あさ8:30より放送中の大人気シリーズの体験型イベントです。" })).toBe(false);
    // 日付のある文や、「には」の付かない言い方は、催しそのものの開催日として数える
    expect(isRestrictedSchedule({ ...base, name: "冬の朝市", scheduleNote: "「冬の朝市2027」が、1月17日から3月7日までの毎週日曜日に開かれます" })).toBe(true);
    expect(isRestrictedSchedule({ ...base, name: "ねぶた 冬の陣", scheduleNote: "浅虫温泉郷で、期間中の土曜日に開催します。" })).toBe(true);
    expect(isRestrictedSchedule({ ...base, name: "干支展", scheduleNote: "【定休日】月曜日、祝日の翌平日" })).toBe(true);
  });

  it("一覧の 1 件の説明文を scheduleNote として持つ", () => {
    const html = `<main><div class="card"><h3 class="t">冬の朝市</h3><p class="d">2027年1月10日～3月28日</p><p>毎週日曜日の早朝に開く朝市です</p></div></main>`;
    const [ev] = extractCalendar(html, { mode: "selectors", itemSelector: ".card", nameSelector: ".t", dateSelector: ".d" }, { url: "https://example.jp/event/", refDate: "2026-12-28" });
    expect(ev.scheduleNote).toContain("毎週日曜日");
    expect(isRestrictedSchedule(ev)).toBe(true);
  });
});
