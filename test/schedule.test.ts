import { describe, expect, it } from "vitest";
import { isRestrictedSchedule } from "../src/ingest/schedule";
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
  });

  it("一覧の 1 件の説明文を scheduleNote として持つ", () => {
    const html = `<main><div class="card"><h3 class="t">冬の朝市</h3><p class="d">2027年1月10日～3月28日</p><p>毎週日曜日の早朝に開く朝市です</p></div></main>`;
    const [ev] = extractCalendar(html, { mode: "selectors", itemSelector: ".card", nameSelector: ".t", dateSelector: ".d" }, { url: "https://example.jp/event/", refDate: "2026-12-28" });
    expect(ev.scheduleNote).toContain("毎週日曜日");
    expect(isRestrictedSchedule(ev)).toBe(true);
  });
});
