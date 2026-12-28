import { beforeEach, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { getTableName, type SQL, type Table } from "drizzle-orm";
const state = vi.hoisted(() => {
  const secret = "synthetic-current-session-secret-with-32-characters";
  process.env.AUTH_SECRET = secret;
  return { secret, token: "", user: { role: "operator", email: "owner@example.invalid", email_verified: true, session_version: 1 },
    matches: [] as { id: string; operatorId: string; status: string }[], selections: 0, updateAccepted: true,
    writes: [] as { values: Record<string, unknown>; sql: string; params: unknown[] }[], batches: [] as { values: Record<string, unknown>; sql: string; params: unknown[] }[][] };
});
const revalidateListing = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/lib/env", () => ({ env: { DATABASE_URL: "postgresql://synthetic.invalid/test" }, SESSION_SECRET: () => new TextEncoder().encode(state.secret) }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn() } }));
vi.mock("@/lib/revalidate-listing", () => ({ revalidateListing }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => state.token ? { value: state.token } : undefined }) }));
vi.mock("@neondatabase/serverless", () => ({ neon: () => async () => [state.user] }));
vi.mock("drizzle-orm/neon-http", () => ({ drizzle: () => ({
  select: () => {
    state.selections++;
    let table: Table, condition: SQL;
    const query = {
      from: (source: Table) => { table = source; return query; },
      innerJoin: () => query,
      where: (predicate: SQL) => { condition = predicate; return query; },
      limit: async () => state.matches, orderBy: async () => state.matches,
      for: (mode: string) => {
        const lock = { values: {}, table: getTableName(table), mode, ...new PgDialect().sqlToQuery(condition) };
        return Object.assign(Promise.resolve([{ id: state.matches[0].id }]), { write: lock });
      },
    };
    return query;
  },
  update: () => ({ set: (values: Record<string, unknown>) => ({ where: (condition: SQL) => {
    const compiled = new PgDialect().sqlToQuery(condition); const write = { values, sql: compiled.sql, params: compiled.params }; state.writes.push(write);
    return Object.assign(Promise.resolve(), { write, returning: () => Object.assign(Promise.resolve(state.updateAccepted ? [{ id: state.matches[0].id }] : []), { write }) });
  } }) }),
  batch: async (queries: (Promise<unknown> & { write: (typeof state.writes)[number] })[]) => { state.batches.push(queries.map(query => query.write)); return Promise.all(queries); },
}) }));
import { createSessionToken } from "@/server/session-validation";
import { GET as myListings } from "@/app/api/listings/my/route";
import { PATCH as updateListing } from "@/app/api/listings/[slug]/update/route";
const listingId = "30000000-0000-4000-8000-000000000009";
const operatorId = "20000000-0000-4000-8000-000000000009";
const request = (body: unknown = {}) => new Request("https://vakaygo.com/api/listings/synthetic/update", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
beforeEach(async () => {
  state.user = { role: "operator", email: "owner@example.invalid", email_verified: true, session_version: 1 };
  state.matches = [{ id: listingId, operatorId, status: "active" }]; state.selections = 0; state.writes = []; state.batches = []; state.updateAccepted = true;
  state.token = await createSessionToken({ id: operatorId, email: state.user.email, role: "operator", sessionVersion: 1 }); revalidateListing.mockClear();
});

it.each(["revoked epoch", "changed role", "unverified operator"])("rejects an otherwise signed token with %s before listing access or writes", async reason => {
  if (reason === "revoked epoch") state.user.session_version = 2;
  if (reason === "changed role") state.user.role = "traveler";
  if (reason === "unverified operator") state.user.email_verified = false;
  expect((await myListings()).status).toBe(401);
  expect((await updateListing(request({ title: "Changed" }), { params: Promise.resolve({ slug: listingId }) })).status).toBe(401);
  expect(state.selections).toBe(0); expect(state.writes).toHaveLength(0);
});

it("serves only current operator data with private cache policy and explicitly clears optional fields by exact ID", async () => {
  const listed = await myListings(); expect(listed.status).toBe(200); expect(listed.headers.get("cache-control")).toContain("no-store");
  const updated = await updateListing(request({ description: "", headline: "", address: "", parish: "" }), { params: Promise.resolve({ slug: listingId }) });
  expect(updated.status).toBe(200);
  expect(state.writes[0].values).toMatchObject({ description: null, headline: null, address: null, parish: null });
  expect(state.writes[0].params).toEqual([listingId, operatorId, "active", operatorId, 1, "operator"]);
  expect(state.writes[0].sql).toContain('"users"."email_verified"=true');
  expect(state.writes[0].sql).toContain('"users"."session_version"=');
  expect(revalidateListing).toHaveBeenCalledExactlyOnceWith(listingId);
});

it("rejects an owner or moderation change between initial reading and writing rather than reporting success", async () => {
  state.updateAccepted = false;
  const response = await updateListing(request({ title: "Changed" }), { params: Promise.resolve({ slug: listingId }) });
  expect(response.status).toBe(409); expect(state.writes[0].params).toContain(operatorId); expect(state.writes[0].params).toContain("active");
  expect(revalidateListing).not.toHaveBeenCalled();
});

const save = (body: unknown) => updateListing(request(body), { params: Promise.resolve({ slug: listingId }) });
const expectedPrice = { amount: 52.75, currency: "CAD", unit: "trip" };
const emptyPrice = { amount: null, currency: null, unit: null };
function expectPriceGuard(query: (typeof state.writes)[number], snapshot: typeof expectedPrice | typeof emptyPrice) {
  const { sql, params } = query;
  for (const key of ["amount", "currency", "unit"] as const) {
    const match = sql.match(new RegExp(`"listings"\\."price_${key}"\\s+is not distinct from\\s+\\$(\\d+)${key === "amount" ? "::numeric" : ""}`, "i"));
    expect(match, sql).not.toBeNull();
    expect(params[Number(match![1]) - 1]).toBe(snapshot[key]);
  }
}
function expectCapacityGuard(query: (typeof state.writes)[number], previous: number | null) {
  const match = query.sql.match(/"listings"\."max_guests"\s+is not distinct from\s+\$(\d+)::integer/i);
  expect(match, query.sql).not.toBeNull();
  expect(query.params[Number(match![1]) - 1]).toBe(previous);
  expect(query.values).not.toHaveProperty("expectedMaxGuests");
}
function expectListingLock(batch: (typeof state.batches)[number]) {
  expect(batch).toHaveLength(3);
  expect(batch[0]).toMatchObject({ table: "listings", mode: "update", sql: '"listings"."id" = $1', params: [listingId] });
}

it.each([
  [{ priceAmount: 0.5 }, "at least 1 US dollar"], [{ priceAmount: -20 }, "at least 1 US dollar"], [{ priceAmount: "NaN" }, "at least 1 US dollar"],
  [{ priceAmount: 100_000_000 }, "at least 1 US dollar"], [{ priceAmount: { amount: 5 } }, "at least 1 US dollar"],
  [{ maxGuests: 0 }, "whole number from 1 to 10,000"], [{ maxGuests: 2.5 }, "whole number from 1 to 10,000"], [{ maxGuests: "8" }, "whole number from 1 to 10,000"], [{ maxGuests: 10_001 }, "whole number from 1 to 10,000"],
  [{ cancellationPolicy: "whatever" }, "from the list"],
])("answers %j with what to correct instead of failing in the database", async (body, message) => {
  const response = await save(body);
  expect(response.status).toBe(400); expect((await response.json()).error).toContain(message); expect(state.writes).toHaveLength(0);
});

it.each([
  { priceAmount: 85 }, { priceAmount: null }, { priceAmount: 0 }, { priceUnit: "person" },
  { priceAmount: 85, maxGuests: 4, expectedPrice: null },
  { priceAmount: 85, expectedPrice: { amount: 52.75, currency: "CAD" } },
  { priceUnit: "person", expectedPrice: { ...expectedPrice, amount: "52.75" } },
  { priceAmount: 85, expectedPrice: { ...expectedPrice, currency: 42 } },
  { priceAmount: 85, expectedPrice: { ...expectedPrice, unit: false } },
])("refuses a price edit without a complete typed snapshot before any writes: %j", async body => {
  expect((await save(body)).status).toBe(409);
  expect(state.writes).toEqual([]);
  expect(state.batches).toEqual([]);
  expect(revalidateListing).not.toHaveBeenCalled();
});

it.each([{ priceAmount: 52.75, priceUnit: "trip" }, { priceUnit: "person" }])("guards unchanged and unit-only rates: %j", async body => {
  expect((await save({ ...body, expectedPrice })).status).toBe(200);
  expectPriceGuard(state.writes[0], expectedPrice);
  expect(state.writes[0].values).not.toHaveProperty("expectedPrice");
});

it("saves an emptied price, group size and policy as empty, so the old price does not stay on sale", async () => {
  expect((await save({ title: "Draft", priceAmount: null, expectedPrice, maxGuests: null, cancellationPolicy: null })).status).toBe(200);
  expectPriceGuard(state.writes[0], expectedPrice);
  expect(state.writes[0].values).toMatchObject({ title: "Draft", priceAmount: null, maxGuests: null, cancellationPolicy: null });
  expect((await save({ title: "Only the name" })).status).toBe(200); expect(state.writes.pop()!.values).not.toHaveProperty("priceAmount");
  expect((await save({ priceAmount: "0", expectedPrice: emptyPrice })).status).toBe(200); expect(state.writes[1].values.priceAmount).toBe("0");
  expectPriceGuard(state.writes[1], emptyPrice);
  expect(state.batches).toEqual([]);
});

it("moves the calendar to a new group size in the same transaction, before the old size is overwritten", async () => {
  expect((await save({ priceAmount: 85, priceUnit: "person", expectedPrice, maxGuests: 4 })).status).toBe(200);
  expect(state.batches).toHaveLength(1); expect(state.writes).toHaveLength(2);
  expectListingLock(state.batches[0]);
  const [, calendar, listing] = state.batches[0];
  expectPriceGuard(calendar, expectedPrice);
  expectPriceGuard(listing, expectedPrice);
  expect(calendar.values).toEqual({ spots: 4, spotsRemaining: 4 });
  expect(calendar.sql).toContain('"availability"."date" >= current_date');
  expect(calendar.sql).toContain(`"listings"."type" <> 'stay'`);
  // The same owner, status and session checks as the listing itself, so a refused save leaves the calendar alone.
  expect(calendar.params).toEqual(expect.arrayContaining([listingId, operatorId, "active"]));
  expect(calendar.sql).toContain('"users"."session_version"=');
  expect(listing.values).toMatchObject({ priceAmount: "85", maxGuests: 4 });
  expect(listing.sql).not.toContain('"max_guests"');
  state.updateAccepted = false;
  expect((await save({ maxGuests: 4 })).status).toBe(409);
  expectListingLock(state.batches[1]);
  expect(state.batches[1][2].sql).not.toContain('"price_amount"');
});

it.each([null, 6, 0, 10_001])("checks the original group size %s before both calendar and listing updates", async previous => {
  expect((await save({ priceAmount: 85, expectedPrice, maxGuests: 4, expectedMaxGuests: previous })).status).toBe(200);
  expectListingLock(state.batches[0]);
  for (const write of state.batches[0].slice(1)) {
    expectCapacityGuard(write, previous);
    expectPriceGuard(write, expectedPrice);
  }
});

it.each(["4", false, 1.5, 2_147_483_648, { guests: 3 }])("refuses a malformed group size snapshot %j before writes", async previous => {
  expect((await save({ maxGuests: 4, expectedMaxGuests: previous })).status).toBe(409);
  expect(state.writes).toEqual([]);
  expect(state.batches).toEqual([]);
  expect(revalidateListing).not.toHaveBeenCalled();
});

it("returns a conflict on a stale group size, including when clearing the limit", async () => {
  state.updateAccepted = false;
  for (const maxGuests of [4, null]) {
    const response = await save({ maxGuests, expectedMaxGuests: 6 });
    expect(response.status).toBe(409);
    expect((await response.json()).error).toContain("group size");
  }
  expect(state.batches).toHaveLength(1);
  expect(state.writes).toHaveLength(3);
  for (const write of state.writes) expectCapacityGuard(write, 6);
  expect(revalidateListing).not.toHaveBeenCalled();
});

it("returns a conflict without revalidation if the saved price changed during a group size edit", async () => {
  state.updateAccepted = false;
  expect((await save({ priceAmount: 70, expectedPrice, maxGuests: 3 })).status).toBe(409);
  expectListingLock(state.batches[0]);
  expectPriceGuard(state.batches[0][1], expectedPrice);
  expectPriceGuard(state.batches[0][2], expectedPrice);
  expect(revalidateListing).not.toHaveBeenCalled();
});

it("rejects an ambiguous owned slug and requires the exact dashboard listing", async () => {
  state.matches.push({ id: "30000000-0000-4000-8000-000000000008", operatorId, status: "active" });
  const response = await updateListing(request({ title: "Changed" }), { params: Promise.resolve({ slug: "same-slug" }) });
  expect(response.status).toBe(409); expect(state.writes).toHaveLength(0); expect(revalidateListing).not.toHaveBeenCalled();
});
