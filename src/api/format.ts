import { addDays } from "../lib/time";
// API の出力形式（自前の JSON、エージェント向けの要約、schema.org の JSON-LD）。
import type { EventWithVenue } from "./search";
import { genreById } from "../ingest/classify";
import { parseJsonArray } from "../db";

export function isoStart(e: EventWithVenue): string {
  return e.start_time ? `${e.start_date}T${e.start_time}:00+09:00` : e.start_date;
}
export function isoEnd(e: EventWithVenue): string {
  if (e.end_time === "24:00") return addDays(e.end_date, 1) + "T00:00:00+09:00";
  return e.end_time ? `${e.end_date}T${e.end_time}:00+09:00` : e.end_date;
}

export function dateLabel(e: EventWithVenue): string {
  const s = e.start_date + (e.start_time ? ` ${e.start_time}` : "");
  if (e.start_date === e.end_date) return e.end_time ? `${s}〜${e.end_time}` : s;
  return `${s}〜${e.end_date}`;
}

export interface OffersOut {
  price_min?: number;
  price_max?: number;
  currency?: string;
  availability?: "available" | "limited" | "sold_out" | "presale" | "ended";
  sales_start?: string;
  sales_end?: string;
}

export function parseOffers(e: Pick<EventWithVenue, "offers">): OffersOut | null {
  if (!e.offers) return null;
  try {
    const v = JSON.parse(e.offers);
    return v && typeof v === "object" ? (v as OffersOut) : null;
  } catch {
    return null;
  }
}

const SCHEMA_AVAILABILITY: Record<string, string> = {
  available: "https://schema.org/InStock",
  limited: "https://schema.org/LimitedAvailability",
  sold_out: "https://schema.org/SoldOut",
  presale: "https://schema.org/PreSale",
  ended: "https://schema.org/Discontinued",
};

/** schema.org の Offer。申込先・購入先か、価格・受付状況のどれかが分かったときだけ返す（購入するエージェントへの引き渡し、#68） */
export function toSchemaOffers(e: EventWithVenue): Record<string, unknown>[] | undefined {
  const o = parseOffers(e);
  const url = e.ticket_url ?? e.registration_url ?? undefined;
  if (!url && !o) return undefined;
  const offer: Record<string, unknown> = { "@type": "Offer", url };
  if (o?.price_min !== undefined) {
    if (o.price_max !== undefined && o.price_max !== o.price_min) {
      offer["@type"] = "AggregateOffer";
      offer.lowPrice = o.price_min;
      offer.highPrice = o.price_max;
    } else offer.price = o.price_min;
    offer.priceCurrency = o.currency ?? "JPY";
  } else if (!e.ticket_url && e.registration_url && e.admission === "free") {
    offer.price = 0;
    offer.priceCurrency = "JPY";
  }
  if (o?.availability) offer.availability = SCHEMA_AVAILABILITY[o.availability];
  if (o?.sales_start) offer.validFrom = o.sales_start;
  if (o?.sales_end) offer.validThrough = o.sales_end;
  return [offer];
}

/** Public destination only. Venue coordinates are not entrance coordinates. */
export function transitUrl(name: string | null, address: string | null, lat: number | null, lng: number | null): string | null {
  const destination = address?.trim()
    ? [address.trim(), name?.trim()].filter(Boolean).join(" ")
    : lat != null && lng != null && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
      ? `${lat},${lng}` : null;
  if (!destination) return null;
  const query = new URLSearchParams({ api: "1", destination, travelmode: "transit" });
  const url = "https://www.google.com/maps/dir/?" + query;
  return url.length <= 2048 ? url : null;
}

export function eventTransitUrl(e: EventWithVenue) {
  return e.venue_id && e.attendance_mode !== "online" ? transitUrl(e.v_name, e.v_address, e.v_lat, e.v_lng) : null;
}

export function toEventJson(e: EventWithVenue, base: string) {
  const genres = parseJsonArray(e.genres);
  return {
    id: e.id,
    name: e.name,
    summary: e.summary,
    status: e.status,
    start_date: e.start_date,
    end_date: e.end_date,
    start_time: e.start_time,
    end_time: e.end_time,
    all_day: !e.start_time,
    timezone: e.timezone,
    start: isoStart(e),
    end: isoEnd(e),
    venue: e.venue_id
      ? { id: e.venue_id, name: e.v_name, address: e.v_address, lat: e.v_lat, lng: e.v_lng, area_id: e.v_area_id, url: e.v_url, geo_precision: e.v_geo_precision ?? null, transit_url: eventTransitUrl(e) }
      : e.venue_name
        ? { id: null, name: e.venue_name }
        : null,
    hall: e.hall,
    pref_code: e.pref_code,
    // 保留の理由（?pending=include / only のときだけ現れる。long_period: 会期が 1 年を超え、別のサイトで未確認）
    ...(e.hold_reason ? { hold_reason: e.hold_reason } : {}),
    organizer: e.organizer_id ? { id: e.organizer_id, name: e.o_name, url: e.o_url } : e.organizer_name ? { id: null, name: e.organizer_name } : null,
    genres: genres.map((g) => ({ id: g, name: genreById(g)?.name ?? g })),
    primary_genre: e.primary_genre,
    audience: e.audience,
    admission: e.admission,
    attendance_mode: e.attendance_mode,
    url: e.url,
    // 申込・購入（#68）。公式ページが構造化して示したときだけ値が入る。申し込み・購入は利用者のエージェントが行う
    ticket_url: e.ticket_url ?? null,
    registration_url: e.registration_url ?? null,
    offers: parseOffers(e),
    source_url: e.source_url,
    fetched_at: e.fetched_at,
    confidence: e.confidence,
    source_count: e.source_count,
    // 駅・徒歩分数で絞ったときだけ: 当てはまった経路（駅・路線・徒歩分数・出典）（#163）
    ...(e.access_match ? { access_match: e.access_match } : {}),
    updated_at: e.updated_at,
    links: {
      self: `${base}/v1/events/${e.id}`,
      jsonld: `${base}/v1/events/${e.id}?format=jsonld`,
      ics: `${base}/v1/events/${e.id}.ics`,
      share: `${base}/v1/events/${e.id}/share.txt`,
      google_calendar: googleCalendarUrl(e),
    },
  };
}

