// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";

const state = vi.hoisted(() => ({ execute: vi.fn(), fetch: vi.fn(), revalidate: vi.fn(), error: vi.fn() }));
vi.mock("@neondatabase/serverless", () => ({ neon: () => ({}) }));
vi.mock("drizzle-orm/neon-http", () => ({ drizzle: () => ({ execute: state.execute }) }));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: state.error } }));
vi.mock("@/lib/revalidate-listing", () => ({ revalidateListing: state.revalidate }));

import { GET } from "@/app/api/cron/check-closures/route";
import { GET as enrich } from "@/app/api/cron/enrich-listings/route";
import { CLOSURE_CHECKS_PER_MONTH, CLOSURE_CHECKS_PER_RUN, closureCheckAllowance, hasOpenTwin } from "@/lib/listing-import-guards";

const request = (secret = "fixture-cron", path = "check-closures") => new Request(`http://localhost/api/cron/${path}`, { headers: { authorization: `Bearer ${secret}` } });
const row = (id: string, extra = {}) => ({ id, title: "Captain's Watersports", island: "Jamaica", placeId: `place-${id}`, businessStatus: null, ...extra });
const render = (call: unknown[]) => new PgDialect().sqlToQuery(call[0] as SQL);
const writes = () => state.execute.mock.calls.map(render).filter((q) => /UPDATE listings/.test(q.sql));

/** First query: lookups used this month. Second: listings due. Everything after is a write. */
function arrange(rows: unknown[], google: (url: URL) => unknown, used = 0) {
  state.execute.mockResolvedValueOnce({ rows: [{ used }] }).mockResolvedValueOnce({ rows }).mockResolvedValue({ rows: [{ id: "written" }] });
  state.fetch.mockImplementation(async (url: string) => Response.json(google(new URL(url))));
}
const details = (status: string) => ({ status: "OK", result: { business_status: status } });
const isSearch = (url: URL) => url.pathname.includes("textsearch");

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("CRON_SECRET", "fixture-cron");
  vi.stubEnv("GOOGLE_PLACES_API_KEY", "fixture-key");
  vi.stubEnv("DATABASE_URL", "postgres://fixture");
  vi.stubGlobal("fetch", state.fetch);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("closure check cron", () => {
  it("rejects a wrong or unconfigured secret before any query or lookup", async () => {
    expect((await GET(request("wrong"))).status).toBe(401);
    vi.stubEnv("CRON_SECRET", "");
    expect((await GET(request(""))).status).toBe(401);
    expect(state.execute).not.toHaveBeenCalled();
    expect(state.fetch).not.toHaveBeenCalled();
  });

  it("makes no lookups once the month's free allowance is used", async () => {
    arrange([row("a")], () => details("OPERATIONAL"), CLOSURE_CHECKS_PER_MONTH);
    expect(await (await GET(request())).json()).toMatchObject({ state: "monthly_allowance_used", checked: 0 });
    expect(state.fetch).not.toHaveBeenCalled();
    expect(writes()).toHaveLength(0);
  });

  it("asks only about unclaimed active listings, longest-unchecked first", async () => {
    arrange([], () => details("OPERATIONAL"));
    await GET(request());
    const due = render(state.execute.mock.calls[1]);
    expect(due.sql).toContain("l.status = 'active'");
    expect(due.sql).toContain("'unclaimed' = 'true'");
    expect(due.sql).toContain("NOT EXISTS (SELECT 1 FROM listing_claims");
    expect(due.sql).toContain("ASC NULLS FIRST");
    expect(due.params).toEqual([CLOSURE_CHECKS_PER_RUN]);
  });

  it.each(["OPERATIONAL", "CLOSED_TEMPORARILY"])("records %s and leaves the listing up", async (status) => {
    arrange([row("a")], () => details(status));
    expect(await (await GET(request())).json()).toMatchObject({ ok: true, checked: 1, paused: 0 });
    expect(writes()).toHaveLength(1);
    expect(writes()[0].sql).not.toContain("'paused'");
    expect(JSON.parse(String(writes()[0].params[0]))).toMatchObject({ businessStatus: status, businessStatusCheckedAt: expect.any(String) });
  });

  it("hides a permanently closed business and refreshes its page", async () => {
    arrange([row("a")], (url) => isSearch(url) ? { status: "ZERO_RESULTS", results: [] } : details("CLOSED_PERMANENTLY"));
    expect(await (await GET(request())).json()).toMatchObject({ checked: 1, paused: 1, needsReview: 0 });
    expect(writes()[0].sql).toContain("status = 'paused'");
    expect(writes()[0].sql).toContain("NOT EXISTS (SELECT 1 FROM listing_claims");
    expect(state.revalidate).toHaveBeenCalledWith("a");
  });

  it("does not report a listing as hidden when it was claimed in the meantime", async () => {
    arrange([row("a")], (url) => isSearch(url) ? { status: "ZERO_RESULTS" } : details("CLOSED_PERMANENTLY"));
    state.execute.mockReset().mockResolvedValueOnce({ rows: [{ used: 0 }] }).mockResolvedValueOnce({ rows: [row("a")] }).mockResolvedValue({ rows: [] });
    expect(await (await GET(request())).json()).toMatchObject({ checked: 1, paused: 0 });
    expect(state.revalidate).not.toHaveBeenCalled();
  });

  it("keeps a business listed for review when it is open under a newer Google entry", async () => {
    arrange([row("a")], (url) => isSearch(url)
      ? { status: "OK", results: [{ place_id: "newer", name: "Captains Water Sports", business_status: "OPERATIONAL" }] }
      : details("CLOSED_PERMANENTLY"));
    expect(await (await GET(request())).json()).toMatchObject({ paused: 0, needsReview: 1 });
    expect(writes()[0].sql).not.toContain("'paused'");
    expect(JSON.parse(String(writes()[0].params[0]))).toMatchObject({ businessStatus: "NEEDS_REVIEW" });
  });

  it("does not hide a listing already waiting for review, or search for it again", async () => {
    arrange([row("a", { businessStatus: "NEEDS_REVIEW" })], () => details("CLOSED_PERMANENTLY"));
    expect(await (await GET(request())).json()).toMatchObject({ paused: 0, needsReview: 1 });
    expect(state.fetch).toHaveBeenCalledTimes(1);
  });

  it("changes nothing when the second look fails", async () => {
    arrange([row("a")], (url) => isSearch(url) ? { status: "UNKNOWN_ERROR" } : details("CLOSED_PERMANENTLY"));
    expect(await (await GET(request())).json()).toMatchObject({ checked: 0, paused: 0, failed: 1 });
    expect(writes()).toHaveLength(0);
  });

  it("records a dead place ID so it leaves the front of the queue, and keeps the listing", async () => {
    arrange([row("a")], () => ({ status: "NOT_FOUND" }));
    expect(await (await GET(request())).json()).toMatchObject({ deadPlaceIds: 1, paused: 0 });
    expect(JSON.parse(String(writes()[0].params[0]))).toMatchObject({ placeLookupStatus: "NOT_FOUND", businessStatusCheckedAt: expect.any(String) });
  });

  it("stops and reports when Google refuses, without marking listings as checked", async () => {
    arrange(Array.from({ length: 40 }, (_, i) => row(String(i))), () => ({ status: "OVER_QUERY_LIMIT" }));
    const response = await GET(request());
    expect(response.status).toBe(502);
    expect(state.fetch.mock.calls.length).toBeLessThanOrEqual(5);
    expect(writes()).toHaveLength(0);
  });

  it("carries on past one failed lookup and never logs the key", async () => {
    arrange([row("a"), row("b")], () => details("OPERATIONAL"));
    state.fetch.mockRejectedValueOnce(new Error("failed https://maps.googleapis.com/?key=fixture-key"));
    expect(await (await GET(request())).json()).toMatchObject({ checked: 1, failed: 1 });
    expect(JSON.stringify(state.error.mock.calls)).not.toContain("fixture-key");
  });
});

