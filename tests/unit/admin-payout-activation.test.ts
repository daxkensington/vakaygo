// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ query: vi.fn(), auth: vi.fn(), expire: vi.fn(), revalidate: vi.fn(), error: vi.fn(), send: vi.fn(), eligibility: vi.fn(), later: [] as (() => Promise<void>)[] }));
vi.mock("next/server", async original => ({ ...await original<typeof import("next/server")>(), after: (task: () => Promise<void>) => { state.later.push(task); } }));
vi.mock("@/server/business-onboarding", () => ({ getListingBookingEligibility: state.eligibility }));
vi.mock("@neondatabase/serverless", () => ({ neon: () => ({ query: state.query }) }));
vi.mock("@/server/admin-auth", () => ({ requireAdmin: state.auth }));
vi.mock("@/server/booking-checkout-safety", () => ({ expireListingPendingCheckouts: state.expire }));
vi.mock("@/lib/revalidate-listing", () => ({ revalidateListing: state.revalidate }));
vi.mock("@/server/payout-profiles", () => ({ maskAccountNumber: (value: string) => value }));
vi.mock("@/lib/logger", () => ({ logger: { error: state.error } }));
vi.mock("@/server/mail-client", () => ({ sendEmail: state.send }));
import { PATCH } from "@/app/api/admin/payout-profiles/route";
import { OPERATOR_TERMS_VERSION } from "@/lib/operator-terms";

const listingId = "20000000-0000-4000-8000-000000000001";
const operatorId = "10000000-0000-4000-8000-000000000001";
const profileId = "30000000-0000-4000-8000-000000000001";
const profile = { id: profileId, listing_id: listingId, operator_id: operatorId, status: "verified" };
const version = "2026-12-29 14:03:11.123456+00";
const request = (decision = "verified", over: Record<string, unknown> = {}) => new Request("https://vakaygo.com/api/admin/payout-profiles", { method: "PATCH", body: JSON.stringify({ action: "review_profile", profileId, version, decision, ...over }) });
const owner = { email: "operator@example.invalid", name: "Owner", title: "Synthetic Tour", slug: "synthetic-tour", island_slug: "grenada" };
/** What is done after the response went out. */
const afterwards = async () => { for (const task of state.later.splice(0)) await task(); };

beforeEach(() => {
  for (const mock of Object.values(state)) if (typeof mock === "function") mock.mockReset();
  state.later.length = 0;
  state.eligibility.mockResolvedValue({ eligible: false, reason: "onboarding_incomplete" });
  state.auth.mockResolvedValue({ ok: true, userId: "synthetic-admin" });
  state.expire.mockResolvedValue(undefined);
  state.revalidate.mockResolvedValue(undefined);
  state.send.mockResolvedValue(undefined);
  state.query.mockImplementation(async (sql: string, params?: unknown[]) => {
    if (sql.includes("UPDATE operator_payout_profiles")) return [{ ...profile, status: params?.[1] === "verified" ? "verified" : "rejected" }];
    if (sql.includes("vakaygo_activate_listing")) return [{ activated: false }];
    return [];
  });
});

it("uses locked canonical activation for the profile's operator and keeps verification distinct when current terms fail", async () => {
  const response = await PATCH(request());
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ success: true, profile, listingActivated: false });
  expect(state.query).toHaveBeenCalledWith("SELECT CASE WHEN vakaygo_operator_terms_version()=$3::text THEN vakaygo_activate_listing($1::uuid,$2::uuid) ELSE false END AS activated", [listingId, operatorId, OPERATOR_TERMS_VERSION]);
  expect(state.query.mock.calls.some(([sql]) => /UPDATE listing_onboarding/.test(sql))).toBe(false);
  expect(state.expire).not.toHaveBeenCalled();
  expect(state.revalidate).toHaveBeenCalledExactlyOnceWith(listingId);
});

