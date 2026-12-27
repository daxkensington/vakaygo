// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";

const state = vi.hoisted(() => ({ auth: vi.fn(), launch: vi.fn(), query: vi.fn(), log: vi.fn() }));
vi.mock("@/server/admin-auth", () => ({ requireAdmin: state.auth }));
vi.mock("@/server/business-onboarding", () => ({ bookingLaunchEnabled: state.launch }));
vi.mock("@/lib/logger", () => ({ logger: { error: state.log } }));
vi.mock("@/lib/env", () => ({ env: { DATABASE_URL: "postgres://demo@example.invalid/db" } }));
vi.mock("drizzle-orm/neon-http", () => ({ drizzle: () => ({ execute: state.query }) }));

import { GET } from "@/app/api/admin/onboarding/route";
import { onboardingSnapshot, summarizeOnboarding } from "@/server/admin-onboarding";

type Snapshot = Parameters<typeof summarizeOnboarding>[0];
type Listing = Snapshot["verified"][number];
const listing = (id: string, changes: Partial<Listing> = {}): Listing => ({
  id, title: id, island: "Grenada", slug: id, destination: "grenada", type: "tour", status: "active",
  visible: true, bookable: true, available: true, paid_supported: true, custom_pricing: false,
  suspended: false, us_registered: false, company: true, representative: true, terms: true, previous_terms: true,
  price_current: true, price_reminded: false,
  listing_valid: true, open_dates: true, price: 100, unit: "person", guests: 6, policy: "moderate",
  stripe: false, payments: true, activated: true, payout_status: "verified", revoked: false, ready_to_activate: true,
  opted_out: false, history: [], inquiries: 0, interests: 0, ...changes,
});
const snapshot = (verified: Listing[]): Snapshot => ({
  as_of: "2026-12-26T16:15:00Z", verified, operators: 1, reminders_enabled: true,
  invitations: { sent: 6, delivered: 5, attributedClaims: 1 },
  paid: [{ currency: "USD", grossCents: 10500, platformCents: 1575, bookings: 1 }],
});

beforeEach(() => {
  vi.resetAllMocks();
  state.auth.mockResolvedValue({ ok: true });
  state.launch.mockResolvedValue(true);
});

it.each([401, 403])("protects the report before any queries (%i)", async status => {
  state.auth.mockResolvedValue({ ok: false, error: Response.json({ error: "Denied" }, { status }) });
  const result = await GET();
  expect(result.status).toBe(status);
  expect(result.headers.get("cache-control")).toBe("private, no-store");
  expect(state.launch).not.toHaveBeenCalled();
  expect(state.query).not.toHaveBeenCalled();
});

it("keeps the response private, projects only operator-safe fields and counts one row per listing", async () => {
  const unfinished = {
    ...listing("island tour", { bookable: false, available: false, activated: false, listing_valid: false,
      price: null, guests: null, paid_supported: false, company: false, payments: false, payout_status: null,
      history: ["payout_setup", "business_details", "business_details", "business_details"].map(stage => ({ stage, at: "2026-12-01T12:00:00Z" })) }),
    email: "private@example.invalid", bank_account_number: "private-number", operator_id: "private-id",
  };
  state.query.mockResolvedValue({ rows: [snapshot([listing("tour"), listing("cafe", { type: "dining", paid_supported: false }), unfinished])] });
  const result = await GET();
  expect(result.status).toBe(200);
  expect(result.headers.get("cache-control")).toBe("private, no-store");
  const data = await result.json();
  expect(data).toMatchObject({ verifiedListings: 3, verifiedOperators: 1, incomplete: 1, bookablePaid: 1, bookableDining: 1,
    followUps: [{ listingId: "island tour", publicPath: "/grenada/island%20tour", nextParty: "operator", reminders: 3,
      reminderLimit: 3, reminderStatus: "Standard limit reached", lastReminderAt: "2026-12-01T12:00:00Z",
      missing: expect.arrayContaining(["Company details", "Price", "Maximum guests", "Payout and tax details"]) }],
  });
  expect(JSON.stringify(data)).not.toMatch(/private|bank_account|operator_id|history/);
});

it("does not present database failure as a zero count or disclose the underlying error", async () => {
  state.query.mockRejectedValue(new Error("sensitive details"));
  const result = await GET();
  expect(result.status).toBe(500);
  expect(state.query).toHaveBeenCalledOnce();
  expect(result.headers.get("cache-control")).toContain("no-store");
  expect(await result.text()).not.toContain("sensitive");
  expect(JSON.stringify(state.log.mock.calls)).not.toContain("sensitive");
});

