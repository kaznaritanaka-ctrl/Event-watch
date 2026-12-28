// schema.org/Event の JSON-LD を読む（LLM 不要で正確）。
import { parse } from "node-html-parser";
import type { RawEvent, RawOffers, ExtractContext } from "../types";
import { isoToJst } from "../../lib/time";
import { cleanText } from "../../lib/text";

const EVENT_TYPES = /^(Event|BusinessEvent|ChildrensEvent|ComedyEvent|CourseInstance|DanceEvent|DeliveryEvent|EducationEvent|EventSeries|ExhibitionEvent|Festival|FoodEvent|Hackathon|LiteraryEvent|MusicEvent|PublicationEvent|SaleEvent|ScreeningEvent|SocialEvent|SportsEvent|TheaterEvent|VisualArtsEvent)$/;

function asArray<T>(x: T | T[] | undefined | null): T[] {
  if (x === undefined || x === null) return [];
  return Array.isArray(x) ? x : [x];
}

function typesOf(node: any): string[] {
  return asArray(node?.["@type"]).map((t: any) => String(t).replace(/^https?:\/\/schema\.org\//, ""));
}

function collectNodes(data: any, out: any[]) {
  if (!data || typeof data !== "object") return;
  if (Array.isArray(data)) {
    for (const d of data) collectNodes(d, out);
    return;
  }
  if (typesOf(data).some((t) => EVENT_TYPES.test(t))) out.push(data);
  if (data["@graph"]) collectNodes(data["@graph"], out);
  for (const k of ["subEvent", "subEvents", "itemListElement", "item", "mainEntity", "event", "events"]) {
    if (data[k]) collectNodes(data[k], out);
  }
}

function text(x: any): string | undefined {
  if (x === undefined || x === null) return undefined;
  if (typeof x === "string") return cleanText(x) || undefined;
  if (Array.isArray(x)) return text(x[0]);
  if (typeof x === "object") return text(x.name ?? x["@value"]);
  return String(x);
}

function addressText(a: any): string | undefined {
  if (!a) return undefined;
  if (typeof a === "string") return cleanText(a);
  const parts = [a.postalCode ? `〒${a.postalCode}` : "", a.addressRegion, a.addressLocality, a.streetAddress].filter(Boolean);
  return parts.length ? cleanText(parts.join(" ")) : undefined;
}

const AVAILABILITY: [RegExp, NonNullable<RawOffers["availability"]>][] = [
  [/SoldOut|OutOfStock/, "sold_out"],
  [/Discontinued/, "ended"],
  [/PreOrder|PreSale/, "presale"],
  [/LimitedAvailability/, "limited"],
  [/InStock|OnlineOnly|InStoreOnly|BackOrder/, "available"],
];

function priceOf(x: unknown): number | undefined {
  if (x === undefined || x === null || x === "") return undefined;
  const n = typeof x === "number" ? x : Number(String(x).replace(/[,，\s円¥￥]/g, ""));
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

function httpOnly(u: unknown, base: string): string | undefined {
  if (typeof u !== "string" || !u.trim()) return undefined;
  try {
    const r = new URL(u.trim(), base);
    return r.protocol === "http:" || r.protocol === "https:" ? r.toString() : undefined;
  } catch {
    return undefined;
  }
}

/**
 * schema.org の offers（Offer / AggregateOffer）を読む（#68）。
 * 全部 0 円なら申込先、それ以外は購入先として扱う。催しのページ自身を指す URL は情報にならないので入れない
 */
export function mapOffers(offersNode: unknown, eventUrl: string | undefined, ctx: ExtractContext, freeHint = false): RawOffers | undefined {
  const offers = asArray(offersNode as any).filter((o: any) => o && typeof o === "object");
  if (!offers.length) return undefined;
  const prices: number[] = [];
  const currencies = new Set<string>();
  const avail: string[] = [];
  const starts: string[] = [];
  const ends: string[] = [];
  let url: string | undefined;
  for (const o of offers as any[]) {
    for (const p of [o.price, o.lowPrice, o.highPrice]) {
      const n = priceOf(p);
      if (n !== undefined) prices.push(n);
    }
    if (typeof o.priceCurrency === "string" && /^[A-Z]{3}$/.test(o.priceCurrency.trim())) currencies.add(o.priceCurrency.trim());
    if (o.availability) avail.push(String(o.availability));
    const vf = o.validFrom ? isoToJst(String(o.validFrom).trim()) : null;
    const vt = o.validThrough ? isoToJst(String(o.validThrough).trim()) : null;
    if (vf) starts.push(vf.date);
    if (vt) ends.push(vt.date);
    url ??= httpOnly(o.url, ctx.url);
  }
  if (url && eventUrl && url.replace(/[#?].*$/, "").replace(/\/$/, "") === eventUrl.replace(/[#?].*$/, "").replace(/\/$/, "")) url = undefined;
  const out: RawOffers = {};
  const free = prices.length ? prices.every((p) => p === 0) : freeHint;
  if (url) {
    if (free) out.registrationUrl = url;
    else out.ticketUrl = url;
  }
  if (prices.length) {
    out.priceMin = Math.min(...prices);
    out.priceMax = Math.max(...prices);
  }
  if (currencies.size === 1) out.currency = [...currencies][0];
  // 席種ごとに違うときは、1 つでも受付中なら受付中とみなす（全部完売のときだけ完売）
  const kinds = avail.map((a) => AVAILABILITY.find(([re]) => re.test(a))?.[1]).filter((k): k is NonNullable<RawOffers["availability"]> => !!k);
  if (kinds.length) {
    for (const k of ["available", "limited", "presale", "sold_out", "ended"] as const) {
      if (kinds.includes(k)) {
        out.availability = k;
        break;
      }
    }
  }
  if (starts.length) out.salesStart = starts.sort()[0];
  if (ends.length) out.salesEnd = ends.sort().at(-1);
  return Object.keys(out).length ? out : undefined;
}

export function mapJsonLdEvent(node: any, ctx: ExtractContext): RawEvent | null {
  const name = text(node.name);
  if (!name || !node.startDate) return null;
  const s = isoToJst(String(node.startDate).trim());
  if (!s) return null;
  const e = node.endDate ? isoToJst(String(node.endDate).trim()) : null;

  const locs = asArray(node.location);
  const place = locs.find((l: any) => typesOf(l).some((t) => t !== "VirtualLocation")) ?? (typeof locs[0] === "string" ? { name: locs[0] } : undefined);
  const virtual = locs.some((l: any) => typesOf(l).includes("VirtualLocation"));
  const mode = String(node.eventAttendanceMode ?? "");
  const attendanceMode: RawEvent["attendanceMode"] = /Mixed/.test(mode) ? "mixed" : /Online/.test(mode) ? "online" : virtual && !place ? "online" : virtual ? "mixed" : "offline";
  const statusStr = String(node.eventStatus ?? "");
  const status: RawEvent["status"] = /Cancel/.test(statusStr) ? "cancelled" : /Postpon|Rescheduled/.test(statusStr) ? "postponed" : "scheduled";

  const offers = asArray(node.offers);
  let admission: RawEvent["admission"] = "unknown";
  if (offers.length) {
    const prices = offers.map((o: any) => Number(o?.price)).filter((p) => !Number.isNaN(p));
    if (prices.length && prices.every((p) => p === 0)) admission = "free";
    else if (prices.some((p) => p > 0)) admission = "paid";
  }
  // 価格の無い Offer（申込先だけ）のときも isAccessibleForFree を見る
  if (admission === "unknown" && (node.isAccessibleForFree === true || node.isAccessibleForFree === "true")) admission = "free";

  const geo = place?.geo;
  const url = text(node.url) ?? undefined;
  const absUrl = url ? httpOnly(url, ctx.url) : undefined;
  const offerInfo = mapOffers(node.offers, absUrl, ctx, admission === "free");
  return {
    name,
    start: s.date,
    end: e?.date ?? s.date,
    startTime: s.time,
    endTime: e?.time ?? null,
    url: url ? new URL(url, ctx.url).toString() : undefined,
    venueName: text(place?.name),
    address: addressText(place?.address),
    lat: geo?.latitude !== undefined ? Number(geo.latitude) : undefined,
    lng: geo?.longitude !== undefined ? Number(geo.longitude) : undefined,
    organizerName: text(asArray(node.organizer)[0]),
    hints: typesOf(node).filter((t) => t !== "Event"),
    externalId: text(node["@id"]) ?? undefined,
    attendanceMode,
    status,
    admission,
    ...(offerInfo ? { offers: offerInfo } : {}),
    extractor: "jsonld",
  };
}

export function extractJsonLd(html: string, ctx: ExtractContext): RawEvent[] {
  const root = parse(html, { blockTextElements: { script: true } });
  const nodes: any[] = [];
  for (const el of root.querySelectorAll('script[type="application/ld+json"]')) {
    const raw = el.rawText.trim();
    if (!raw) continue;
    try {
      collectNodes(JSON.parse(raw), nodes);
    } catch {
      // 壊れた JSON-LD は飛ばす
    }
  }
  return nodes.map((n) => mapJsonLdEvent(n, ctx)).filter((x): x is RawEvent => x !== null);
}
