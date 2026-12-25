// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ results: [] as unknown[][], eligibility: vi.fn(async () => ({ eligible: true, reason: "ready" })) }));
vi.mock("@neondatabase/serverless", () => ({ neon: () => ({}) }));
vi.mock("drizzle-orm/neon-http", () => ({ drizzle: () => ({ select: () => {
  const rows = Promise.resolve(state.results.shift());
  const query = Object.assign(rows, { from: () => query, where: () => query, limit: () => query });
  return query;
} }) }));
vi.mock("@/server/admin-auth", () => ({ requireOperator: vi.fn(), assertListingOwnership: vi.fn() }));
vi.mock("@/server/business-onboarding", () => ({ getListingBookingEligibility: state.eligibility }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn() } }));
import { GET } from "@/app/api/availability/route";
import { assertListingOwnership, requireOperator } from "@/server/admin-auth";

const day = (date: string) => new Date(`${date}T00:00:00Z`);
const open = (date: string) => ({ date: day(date), spots: 20, spotsRemaining: 20, priceOverride: null, isBlocked: false });
const month = async (type: string) => {
  state.results = [[{ type }], [open("2099-12-01"), open("2099-12-02")], [{ startDate: day("2099-12-01"), endDate: day("2099-12-02"), guestCount: 2 }]];
  const body = await (await GET(new Request("https://vakaygo.com/api/availability?listingId=20000000-0000-4000-8000-000000000001&month=2099-12"))).json();
  return body.availability.slice(0, 3).map((row: { spots: number; spotsRemaining: number }) => [row.spots, row.spotsRemaining]);
};
const owner = async (type: string, rows: unknown[], bookings: unknown[] = []) => {
  vi.mocked(requireOperator).mockResolvedValue({ ok: true, userId: "owner", role: "operator" } as never);
  vi.mocked(assertListingOwnership).mockResolvedValue({ ok: true } as never);
  state.results = [[{ type }], rows, bookings];
  return GET(new Request("https://vakaygo.com/api/availability?listingId=20000000-0000-4000-8000-000000000001&month=2099-12&mode=manage"));
};
beforeEach(() => { state.results = []; state.eligibility.mockClear(); });

it("shows a night of a stay as taken after one booking, as the booking rules treat it", async () => {
  expect(await month("stay")).toEqual([[1, 0], [1, 1], [0, 0]]);
});

it("keeps counting guests for everything else", async () => {
  expect(await month("tour")).toEqual([[20, 18], [20, 20], [0, 0]]);
});

it("shows the owner the days as they are stored, whether the listing is live or not", async () => {
  const response = await owner("tour", [open("2099-12-01"), { ...open("2099-12-02"), isBlocked: true, priceOverride: "99.00" }, { ...open("2099-12-03"), spots: null, spotsRemaining: null }],
    [{ startDate: day("2099-12-01"), endDate: null, guestCount: 5 }]);
  expect(response.status).toBe(200); expect(response.headers.get("cache-control")).toBe("private, no-store"); expect(state.eligibility).not.toHaveBeenCalled();
  const body = await response.json();
  // A day that is not in the calendar is left out, so it cannot pass for an open or a blocked one.
  expect(body.availability).toEqual([
    { date: "2099-12-01", spots: 20, spotsRemaining: 15, priceOverride: null, isBlocked: false },
    { date: "2099-12-02", spots: 20, spotsRemaining: 20, priceOverride: "99.00", isBlocked: true },
    { date: "2099-12-03", spots: null, spotsRemaining: null, priceOverride: null, isBlocked: false },
  ]);
  expect(body.bookings).toEqual({ "2099-12-01": 5 });
});

it("tells the owner of a stay which nights are taken without changing the number that is stored", async () => {
  const body = await (await owner("stay", [open("2099-12-01"), open("2099-12-02")], [{ startDate: day("2099-12-01"), endDate: day("2099-12-02"), guestCount: 2 }])).json();
  expect(body.availability.map((row: { spots: number; spotsRemaining: number }) => [row.spots, row.spotsRemaining])).toEqual([[20, 0], [20, 1]]);
});

it("shows the owner's view to nobody else", async () => {
  vi.mocked(requireOperator).mockResolvedValue({ ok: true, userId: "someone", role: "operator" } as never);
  vi.mocked(assertListingOwnership).mockResolvedValue({ ok: false, error: new Response(null, { status: 403 }) } as never);
  expect((await GET(new Request("https://vakaygo.com/api/availability?listingId=20000000-0000-4000-8000-000000000001&month=2099-12&mode=manage"))).status).toBe(403);
});