describe("closure helpers", () => {
  it("never exceeds the daily or monthly allowance", () => {
    expect(closureCheckAllowance(0)).toBe(CLOSURE_CHECKS_PER_RUN);
    expect(closureCheckAllowance(CLOSURE_CHECKS_PER_MONTH - 7)).toBe(7);
    expect(closureCheckAllowance(CLOSURE_CHECKS_PER_MONTH + 500)).toBe(0);
    expect(closureCheckAllowance(Number.NaN)).toBe(0);
  });

  it("accepts only an open entry of the same name with another place ID", () => {
    const open = { place_id: "b", name: "Café Nativo", business_status: "OPERATIONAL" };
    expect(hasOpenTwin("Cafe Nativo", "a", [open])).toBe(true);
    expect(hasOpenTwin("Cafe Nativo", "b", [open])).toBe(false);
    expect(hasOpenTwin("Cafe Nativo", "a", [{ ...open, business_status: "CLOSED_PERMANENTLY" }])).toBe(false);
    expect(hasOpenTwin("Cafe Nativo", "a", [{ ...open, name: "Casa Nativo" }])).toBe(false);
    expect(hasOpenTwin("***", "a", [{ ...open, name: "!!!" }])).toBe(false);
  });
});

it("leaves permanent closures found by the enrichment job to the closure check", async () => {
  state.execute.mockResolvedValueOnce({ rows: [{ id: "a", title: "A", type: "tour", description: "short", priceAmount: null, typeData: { googlePlaceId: "p", unclaimed: true, businessStatus: "OPERATIONAL" } }] }).mockResolvedValue({ rows: [] });
  state.fetch.mockResolvedValue(Response.json({ status: "OK", result: { business_status: "CLOSED_PERMANENTLY" } }));
  await enrich(request("fixture-cron", "enrich-listings"));
  expect(writes()[0].sql).not.toContain("'paused'");
  expect(JSON.parse(String(writes()[0].params[0]))).toEqual({ googlePlaceId: "p", unclaimed: true, businessStatus: "OPERATIONAL" });
});
