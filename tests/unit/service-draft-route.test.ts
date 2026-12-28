// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  auth: vi.fn(), query: vi.fn(), fetch: vi.fn(), budget: vi.fn(),
  env: { ANTHROPIC_API_KEY: "test-only", ANTHROPIC_CONCIERGE_MODEL: "configured-model" },
}));
vi.mock("@/lib/env", () => ({ env: state.env }));
vi.mock("@/server/admin-auth", () => ({ requireOperator: state.auth }));
vi.mock("@neondatabase/serverless", () => ({ neon: () => ({ query: state.query }) }));
vi.mock("@/server/usage-budget", () => ({
  consumeUsageBudget: state.budget, budgetCaller: (_request: Request, userId: string) => ({ userId }),
}));

import { POST } from "@/app/api/operator/listings/[listingId]/service-draft/route";

const listingId = "16000000-0000-4000-8000-000000000001";
const userId = "16000000-0000-4000-8000-000000000002";
const origin = "https://example.invalid";
const description = "USD 80 per trip, up to 4 passengers, closed Sundays";
const draft = { priceAmount: 80, priceUnit: "trip", maxGuests: 4 };
const send = (data: unknown = { description }, extra: Record<string, string> = {}) =>
  POST(new Request(origin + "/api/operator/listings/" + listingId + "/service-draft", {
    method: "POST", headers: { origin, "Content-Type": "application/json", ...extra }, body: JSON.stringify(data),
  }), { params: Promise.resolve({ listingId }) });
const answer = (value: unknown) => state.fetch.mockResolvedValueOnce(Response.json({
  stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(value) }],
}));

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", state.fetch);
  state.auth.mockResolvedValue({ ok: true, userId, sessionVersion: 9, role: "operator" });
  state.query.mockResolvedValue([{ currency: "USD", type: "transfer" }]);
  state.budget.mockResolvedValue({ durable: true, allowed: true });
  state.env.ANTHROPIC_API_KEY = "test-only";
});
afterEach(() => vi.unstubAllGlobals());

it("checks the current verified owner, meters one call and returns only supported fields", async () => {
  answer(draft);
  const res = await send();
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toBe("private, no-store");
  expect(await res.json()).toEqual({ listingId, currency: "USD", engine: "ai", draft, calendarMentioned: true, complexRate: false });
  expect(state.query).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("vakaygo_listing_claim_verified"), [listingId, userId, 9]);
  const query = state.query.mock.calls[0][0];
  expect(query).toContain("u.session_version=$3");
  expect(query).toContain("n.suspended_at IS NULL");
  expect(query).not.toMatch(/\b(?:insert|update|delete)\b/i);
  expect(state.budget).toHaveBeenCalledExactlyOnceWith("concierge", { userId });
  const body = JSON.parse(state.fetch.mock.calls[0][1].body);
  expect(body.model).toBe("configured-model");
  expect(JSON.parse(body.messages[0].content)).toEqual({ description, currency: "USD", type: "transfer", units: ["trip","person","vehicle"] });
  expect(JSON.stringify(body)).not.toContain(userId);
  expect(JSON.stringify(body)).not.toContain(listingId);
});

it("stops before analysis for visitors, stale or unverified owners and missing currency", async () => {
  state.auth.mockResolvedValueOnce({ ok: false, error: Response.json({ error: "auth" }, { status: 401 }) });
  expect((await send()).status).toBe(401);
  expect(state.query).not.toHaveBeenCalled();
  state.query.mockResolvedValueOnce([]).mockResolvedValueOnce([{ type: "transfer", currency: null }]);
  expect((await send()).status).toBe(404);
  expect((await send()).status).toBe(404);
  expect(state.budget).not.toHaveBeenCalled();
  expect(state.fetch).not.toHaveBeenCalled();
});

it("rejects cross-site, private or overposted input before contacting the provider", async () => {
  expect((await send(undefined, { origin: "https://other.invalid" })).status).toBe(403);
  expect((await send(undefined, { "sec-fetch-site": "cross-site" })).status).toBe(403);
  expect((await send(undefined, { "Content-Type": "text/plain" })).status).toBe(415);
  expect((await send(undefined, { "Content-Length": "8193" })).status).toBe(413);
  for (const data of [{ description, currency: "EUR" }, { description, confirm: true }, { description: "abc".repeat(201) }, { description: "  " }]) {
    expect((await send(data)).status).toBe(400);
  }
  for (const text of ["USD 80, email me at a@example.invalid", "Phone +1 555 555 0100", "IBAN: 987654",
    "Me llamo Ana", "Numéro de compte 12345", "Mi dirección es Calle Uno", "Je m’appelle Pierre"]) {
    expect(await (await send({ description: text })).json()).toEqual({ error: "privacy" });
  }
  expect(state.query).not.toHaveBeenCalled();
  expect(state.fetch).not.toHaveBeenCalled();
});

it("rejects changes invented by the model and separates complex rates from group limits", async () => {
  answer({ ...draft, priceAmount: 81 });
  answer({ ...draft, priceUnit: "person" });
  answer({ ...draft, maxGuests: 7 });
  answer({ ...draft, complexRate: true });
  answer({ ...draft, calendarMentioned: true });
  expect((await (await send()).json()).draft).toEqual({ maxGuests: 4 });
  expect((await (await send()).json()).draft).toEqual({ maxGuests: 4 });
  expect((await (await send()).json()).draft).toEqual({ priceAmount: 80, priceUnit: "trip" });
  expect(await (await send()).json()).toMatchObject({ draft: { maxGuests: 4 }, complexRate: true });
  expect(await (await send({ description: "Ask about the route" })).json()).toMatchObject({ draft: {}, calendarMentioned: true });
});

it("keeps explicit facts available without AI or a durable allowance, or after a provider failure", async () => {
  const fallback = { listingId, currency: "USD", engine: "guide", draft, calendarMentioned: true };
  state.budget.mockResolvedValueOnce({ allowed: false }).mockResolvedValueOnce({ allowed: true, durable: false });
  for (let i = 0; i < 2; i++) expect(await (await send()).json()).toEqual(fallback);
  expect(state.fetch).not.toHaveBeenCalled();
  answer({ ...draft, action: "confirm" });
  state.fetch.mockRejectedValueOnce(new Error("provider error"));
  for (let i = 0; i < 2; i++) expect(await (await send()).json()).toEqual(fallback);
  state.env.ANTHROPIC_API_KEY = "";
  expect(await (await send()).json()).toEqual(fallback);
  expect(state.fetch).toHaveBeenCalledTimes(2);
});