it.each([true, false])("identifies an otherwise ready listing waiting on owner price review and tracks this cycle (%s)", sent => {
  const report = summarizeOnboarding(snapshot([listing("rate", {
    price_current: false, price_reminded: sent, bookable: false, available: false,
    history: [{ stage: "price_confirmation", at: "2026-01-01T12:00:00Z" }],
  })]), true);
  expect(report).toMatchObject({ bookablePaid: 0, followUps: [{
    nextParty: "operator", nextAction: "Confirm prices", ownerPriceReview: true, missing: ["Current price confirmation"],
    reminderLimit: 1, reminders: Number(sent), reminderStatus: sent ? "Price reminder sent" : "Price reminder pending",
  }] });
});

it("marks price review independently of pending payout review, without adding a price reminder or exposing rates", () => {
  const data = summarizeOnboarding(snapshot([listing("review", {
    activated: false, payments: false, payout_status: "pending_review", ready_to_activate: false,
    price_current: false, price: 723.45, price_reminded: true, bookable: false, available: false,
  })]), true);
  expect(data).toMatchObject({ verifiedListings: 1, incomplete: 1, bookablePaid: 0, followUps: [{
    nextParty: "team", nextAction: "Review payout details", reviewPath: "/admin/payout-profiles",
    ownerPriceReview: true, missing: ["Current price confirmation", "Payout review"],
    reminderStatus: "No owner reminder during team review", reminders: 0,
  }] });
  expect(JSON.stringify(data)).not.toContain("723.45");
});

it.each([
  { status: "active", expected: true },
  { status: "pending_review", expected: true },
  { status: "draft", expected: false },
  { status: "paused", expected: false },
  { suspended: true, expected: false },
  { price_current: true, expected: false },
  { listing_valid: false, price: null, expected: false },
])("limits concurrent price review to valid owner setup tasks (%j)", ({ expected, ...changes }) => {
  const report = summarizeOnboarding(snapshot([listing("price", {
    activated: false, payments: false, payout_status: "pending_review", ready_to_activate: false,
    price_current: false, bookable: false, available: false, ...changes,
  })]), true);
  expect(report.followUps[0].ownerPriceReview).toBe(expected);
});

it("separates pricing rules, launch and date constraints from activation", () => {
  const data = snapshot([
    listing("pricing", { paid_supported: false, available: false, custom_pricing: true }),
    listing("dates", { available: false }),
    listing("table", { type: "dining", available: false, paid_supported: false }),
    listing("hidden", { visible: false }),
  ]);
  const report = summarizeOnboarding(data, true);
  expect(report).toMatchObject({ bookablePaid: 0, bookableDining: 0, incomplete: 4 });
  expect(report.followUps.find(row => row.listingId === "pricing")?.nextAction).toContain("pricing rules");
  expect(report.followUps.find(row => row.listingId === "dates")?.nextAction).toContain("availability");
  expect(report.followUps.find(row => row.listingId === "hidden")?.publicPath).toBeNull();
  const paused = summarizeOnboarding(snapshot([listing("paid")]), false);
  expect(paused).toMatchObject({ bookablePaid: 0, followUps: [{ nextParty: "team", nextAction: "Check booking launch settings" }] });
});

it("puts team review first and prioritizes traveler inquiries over interest", () => {
  const pending = { activated: false, bookable: false, payments: false, payout_status: null };
  const report = summarizeOnboarding(snapshot([
    listing("interest", { ...pending, interests: 8 }),
    listing("registration", { ...pending, us_registered: true }),
    listing("inquiries", { ...pending, inquiries: 2, opted_out: true }),
    listing("review", { ...pending, payout_status: "pending_review", inquiries: 1 }),
    listing("capacity", { ...pending, guests: 10_000 }),
  ]), true);
  expect(report.followUps.map(r => r.listingId)).toEqual(["review", "registration", "capacity", "inquiries", "interest"]);
  expect(report.followUps[0].reviewPath).toBe("/admin/payout-profiles");
  expect(report.followUps[1].nextAction).toMatch(/US registration/);
  expect(report.followUps[2].nextAction).toMatch(/capacity/);
  expect(report.followUps[3].reminderStatus).toBe("Opted out");
});

it("uses a read-only snapshot with canonical claims, eligibility and date checks", () => {
  const query = new PgDialect().sqlToQuery(onboardingSnapshot(true)).sql;
  expect(query).not.toMatch(/\b(?:insert|update|delete|truncate|alter)\b/i);
  expect(query).toContain("vakaygo_listing_claim_verified");
  expect(query).toContain("vakaygo_listing_bookable");
  expect(query).toContain("vakaygo_booking_dates_available");
  expect(query).not.toMatch(/bank_account_number|tax_id|traveler_email|recipient_email/);
});
