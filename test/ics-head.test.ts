import { describe, it, expect } from "vitest";
import { calendarHead } from "../src/mcp";
import { fold } from "../src/api/ical";

describe("get_ics のカレンダーの見出し", () => {
  it("折り返された長い名前も続きの行ごと ExpoGraph に置き換える", () => {
    const name = "X-WR-CALNAME:第12回 関西ものづくりワールド 機械要素技術展・設計製造ソリューション展・ものづくり企業展";
    const folded = fold(name);
    expect(folded).toContain("\r\n ");
    const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", folded, "X-WR-TIMEZONE:Asia/Tokyo", "BEGIN:VEVENT", "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
    const head = calendarHead(ics);
    expect(head).toBe(["BEGIN:VCALENDAR", "VERSION:2.0", "X-WR-CALNAME:ExpoGraph", "X-WR-TIMEZONE:Asia/Tokyo", ""].join("\r\n"));
    expect(head).not.toMatch(/\r\n[ \t]/);
  });
});
