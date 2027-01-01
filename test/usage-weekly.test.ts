// 利用統計の週次まとめ（#172）: 自前の巡回の区別、一覧ページ・llms.txt の記録、Issue に載せる本文
import { describe, it, expect } from "vitest";
import { createTestDb } from "../scripts/sqlite-d1";
import { handleApi } from "../src/api/routes";
import { clientFamily } from "../src/lib/usage";
import type { Env } from "../src/env";
import { buildUsageComment, CLASS_OF } from "../scripts/usage/to-issue.mjs";

const base = "https://expograph.example";

describe("利用統計", () => {
  it("ExpoGraph の巡回・試験は自前として分け、ほかの bot と混ぜない", () => {
    expect(clientFamily("ExpoGraphBot/1.0 (+https://event.ai-investment-research.net/about)")).toBe("self");
    expect(clientFamily("Googlebot/2.1")).toBe("bot");
    expect(clientFamily("Claude-User/1.0")).toBe("claude");
    expect(CLASS_OF.self).toBe("self");
  });

  it("llms.txt と地域・月の一覧を読まれたら、種類と経路を記録する", async () => {
    const points: any[] = [];
    const env = { DB: createTestDb(), PUBLIC_BASE_URL: base, USAGE: { writeDataPoint: (p: any) => points.push(p) } } as unknown as Env;
    const get = async (path: string) => (await handleApi(new Request(base + path, { headers: { "User-Agent": "Mozilla/5.0" } }), env))!;
    expect((await get("/llms.txt")).status).toBe(200);
    expect((await get("/events/kansai/2027-01.txt")).status).toBe(200);
    expect((await get("/events/kansai/2027-01/")).status).toBe(200);
    const seen = points.map((p) => [p.blobs[0], p.blobs[1], p.blobs[8]]);
    expect(seen).toEqual([
      ["page_view", "txt", "llms"],
      ["page_view", "txt", "month_txt"],
      ["page_view", "web", "month"],
    ]);
  });

  it("まとめには数だけを載せ、経路ごとの 0 件の割合を出す", () => {
    const body = buildUsageComment(
      {
        byChannel: [
          { channel: "mcp", client: "claude", kind: "search", n: 10 },
          { channel: "ical", client: "other", kind: "calendar_request", n: 1 },
          { channel: "ical", client: "other", kind: "calendar_add", n: 3 },
          { channel: "mcp", client: "claude", kind: "mcp_tool", n: 10 },
          { channel: "api", client: "claude", kind: "search", n: 8 },
          { channel: "api", client: "claude", kind: "hit", n: 100 },
          { channel: "web", client: "bot", kind: "page_view", n: 5 },
          { channel: "web", client: "self", kind: "event_view", n: 3 },
        ],
        search: [{ channel: "api", total: 8, zero: 2 }],
        tools: [{ tool: "search_events", n: 10 }],
        pages: [{ page: "month", n: 5 }],
      },
      "2027-01-01",
      "2027-01-08",
    );
    expect(body).toContain("| REST | 8 | 0 | 0 | 0 | 0 | 0 | 8 |");
    expect(body).toContain("| MCP | 10 | 0 | 0 | 0 | 0 | 0 | 10 |");
    expect(body).toContain("| Web（HTML） | 0 | 0 | 0 | 5 | 3 | 0 | 8 |");
    expect(body).toContain("| REST | 8 | 2 | 25% |");
    expect(body).toContain("| 検索 | 18 |");
    expect(body).toContain("| カレンダー登録対象（催し数） | 3 |");
    expect(body).toContain("合計 27 件。");
  });
});
