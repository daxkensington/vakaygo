import { afterEach, expect, it, vi } from "vitest";
import { bookingLaunchEnabled } from "@/server/business-onboarding";
import { createDb } from "@/server/db";
import { homeBookingQuery, homeBookings } from "@/server/home-bookings";

vi.mock("@/server/business-onboarding", () => ({ bookingLaunchEnabled: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn() } }));
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it("does not fetch listings while bookings are closed, and leaves the homepage usable during an outage", async () => {
  vi.stubEnv("DATABASE_URL", "postgresql://demo@localhost:1/none");
  const offline = vi.fn(async () => { throw new Error("offline"); });
  vi.stubGlobal("fetch", offline);
  vi.mocked(bookingLaunchEnabled).mockResolvedValueOnce(false);
  expect(await homeBookings()).toEqual([]);
  expect(offline).not.toHaveBeenCalled();
  vi.mocked(bookingLaunchEnabled).mockResolvedValueOnce(true);
  expect(await homeBookings()).toEqual([]);
  expect(offline).toHaveBeenCalled();
});

it("uses the paid availability gate on active public listings and spreads the first four across destinations", () => {
  vi.stubEnv("DATABASE_URL", "postgresql://demo@localhost:1/none");
  const { sql, params } = homeBookingQuery(createDb()).toSQL();
  expect(sql).toContain('"listing_onboarding"."activated_at" is not null');
  expect(sql).toContain('"islands"."is_active"');
  expect(sql).toContain('CASE WHEN vakaygo_listing_bookable("listings"."id")');
  expect(sql).toContain("vakaygo_booking_dates_available");
  expect(sql).toContain('row_number() OVER (PARTITION BY "islands"."id"');
  expect(params.at(-1)).toBe(4);
});
