import { describe, expect, it } from "vitest";
import { mapAtcEvents } from "../src/ingest/extract/apis";

// 2026-12-28 に実応答で確認した形（フィールド名・形式はそのまま、値は一部短縮）
const RESPONSE = {
  events: [
    {
      id: 28097,
      title: "沖縄物産展　美ら島市場",
      url: "https://www.atc-co.com/event/%e6%b2%96%e7%b8%84%e7%89%a9%e7%94%a3%e5%b1%95/",
      thumbnail: "https://www.atc-co.com/atcdir/wp-content/uploads/2026/12/poster.jpg",
      date_ymd: "2027-01-28",
      end_ymd: "2027-02-03",
      all_dates: null,
      date_text: "2027.01.28(木)～02.03(水)",
      time_text: "11:00～19:00 （最終日は16：00まで）",
      location: "その他ATC施設内、□会場　2階　ハーバーアトリウム",
      fee: "",
      official_url: "",
      site_name: "",
      status: "開催予定",
    },
    {
      id: 27023,
      title: "プラレール博 in OSAKA",
      url: "https://www.atc-co.com/event/pla/",
      thumbnail: "",
      date_ymd: "2027-01-01",
      end_ymd: "2027-01-11",
      all_dates: ["2027-01-01", "2027-01-02", "2027-01-03", "2027-01-04", "2027-01-09", "2027-01-10", "2027-01-11"],
      date_text: "2027.01.01(金・祝)～01.04(月)、01.09(土)～01.11(月・祝)",
      time_text: "09:30～16:00 ※最終入場 15:30",
      location: "ATCホール",
      fee: "【前売券】 大人(中学生以上) 1,200円(税込)",
      official_url: "https://www.mbs.jp/plarail/",
      site_name: "プラレール博 in OSAKA",
      status: "開催予定",
    },
    {
      id: 25794,
      title: "【住之江区・咲洲】歩いて健康、歩いて発見　咲洲まちづくりチャレンジウォーク",
      url: "https://www.atc-co.com/event/suminoe_walk/",
      thumbnail: "",
      date_ymd: "2026-04-01",
      end_ymd: "2027-03-31",
      all_dates: null,
      date_text: "2026.04.01(水)～2027.03.31(水)",
      time_text: "10:00～17:00 ※チェックポイントは施設営業時間等により異なります",
      location: "チェックポイント（全5か所） ①スーパーナショナル／ポートタウン西駅　②ATCエイジレスセンター　③西尾レントオール N-Lounge　④森ノ宮医療大学　あおいポート（葵ダイニング）",
      fee: "無料",
      official_url: "",
      site_name: "",
      status: "開催中",
    },
    // 題名が無い行と日付が壊れた行は落とす
    { id: 1, date_ymd: "2027-01-01" },
    { id: 2, title: "日付なし", date_ymd: "2027/01/01" },
  ],
  count: 5,
  total: 5,
  page: 1,
  has_more: false,
};

describe("mapAtcEvents", () => {
  it("公式 API の応答を RawEvent に変換する", () => {
    const ev = mapAtcEvents(RESPONSE);
    expect(ev).toHaveLength(3);
    const okinawa = ev[0];
    expect(okinawa.name).toBe("沖縄物産展 美ら島市場");
    expect(okinawa.start).toBe("2027-01-28");
    expect(okinawa.end).toBe("2027-02-03");
    expect(okinawa.startTime).toBe("11:00");
    expect(okinawa.endTime).toBe("19:00");
    expect(okinawa.hall).toContain("ハーバーアトリウム");
    expect(okinawa.admission).toBe("unknown");
    expect(okinawa.externalId).toBe("atc:28097");
    expect(okinawa.extractor).toBe("atc-api");
    expect(okinawa.sourceUrl).toBe(RESPONSE.events[0].url);
    expect(okinawa.attendanceMode).toBe("offline");
  });

  it("飛び日開催は end_ymd で最終日までを取る（最初の連続期間で切らない）", () => {
    const pla = mapAtcEvents(RESPONSE)[1];
    expect(pla.start).toBe("2027-01-01");
    expect(pla.end).toBe("2027-01-11");
    expect(pla.admission).toBe("paid");
    expect(pla.hall).toBe("ATCホール");
  });

  it("無料は free、長い location は hall に入れない", () => {
    const walk = mapAtcEvents(RESPONSE)[2];
    expect(walk.admission).toBe("free");
    expect(walk.hall).toBeUndefined();
  });

  it("素の配列や壊れた入力でも落ちない", () => {
    expect(mapAtcEvents(RESPONSE.events)).toHaveLength(3);
    expect(mapAtcEvents(null)).toEqual([]);
    expect(mapAtcEvents({})).toEqual([]);
    expect(mapAtcEvents("x")).toEqual([]);
  });
});