it("makes canonical activation conditional on the database enforcing this application's exact terms version", async () => {
  const response = await PATCH(request());
  expect(await response.json()).toMatchObject({ success: true, profile, listingActivated: false });
  const activation = state.query.mock.calls.find(([sql]) => sql.includes("vakaygo_activate_listing"))!;
  expect(activation[0]).toMatch(/^SELECT CASE WHEN vakaygo_operator_terms_version\(\)=\$3::text THEN vakaygo_activate_listing\(\$1::uuid,\$2::uuid\) ELSE false END AS activated$/);
  expect(activation[1]).toEqual([listingId, operatorId, OPERATOR_TERMS_VERSION]);
  expect(activation[1][2]).not.toBe("2026-09-06");
  expect(state.query.mock.calls.some(([sql]) => /UPDATE listing_onboarding/.test(sql))).toBe(false);
});

it("reports saved verification and unconfirmed activation truthfully when the activation operation fails", async () => {
  state.query.mockImplementation(async (sql: string) => {
    if (sql.includes("UPDATE operator_payout_profiles")) return [profile];
    if (sql.includes("vakaygo_activate_listing")) throw new Error("private-database-detail");
    return [];
  });
  const response = await PATCH(request());
  const body = await response.json();
  expect(response.status).toBe(200);
  expect(body).toMatchObject({ success: true, profile, listingActivated: null });
  expect(body.warning).toContain("payout profile was verified");
  expect(body.warning).toContain("activation could not be confirmed");
  expect(JSON.stringify(body)).not.toContain("private-database-detail");
  expect(state.query.mock.calls.some(([sql]) => /UPDATE listing_onboarding/.test(sql))).toBe(false);
  expect(state.error).toHaveBeenCalledOnce();
});

const decide = async (decision: string, activated: boolean, over: Record<string, unknown> = {}) => {
  state.query.mockImplementation(async (sql: string) => {
    if (sql.includes("UPDATE operator_payout_profiles")) return [{ ...profile, status: decision === "verified" ? "verified" : "rejected" }];
    if (sql.includes("vakaygo_activate_listing")) return [{ activated }];
    if (sql.includes("SELECT u.email")) return [owner];
    return [];
  });
  const sentBefore = state.send.mock.calls.length;
  const response = await PATCH(request(decision, over));
  expect(state.send).toHaveBeenCalledTimes(sentBefore); // never before the response
  await afterwards();
  return response;
};

it("tells the owner the listing is open only when the booking rules say so", async () => {
  state.eligibility.mockResolvedValue({ eligible: true, reason: "ready" });
  expect(await (await decide("verified", true)).json()).toMatchObject({ success: true, listingActivated: true });
  expect(state.send).toHaveBeenCalledOnce();
  const mail = state.send.mock.calls[0][0];
  expect(mail).toMatchObject({ to: owner.email, replyTo: "support@vakaygo.com", subject: "Synthetic Tour is open for bookings" });
  expect(mail.html).toContain('href="https://vakaygo.com/grenada/synthetic-tour"');
  expect(state.query.mock.calls.find(([sql]) => sql.includes("SELECT u.email"))![1]).toEqual([listingId, operatorId]);
});

it.each([["not switched on", false, true], ["switched on while bookings are closed", true, false]])("sends the owner to what is left when the listing is %s", async (_name, activated, eligible) => {
  state.eligibility.mockResolvedValue({ eligible, reason: "bookings_disabled" });
  await decide("verified", activated);
  const mail = state.send.mock.calls[0][0];
  expect(mail.subject).toBe("Your payout details for Synthetic Tour are approved");
  expect(mail.html).toContain("travelers can't book it yet");
  expect(mail.html).toContain(`href="https://vakaygo.com/operator/setup/${listingId}"`);
  expect(mail.html).not.toContain("can now book");
});