/** エージェントが少ないトークンで読めるよう、1 件 1 行の要約にする */
export function toSummaryLine(e: EventWithVenue): string {
  const venue = e.v_name ?? e.venue_name ?? (e.attendance_mode === "online" ? "オンライン" : "会場不明");
  const genres = parseJsonArray(e.genres).slice(0, 3).join(",");
  const status = e.status !== "scheduled" ? ` [${e.status}]` : "";
  return `${e.id} | ${dateLabel(e)} | ${e.name}${status} | ${venue}${e.hall && !venue.includes(e.hall) ? `（${e.hall}）` : ""} | ${genres || "-"} | 照合度${e.confidence}${e.source_count && e.source_count > 1 ? `(${e.source_count}ソース)` : ""} | ${e.url ?? e.source_url}`;
}

export function toSummaryJson(e: EventWithVenue) {
  return {
    id: e.id,
    name: e.name,
    dates: dateLabel(e),
    status: e.status,
    venue: e.v_name ?? e.venue_name ?? null,
    pref_code: e.pref_code,
    genres: parseJsonArray(e.genres),
    url: e.url ?? e.source_url,
    confidence: e.confidence,
  };
}

const SCHEMA_STATUS: Record<string, string> = {
  scheduled: "https://schema.org/EventScheduled",
  cancelled: "https://schema.org/EventCancelled",
  postponed: "https://schema.org/EventPostponed",
};
const SCHEMA_MODE: Record<string, string> = {
  offline: "https://schema.org/OfflineEventAttendanceMode",
  online: "https://schema.org/OnlineEventAttendanceMode",
  mixed: "https://schema.org/MixedEventAttendanceMode",
};

export function toJsonLd(e: EventWithVenue, base: string) {
  const primary = e.primary_genre ? genreById(e.primary_genre) : undefined;
  const top = primary?.parent_id ? genreById(primary.parent_id) : primary;
  const type = top?.schema_type ?? "Event";
  const location =
    e.attendance_mode === "online"
      ? { "@type": "VirtualLocation", url: e.url }
      : {
          "@type": "Place",
          name: e.v_name ?? e.venue_name ?? undefined,
          address: e.v_address ? { "@type": "PostalAddress", streetAddress: e.v_address, addressCountry: "JP" } : undefined,
          geo: e.v_lat !== null && e.v_lng !== null ? { "@type": "GeoCoordinates", latitude: e.v_lat, longitude: e.v_lng } : undefined,
        };
  return {
    "@context": "https://schema.org",
    "@type": type,
    "@id": `${base}/v1/events/${e.id}`,
    name: e.name,
    description: e.summary ?? undefined,
    startDate: isoStart(e),
    endDate: isoEnd(e),
    eventStatus: SCHEMA_STATUS[e.status] ?? SCHEMA_STATUS.scheduled,
    eventAttendanceMode: SCHEMA_MODE[e.attendance_mode] ?? SCHEMA_MODE.offline,
    location,
    organizer: e.o_name ?? e.organizer_name ? { "@type": "Organization", name: e.o_name ?? e.organizer_name, url: e.o_url ?? undefined } : undefined,
    url: e.url ?? undefined,
    isAccessibleForFree: e.admission === "free" ? true : undefined,
    offers: toSchemaOffers(e),
    additionalProperty: [
      { "@type": "PropertyValue", name: "genres", value: parseJsonArray(e.genres).join(",") },
      { "@type": "PropertyValue", name: "area_id", value: e.v_area_id ?? (e.pref_code ? `jp-${e.pref_code}` : null) },
      { "@type": "PropertyValue", name: "confidence", value: e.confidence },
      { "@type": "PropertyValue", name: "source_url", value: e.source_url },
      { "@type": "PropertyValue", name: "fetched_at", value: e.fetched_at },
    ],
  };
}

export function googleCalendarUrl(e: EventWithVenue): string {
  const fmt = (d: string) => d.replace(/-/g, "");
  let dates: string;
  if (e.start_time) {
    const st = `${fmt(e.start_date)}T${e.start_time.replace(":", "")}00`;
    const et = e.end_time === "24:00" ? `${fmt(addDays(e.end_date, 1))}T000000` : `${fmt(e.end_date)}T${(e.end_time ?? e.start_time).replace(":", "")}00`;
    dates = `${st}/${et}`;
  } else {
    const d = new Date(e.end_date + "T00:00:00Z");
    d.setUTCDate(d.getUTCDate() + 1);
    dates = `${fmt(e.start_date)}/${fmt(d.toISOString().slice(0, 10))}`;
  }
  const u = new URL("https://calendar.google.com/calendar/render");
  u.searchParams.set("action", "TEMPLATE");
  u.searchParams.set("text", e.name);
  u.searchParams.set("dates", dates);
  if (e.start_time) u.searchParams.set("ctz", "Asia/Tokyo");
  const loc = [e.v_name ?? e.venue_name, e.v_address].filter(Boolean).join(" ");
  if (loc) u.searchParams.set("location", loc);
  u.searchParams.set("details", `${e.summary ?? ""}\n${e.url ?? e.source_url}`);
  return u.toString();
}
