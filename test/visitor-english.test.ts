// 訪日旅行者向けの英語の案内（#172）: 英語の地域名で引けて、会場の住所・経路の案内・公式の出典が返る
import { describe, it, expect } from "vitest";
import { createTestDb } from "../scripts/sqlite-d1";
import { handleApi } from "../src/api/routes";
import { storeEvents, loadLookup } from "../src/ingest/store";
import type { SourceRow } from "../src/db";
import type { Env } from "../src/env";

const base = "https://expograph.example";

describe("英語の地域名での検索", () => {
  it("area=Kyoto で京都の催しを引くと、会場の住所・経路の案内・公式ページが付く", async () => {
    const db = createTestDb();
    const src = (await db.prepare("SELECT * FROM sources WHERE id = 's-miyakomesse'").first<SourceRow>())!;
    await storeEvents(db, src, [{ name: "京の甘いもん市", start: "2099-02-27", end: "2099-02-28", url: "https://www.miyakomesse.jp/event/1/", extractor: "html:blocks" }], src.url, await loadLookup(db));
    const env = { DB: db, PUBLIC_BASE_URL: base } as Env;
    const res = await handleApi(new Request(`${base}/v1/events?area=Kyoto&from=2099-02-27&to=2099-02-28`), env);
    const body = (await res!.json()) as { items: any[] };
    expect(body.items.map((e) => e.name)).toEqual(["京の甘いもん市"]);
    const e = body.items[0];
    expect(e.venue.address).toMatch(/京都/);
    expect(e.venue.transit_url).toMatch(/^https:\/\/www\.google\.com\/maps\/dir\//);
    expect(e.url).toBe("https://www.miyakomesse.jp/event/1/");
  });

  it("英語の llms.en.txt に訪日客向けの例がある", async () => {
    const env = { DB: createTestDb(), PUBLIC_BASE_URL: base } as Env;
    const text = await (await handleApi(new Request(`${base}/llms.en.txt`), env))!.text();
    expect(text).toContain("Example for visitors to Japan");
    expect(text).toContain("venue.transit_url");
  });
});