it("sends the reviewer's note to the owner, escaped, with the page that fixes it", async () => {
  await decide("rejected", false, { adminNotes: "  The name is <b>not</b> the company's  " });
  const mail = state.send.mock.calls[0][0];
  expect(mail.subject).toBe("Please check your payout details for Synthetic Tour");
  expect(mail.html).toContain("The name is &lt;b&gt;not&lt;/b&gt; the company's</p>");
  expect(mail.html).toContain(`href="https://vakaygo.com/operator/payouts?listingId=${listingId}"`);
  expect(state.query.mock.calls.find(([sql]) => sql.includes("UPDATE operator_payout_profiles"))![1][3]).toBe("The name is <b>not</b> the company's");
  await decide("revoked", false);
  expect(state.send.mock.calls[1][0].html).toContain("no longer approved, so new bookings are paused");
  expect(state.send.mock.calls[1][0].html).not.toContain("Our team wrote");
});

it("does not decide on details that changed after the reviewer opened the page", async () => {
  state.query.mockImplementation(async (sql: string) => sql.startsWith("SELECT id FROM operator_payout_profiles") ? [{ id: profileId }] : []);
  for (const over of [{}, { version: undefined }]) {
    const response = await PATCH(request("verified", over));
    expect(response.status).toBe(409);
    expect((await response.json()).error).toContain("changed after you opened this page");
  }
  const [sql, params] = state.query.mock.calls[0];
  expect(sql).toContain("WHERE id = $1 AND updated_at::text = $5"); expect(params[4]).toBe(version);
  expect(state.query.mock.calls[2][1][4]).toBe("");
  expect(state.query.mock.calls.some(([text]) => /vakaygo_activate_listing|audit_log|UPDATE listing_onboarding/.test(text))).toBe(false);
  expect(state.later).toHaveLength(0);
  state.query.mockResolvedValue([]);
  expect((await PATCH(request())).status).toBe(404);
});

it("finishes a decision, its record and the owner's email when an open payment link cannot be closed", async () => {
  state.expire.mockRejectedValue(new Error("provider timeout"));
  expect((await decide("rejected", false)).status).toBe(200);
  expect(state.query.mock.calls.some(([text]) => /INSERT INTO audit_log/.test(text))).toBe(true);
  expect(state.send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ to: owner.email }));
  expect(state.error).toHaveBeenCalledExactlyOnceWith("Payment links still need closing", { listingId, error: expect.any(Error) });
});

it("logs an owner email that could not be sent and still reports the decision as saved", async () => {
  state.send.mockRejectedValue(new Error("provider refused"));
  expect((await decide("verified", false)).status).toBe(200);
  expect(state.error).toHaveBeenCalledExactlyOnceWith("Payout details email was not sent", expect.any(Error));
});

it.each(["rejected", "revoked"])("retains revocation and pending-checkout expiry when a payout profile is %s", async decision => {
  const response = await PATCH(request(decision));
  expect(response.status).toBe(200);
  expect(state.query.mock.calls.some(([sql]) => sql.includes("vakaygo_activate_listing"))).toBe(false);
  expect(state.query).toHaveBeenCalledWith(expect.stringContaining("SET activated_at = NULL"), [listingId]);
  expect(state.expire).toHaveBeenCalledExactlyOnceWith(listingId);
});

it("keeps historical settlement completion independent from new-listing activation requirements", async () => {
  const payout = { id: "historical-payout", operator_id: operatorId, amount: "125.00", currency: "USD" };
  state.query.mockImplementation(async (sql: string) => sql.includes("UPDATE payouts") ? [payout] : []);
  const response = await PATCH(new Request("https://vakaygo.com/api/admin/payout-profiles", {
    method: "PATCH", body: JSON.stringify({ action: "complete_payout", payoutId: payout.id, paymentReference: "settlement-reference" }),
  }));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ success: true, payout });
  expect(state.query.mock.calls.some(([sql]) => sql.includes("vakaygo_activate_listing"))).toBe(false);
  expect(state.expire).not.toHaveBeenCalled();
});
