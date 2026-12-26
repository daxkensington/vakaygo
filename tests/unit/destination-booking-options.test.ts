// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { createDb } from "@/server/db";
import { destinationBookingQuery, getDestinationBookingOptions } from "@/server/destination-booking-options";

vi.mock("@/server/business-onboarding", () => ({ bookingLaunchEnabled: async () => false }));
afterEach(() => vi.unstubAllEnvs());

it("skips inventory reads when the deployment cannot offer bookings", async () => {
  vi.stubEnv("DATABASE_URL", undefined);
  expect(await getDestinationBookingOptions(42)).toEqual([]);
});

it("only suggests publicly eligible, activated inventory on the requested island", () => {
  vi.stubEnv("DATABASE_URL", "postgresql://nobody:nothing@localhost/none");
  const { sql, params } = destinationBookingQuery(createDb(), 42).toSQL();
  const where = sql.slice(sql.indexOf("where"), sql.indexOf("order by"));
  expect(where).toContain('"listings"."island_id" =');
  expect(params).toContain(42);
  expect(where).toContain('"listing_onboarding"."activated_at" is not null');
  expect(where).toContain('vakaygo_listing_bookable("listings"."id")');
  expect(where).toContain('"islands"."is_active"');
  expect(where).toContain('"listings"."operator_id"');
  expect(params).toContain("active");
  expect(sql).toContain('order by "listings"."avg_rating" DESC NULLS LAST');
  expect(params.at(-1)).toBe(3);
});
