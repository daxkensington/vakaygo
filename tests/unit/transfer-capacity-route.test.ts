// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  auth: vi.fn(), query: vi.fn(), transaction: vi.fn(), revalidate: vi.fn(),
}));
vi.mock("@/server/admin-auth", () => ({ requireOperator: state.auth }));
vi.mock("@neondatabase/serverless", () => ({ neon: () => ({ query: state.query, transaction: state.transaction }) }));
vi.mock("@/lib/revalidate-listing", () => ({ revalidateListing: state.revalidate }));

import { GET, PATCH } from "@/app/api/operator/listings/[listingId]/calendar-capacity/route";

const listingId = "16000000-0000-4000-8000-000000000001";
const userId = "16000000-0000-4000-8000-000000000002";
const context = { params: Promise.resolve({ listingId }) };
const path = "https://vakaygo.com/api/operator/listings/" + listingId + "/calendar-capacity";
const day = { date: "2027-01-02", spots: 1 };
const selection = { maxGuests: 4, days: [day] };
const save = (body: unknown) => PATCH(new Request(path, { method: "PATCH", body: JSON.stringify(body) }), context);

beforeEach(() => {
  vi.resetAllMocks();
  state.auth.mockResolvedValue({ ok: true, userId, sessionVersion: 8, role: "operator" });
});

it("requires an authenticated operator for both preview and save", async () => {
  state.auth.mockResolvedValue({ ok: false, error: new Response(null, { status: 401 }) });
  expect((await GET(new Request(path), context)).status).toBe(401);
  expect((await save(selection)).status).toBe(401);
  expect(state.query).not.toHaveBeenCalled();
  expect(state.transaction).not.toHaveBeenCalled();
});

it("keeps previews private and never creates dates from a missing listing", async () => {
  state.query.mockResolvedValueOnce([{ listingId, ...selection }]).mockResolvedValueOnce([]);
  const response = await GET(new Request(path), context);
  expect(response.headers.get("cache-control")).toContain("private, no-store");
  expect(await response.json()).toEqual({ listingId, ...selection });
  expect(state.query).toHaveBeenCalledWith(expect.any(String), [listingId, userId, 8]);
  expect((await GET(new Request(path), context)).status).toBe(404);
  expect(state.transaction).not.toHaveBeenCalled();
});

it.each([
  null, { ...selection, maxGuests: 8 }, { ...selection, maxGuests: "4" },
  { ...selection, days: [] }, { ...selection, days: [day, day] },
  { ...selection, days: [{ ...day, date: "2027-02-29" }] },
  { ...selection, days: [{ ...day, date: "0000-01-01" }] },
  { ...selection, days: [{ ...day, spots: 4 }] },
  { ...selection, days: [{ ...day, spots: 1.5 }] },
  { ...selection, days: [{ ...day, spots: 0 }] },
  { ...selection, days: [{ ...day, isBlocked: false }] },
  { ...selection, days: [{ ...day, priceOverride: null }] },
  { ...selection, days: Array.from({ length: 91 }, (_, n) => ({ date: new Date(Date.UTC(2027, 1, n + 1)).toISOString().slice(0, 10), spots: 1 })) },
  { ...selection, operatorId: userId },
])("rejects invalid selections before writing (case %#)", async body => {
  expect((await save(body)).status).toBe(400);
  expect(state.transaction).not.toHaveBeenCalled();
  expect(state.revalidate).not.toHaveBeenCalled();
});

it("returns a conflict if the review changes and does not retry", async () => {
  state.transaction.mockResolvedValueOnce([[{ id: listingId }], [], [{ listingId, ...selection }]]);
  expect((await save(selection)).status).toBe(409);
  expect(state.transaction).toHaveBeenCalledTimes(1);
  expect(state.revalidate).not.toHaveBeenCalled();
});

it("rejects lost ownership without disclosing the listing details", async () => {
  state.transaction.mockResolvedValueOnce([[], [], []]);
  expect((await save(selection)).status).toBe(404);
  expect(state.revalidate).not.toHaveBeenCalled();
});

it("does not replay a transaction that lost a simultaneous edit", async () => {
  state.transaction.mockRejectedValueOnce({ code: "40P01" });
  expect((await save(selection)).status).toBe(409);
  expect(state.transaction).toHaveBeenCalledTimes(1);
  expect(state.revalidate).not.toHaveBeenCalled();
});
