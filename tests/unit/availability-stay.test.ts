// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ results: [] as unknown[][] }));
vi.mock("@neondatabase/serverless", () => ({ neon: () => ({}) }));
vi.mock("drizzle-orm/neon-http", () => ({ drizzle: () => ({ select: () => {
  const rows = Promise.resolve(state.results.shift());
  const query = Object.assign(rows, { from: () => query, where: () => query, limit: () => query });
  return query;
} }) }));
vi.mock("@/server/admin-auth", () => ({ requireOperator: vi.fn(), assertListingOwnership: vi.fn() }));
vi.mock("@/server/business-onboarding", () => ({ getListingBookingEligibility: async () => ({ eligible: true, reason: "ready" }) }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn() } }));
import { GET } from "@/app/api/availability/route";

const day = (date: string) => new Date(`${date}T00:00:00Z`);
const open = (date: string) => ({ date: day(date), spots: 20, spotsRemaining: 20, priceOverride: null, isBlocked: false });
const month = async (type: string) => {
  state.results = [[{ type }], [open("2099-12-01"), open("2099-12-02")], [{ startDate: day("2099-12-01"), endDate: day("2099-12-02"), guestCount: 2 }]];
  const body = await (await GET(new Request("https://vakaygo.com/api/availability?listingId=20000000-0000-4000-8000-000000000001&month=2099-12"))).json();
  return body.availability.slice(0, 3).map((row: { spots: number; spotsRemaining: number }) => [row.spots, row.spotsRemaining]);
};
beforeEach(() => { state.results = []; });

it("shows a night of a stay as taken after one booking, as the booking rules treat it", async () => {
  expect(await month("stay")).toEqual([[1, 0], [1, 1], [0, 0]]);
});

it("keeps counting guests for everything else", async () => {
  expect(await month("tour")).toEqual([[20, 18], [20, 20], [0, 0]]);
});
