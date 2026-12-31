// 申込・購入の情報（#68）: schema.org の offers と勉強会 API の定員を読み、API と JSON-LD に出す
import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb } from "../scripts/sqlite-d1";
import { extractJsonLd, mapOffers } from "../src/ingest/extract/jsonld";
import { mapConnpass } from "../src/ingest/extract/apis";
import { crawlSource } from "../src/ingest/crawl";
import { handleApi } from "../src/api/routes";
import type { Env } from "../src/env";
import type { SourceRow } from "../src/db";

const ctx = { url: "https://hall.example/events/", refDate: "2026-12-29" };

describe("offers を読む", () => {
  it("有料の Offer は購入先・価格・受付状況・販売期間にする", () => {
    const o = mapOffers(
      [
        { "@type": "Offer", url: "https://ticket.example/buy/123", price: "3,000", priceCurrency: "JPY", availability: "https://schema.org/InStock", validFrom: "2027-01-10T10:00:00+09:00" },
        { "@type": "Offer", url: "https://ticket.example/buy/123", price: 5000, priceCurrency: "JPY", availability: "https://schema.org/SoldOut", validThrough: "2027-03-01T23:59:00+09:00" },
      ],
      "https://hall.example/events/1",
      ctx,
    );
    expect(o).toEqual({ ticketUrl: "https://ticket.example/buy/123", priceMin: 3000, priceMax: 5000, currency: "JPY", availability: "available", salesStart: "2027-01-10", salesEnd: "2027-03-01" });
  });

  it("全部 0 円なら申込先として扱い、全席完売なら sold_out", () => {
    const o = mapOffers({ "@type": "Offer", url: "/entry", price: 0, availability: "SoldOut" }, undefined, ctx);
    expect(o).toEqual({ registrationUrl: "https://hall.example/entry", priceMin: 0, priceMax: 0, availability: "sold_out" });
  });

  it("催しのページ自身を指す URL と javascript: は入れない。AggregateOffer の幅も読む", () => {
    expect(mapOffers({ "@type": "Offer", url: "https://hall.example/events/1/" }, "https://hall.example/events/1", ctx)).toBeUndefined();
    expect(mapOffers({ "@type": "AggregateOffer", url: "javascript:alert(1)", lowPrice: "1000", highPrice: "8000" }, undefined, ctx)).toEqual({ priceMin: 1000, priceMax: 8000 });
  });

  it("JSON-LD の催しに offers を付ける", () => {
    const html = `<script type="application/ld+json">${JSON.stringify({
      "@context": "https://schema.org",
      "@type": "ExhibitionEvent",
      name: "春の技術展",
      startDate: "2027-04-10",
      endDate: "2027-04-12",
      url: "https://hall.example/events/1",
      location: { "@type": "Place", name: "展示場" },
      isAccessibleForFree: true,
      offers: { "@type": "Offer", url: "https://reg.example/spring", availability: "https://schema.org/InStock" },
    })}</script>`;
    const [e] = extractJsonLd(html, ctx);
    expect(e.admission).toBe("free");
    expect(e.offers).toEqual({ registrationUrl: "https://reg.example/spring", availability: "available" });
  });

  it("connpass は申込ページと、定員に達したかを渡す", () => {
    const [full, open] = mapConnpass({
      events: [
        { id: 1, title: "勉強会A", started_at: "2027-02-01T19:00:00+09:00", url: "https://a.connpass.com/event/1/", limit: 30, accepted: 30 },
        { id: 2, title: "勉強会B", started_at: "2027-02-02T19:00:00+09:00", url: "https://a.connpass.com/event/2/", limit: 0, accepted: 5 },
      ],
    });
    expect(full.offers).toEqual({ registrationUrl: "https://a.connpass.com/event/1/", availability: "sold_out" });
    expect(open.offers).toEqual({ registrationUrl: "https://a.connpass.com/event/2/" });
  });
});

describe("保存と出力", () => {
  let env: Env;
  beforeEach(() => {
    env = { DB: createTestDb(), PUBLIC_BASE_URL: "https://expograph.example", CONTACT_URL: "https://expograph.example/about" } as Env;
  });

  const page = (availability: string) =>
    `<html><body><script type="application/ld+json">${JSON.stringify({
      "@context": "https://schema.org",
      "@type": "ExhibitionEvent",
      name: "国際ロボット技術展",
      startDate: "2027-05-10",
      endDate: "2027-05-12",
      url: "https://hall.example/events/robot",
      location: { "@type": "Place", name: "神戸国際展示場" },
      offers: { "@type": "Offer", url: "https://ticket.example/robot", price: 2000, priceCurrency: "JPY", availability: `https://schema.org/${availability}` },
    })}</script></body></html>`;

  function fakeFetch(body: () => string) {
    return async (input: Request | string) => {
      const url = typeof input === "string" ? input : input.url;
      if (url.endsWith("/robots.txt")) return new Response("User-agent: *\nAllow: /\n");
      return new Response(body(), { headers: { "content-type": "text/html; charset=utf-8" } });
    };
  }

  it("購入先と受付状況を保存し、完売になったら変更として記録する。API と JSON-LD に出す", async () => {
    const base = "https://hall.example/events/";
    await env.DB.prepare("INSERT INTO sources (id, name, kind, url, venue_id, config, status, tos_status, frequency_hours, priority, consecutive_failures) VALUES ('s-test-offers', 's-test-offers', 'html', ?1, 'v-kobe-exhibition', '{}', 'active', 'ok', 24, 1, 0)")
      .bind(base)
      .run();
    const source = async () => (await env.DB.prepare("SELECT * FROM sources WHERE id = 's-test-offers'").first<SourceRow>())!;
    let avail = "InStock";
    const noSleep = async () => {};
    await crawlSource(env, await source(), { fetchFn: fakeFetch(() => page(avail)), budget: { remaining: 45 }, sleep: noSleep });
    const row = await env.DB.prepare("SELECT id, ticket_url, registration_url, offers FROM events WHERE name = '国際ロボット技術展'").first<{ id: string; ticket_url: string; registration_url: string | null; offers: string }>();
    expect(row!.ticket_url).toBe("https://ticket.example/robot");
    expect(row!.registration_url).toBeNull();
    expect(JSON.parse(row!.offers)).toEqual({ price_min: 2000, price_max: 2000, currency: "JPY", availability: "available" });

    avail = "SoldOut";
    await crawlSource(env, await source(), { fetchFn: fakeFetch(() => page(avail)), budget: { remaining: 45 }, sleep: noSleep, force: true });
    const change = await env.DB.prepare("SELECT fields FROM event_changes WHERE event_id = ?1 AND change_type = 'updated' ORDER BY changed_at DESC").bind(row!.id).first<string>("fields");
    expect(JSON.parse(change!)).toContain("availability");

    const res = await handleApi(new Request(`https://expograph.example/v1/events/${row!.id}`), env);
    const body = (await res!.json()) as any;
    const ev = body.item ?? body;
    expect(ev.ticket_url).toBe("https://ticket.example/robot");
    expect(ev.offers.availability).toBe("sold_out");

    const ld = (await (await handleApi(new Request(`https://expograph.example/v1/events/${row!.id}?format=jsonld`), env))!.json()) as any;
    expect(ld.offers).toEqual([{ "@type": "Offer", url: "https://ticket.example/robot", price: 2000, priceCurrency: "JPY", availability: "https://schema.org/SoldOut" }]);
  });
});
