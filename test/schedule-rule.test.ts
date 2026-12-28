import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { parseSchedule } from "../src/ingest/schedule-rule";
import { isHoliday } from "../src/lib/holidays";

// 2026-12-28 の試し読み（docs/irregular-schedule-design-2026-12-28.md）で使った観光一覧の実例
const cases = JSON.parse(readFileSync(new URL("./fixtures/irregular-schedules-2026-12-28.json", import.meta.url), "utf8")) as {
  name: string; dateText: string; note?: string; start: string; end: string;
}[];
const byName = (part: string) => {
  const c = cases.find((x) => x.name.includes(part));
  if (!c) throw new Error(part);
  return parseSchedule(c);
};

describe("飛び飛びの会期の読み取り（実例）", () => {
  it("日付の列挙を年の繰り上がりも含めて読む", () => {
    const r = byName("MGC");
    expect(r).toMatchObject({ kind: "listed", start: "2026-12-05", end: "2027-01-03" });
    if ("dates" in r) expect(r.dates).toHaveLength(13);
    const sl = byName("SL冬の湿原号");
    if ("dates" in sl) expect(sl.dates).toHaveLength(26);
    expect(sl).toMatchObject({ kind: "listed", start: "2027-01-16", end: "2027-03-14" });
  });

  it("曜日の規則を祝日の表とあわせて展開する", () => {
    const kurobe = byName("黒部峡谷");
    // 会期の欄の「計18日間」と合う
    if ("dates" in kurobe) expect(kurobe.dates).toHaveLength(18);
    const shika = byName("鹿寄せ");
    expect(shika).toMatchObject({ kind: "weekly" });
    if ("dates" in shika) {
      expect(shika.dates).toContain("2027-01-11"); // 成人の日
      expect(shika.dates).toContain("2027-02-11"); // 建国記念の日
      expect(shika.dates).not.toContain("2027-01-24"); // 除く日
    }
    const yoru = byName("夜匠宿");
    if ("dates" in yoru) expect(yoru.dates).toEqual(["2026-10-10", "2026-11-14", "2026-12-12", "2027-01-09", "2027-02-13", "2027-03-13"]);
    const asaichi = byName("冬の朝市");
    if ("dates" in asaichi) expect(asaichi.dates).toHaveLength(8);
    const kanoya = byName("かのやばら園");
    if ("dates" in kanoya) expect(kanoya.dates).toHaveLength(10);
  });

  it("休館日を除き、祝日の月曜は翌日を休みにする", () => {
    const echigo = byName("越後丘陵");
    expect(echigo).toMatchObject({ kind: "with_closures" });
    if ("dates" in echigo) {
      expect(echigo.dates).toContain("2027-03-22"); // 振替休日の月曜は開園
      expect(echigo.dates).not.toContain("2027-03-23");
      expect(echigo.dates).not.toContain("2027-01-18");
    }
    const nika = byName("二科展");
    if ("dates" in nika) expect(nika.dates).not.toContain("2027-01-12");
  });

  it("催しの一部だけの曜日（送迎バス・出店・放送）や、読めない書き方は保留にする", () => {
    for (const part of ["あたみ桜", "マリーゴールド", "プリキュア", "ぶりかに", "LUMI", "清洲城", "南湖遊覧ボート", "フォレストパーク", "関宿城"]) {
      expect(byName(part), part).toHaveProperty("unparsed");
    }
  });
});

describe("祝日の表", () => {
  it("振替休日と国民の休日を含む", () => {
    expect(isHoliday("2026-05-06")).toBe(true);
    expect(isHoliday("2026-09-22")).toBe(true);
    expect(isHoliday("2027-03-22")).toBe(true);
    expect(isHoliday("2027-03-23")).toBe(false);
  });
});
