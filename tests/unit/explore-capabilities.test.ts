// @vitest-environment node
import { PgDialect } from "drizzle-orm/pg-core";
import { sql, type SQL } from "drizzle-orm";
import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  enabled: true,
  queries: [] as { kind: string; where: SQL; order: SQL[] }[],
  bookableRows: [] as unknown[],
  dataRows: [] as unknown[],
  fail: false,
  db: {} as unknown,
}));
vi.mock("@/server/business-onboarding", () => ({ bookingLaunchEnabled: async () => state.enabled }));
vi.mock("@/server/exchange-rates", () => ({ getExchangeRates: vi.fn(), SUPPORTED_CURRENCIES: ["USD"] }));
vi.mock("@/server/db", () => ({ createDb: () => state.db }));
import { getExploreData, loadExploreCapabilities, searchListings, countListings } from "@/server/listings-search";
import { parseListingFilters } from "@/lib/listing-filters";

class Query {
  predicate: SQL = sql`true`; order: SQL[] = [];
  constructor(private kind: "list" | "count" | "bookable" | "data" | "island") {}
  from() { return this; } innerJoin() { return this; } limit() { return this; } offset() { return this; }
  where(value: SQL) { this.predicate = value; return this; }
  orderBy(...order: SQL[]) { this.order = order; return this; }
  then(resolve: (value: unknown[]) => unknown, reject: (error: unknown) => unknown) {
    state.queries.push({ kind: this.kind, where: this.predicate, order: this.order });
    if (state.fail && (this.kind === "bookable" || this.kind === "data")) return Promise.reject(new Error("capability read failed")).then(resolve, reject);
    const rows = this.kind === "count" ? [{ count: 0 }] : this.kind === "bookable" ? state.bookableRows : this.kind === "data" ? state.dataRows : [];
    return Promise.resolve(rows).then(resolve, reject);
  }
}
const filters = (query = "") => parseListingFilters(new URLSearchParams(query));
const compile = (expression: SQL) => new PgDialect().sqlToQuery(expression);

beforeEach(() => {
  state.enabled = true; state.queries = []; state.fail = false;
  state.bookableRows = []; state.dataRows = [{ amenityData: false, durationData: false }];
  state.db = {
    select: (fields: Record<string, unknown>) => new Query("count" in fields ? "count" : "amenityData" in fields ? "data" : "name" in fields ? "island" : "list"),
    selectDistinct: () => new Query("bookable"),
    selectDistinctOn: () => new Query("list"),
  };
});

it("casts the json column before the amenity containment test in both list and count", async () => {
  await searchListings(filters("type=stay&amenities=pool")); await countListings(filters("type=stay&amenities=pool"));
  for (const query of state.queries) {
    const where = compile(query.where);
    expect(where.sql).toContain(`("listings"."type_data")::jsonb->'amenities' @>`);
    expect(where.params).toContain('["pool"]');
  }
});

it("ranks bookable, then ownership-verified listings ahead of the directory under Recommended", async () => {
  await searchListings(filters("island=dominican-republic&type=tour"));
  const order = state.queries[0].order.map((part) => compile(part).sql);
  expect(order[0]).toContain("vakaygo_listing_bookable"); expect(order[0]).toMatch(/DESC$/);
  expect(order[1]).toContain("vakaygo_listing_claim_verified"); expect(order[1]).toMatch(/DESC$/);
  expect(order[2]).toContain('"is_featured"');
});

it("ranks paid availability for the requested party inside each text match tier, without filtering out the directory", async () => {
  await searchListings(filters("q=sunset+cruise&guests=3"));
  const query = state.queries[0];
  const [text, booking, claim] = query.order.map(compile);
  expect(text.sql).toContain("ILIKE");
  expect(booking.sql).toMatch(/vakaygo_listing_bookable[\s\S]+THEN[\s\S]+vakaygo_booking_dates_available[\s\S]+THEN 2 ELSE 1 END\s+ELSE 0 END DESC/);
  expect(booking.sql).toContain("slot.date <");
  expect(booking.sql).toContain("::date + 30");
  expect(booking.sql).toContain("pricing_rules");
  expect(booking.sql).toContain("->>'demo'");
  expect(booking.sql).toContain("->>'unclaimed'");
  expect(booking.params).toContain(3);
  expect(claim.sql).toContain("vakaygo_listing_claim_verified");
  expect(compile(query.where).sql).not.toContain("vakaygo_booking_dates_available");
  expect(compile(query.order.at(-1)!).sql).toContain('"listings"."id" asc');
});

it("checks the requested date in list and count, even beyond the recommended 30 days", async () => {
  const f = filters("type=stay&date=2099-12-24&guests=2");
  await searchListings(f); await countListings(f);
  const [list, count] = state.queries;
  const where = compile(list.where);
  expect(where).toEqual(compile(count.where));
  expect(where.params).toEqual(expect.arrayContaining(["2099-12-24", 2]));
  expect(where.sql).toContain("vakaygo_booking_dates_available");
  expect(where.sql).toContain('"min_stay"');
  expect(where.sql).toContain('"advance_notice"');
  expect(where.sql).not.toContain("::date + 30");
  const rank = compile(list.order[0]).sql;
  expect(rank).toContain("pricing_rules");
  expect(rank).not.toContain("vakaygo_booking_dates_available");
});

it("keeps text relevance first and never ranks on bookability while bookings are disabled", async () => {
  state.enabled = false;
  await searchListings(filters("q=sunset cruise"));
  const order = state.queries[0].order.map((part) => compile(part).sql);
  expect(order[0]).toContain("ILIKE");
  expect(order[1]).toContain("vakaygo_listing_claim_verified");
  expect(order.join(" ")).not.toContain("vakaygo_listing_bookable");
  expect(order.join(" ")).not.toContain("vakaygo_booking_dates_available");
});

it.each(["rating", "most-reviews", "newest"])("leaves explicit sort %s alone", async sort => {
  await searchListings(filters("sort=" + sort));
  const order = state.queries[0].order.map((part) => compile(part).sql).join(" ");
  expect(order).not.toContain("vakaygo_listing_claim_verified");
  expect(order).not.toContain("vakaygo_booking_dates_available");
});

it("reports no online-booking scope and no optional data for today's catalogue", async () => {
  expect(await loadExploreCapabilities()).toEqual({ bookable: [], amenityData: false, durationData: false });
  const bookable = state.queries.find((query) => query.kind === "bookable")!;
  const where = compile(bookable.where).sql;
  expect(where).toContain('"activated_at" is not null'); expect(where).toContain("vakaygo_listing_bookable");
});

it("lists each destination and type that takes online bookings, and the data flags", async () => {
  state.bookableRows = [{ island: "dominican-republic", type: "tour" }];
  state.dataRows = [{ amenityData: true, durationData: false }];
  expect(await loadExploreCapabilities()).toEqual({ bookable: [{ island: "dominican-republic", type: "tour" }], amenityData: true, durationData: false });
});

it("does not look for bookable listings while bookings are disabled", async () => {
  state.enabled = false; state.bookableRows = [{ island: "dominican-republic", type: "tour" }];
  expect((await loadExploreCapabilities()).bookable).toEqual([]);
  expect(state.queries.some((query) => query.kind === "bookable")).toBe(false);
});

it("still renders the page with the optional controls hidden when the capability read fails", async () => {
  state.fail = true;
  const data = await getExploreData("key", filters("island=grenada"));
  expect(data.capabilities).toEqual({ bookable: [], amenityData: false, durationData: false });
  expect(data.totalCount).toBe(0);
});
