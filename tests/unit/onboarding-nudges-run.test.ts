// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  candidates: [] as Record<string, unknown>[],
  capabilities: { agreement_stage: true, setup_links: true } as { agreement_stage: boolean; setup_links: boolean; price_reminders?: boolean } | "error",
  inserted: [] as unknown[][],
  deleted: 0,
  /** Listings another run has already claimed. */
  taken: [] as string[],
  updateFails: false,
  setupPageMail: false,
  recontact: false,
  priceReady: true,
  sendPrice: vi.fn(async (_mail: { actionUrl: string; initial: boolean }, delivery: { idempotencyKey: string; beforeSend: () => Promise<void> }) => {
    await delivery.beforeSend();
    return { data: { id: "synthetic-price-mail" } };
  }),
  sendSetupPage: vi.fn<(params: SetupPageMail & { listingTitle: string; actionUrl: string; signInUrl: string; signsIn: boolean; nudgeNumber: number; final: boolean }) => Promise<{ data: { id: string } }>>(async () => ({ data: { id: "synthetic-mail" } })),
  send: vi.fn<(params: { actionUrl: string; signsIn?: boolean; next: { title: string }; nudgeNumber: number; final: boolean }) => Promise<{ data: { id: string } }>>(async () => ({ data: { id: "synthetic-mail" } })),
}));
vi.mock("@neondatabase/serverless", () => ({
  neon: () => ({
    query: async (text: string, values: unknown[] = []) => {
      if (text.includes("pg_get_constraintdef")) { if (state.capabilities === "error") throw new Error("offline"); return [state.capabilities]; }
      if (text.includes("SELECT l.id FROM listings l JOIN users u")) return state.priceReady ? [{ id: values[0] }] : [];
      if (text.includes("FROM feature_flags")) {
        if (values[0] === "operator_setup_page_mail_enabled" && state.setupPageMail) return [{ enabled: true }];
        if (values[0] === "operator_setup_page_recontact_enabled" && state.recontact) return [{ enabled: true }];
        return [];
      }
      if (text.includes("FROM listing_onboarding n")) return state.candidates;
      if (text.includes("FROM operator_payout_profiles p")) return [];
      if (text.includes("INSERT INTO operator_onboarding_nudges")) { if (state.taken.includes(String(values[0]))) return []; state.inserted.push(values); return [{ id: "99999999-9999-4999-8999-999999999999" }]; }
      if (text.startsWith("UPDATE operator_onboarding_nudges") && state.updateFails) throw new Error("synthetic dropped request");
      if (text.startsWith("DELETE FROM operator_onboarding_nudges")) state.deleted++;
      return [];
    },
  }),
}));
vi.mock("@/lib/env", () => ({ env: { AUTH_SECRET: "synthetic-signing-secret-of-at-least-32-chars" } }));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("@/server/business-onboarding", () => ({ OPERATOR_TERMS_VERSION: "2026-10-27" }));
vi.mock("@/server/email-requests", () => ({ sendOnboardingNudge: state.send, sendSetupPageEmail: state.sendSetupPage, sendPriceConfirmationReminder: state.sendPrice, sendOnboardingReviewReminderToTeam: vi.fn() }));
vi.mock("@/server/notifications", () => ({ createNotification: vi.fn() }));
vi.mock("@/server/email-identity", () => ({ establishEmailIdentity: vi.fn() }));

import type { SetupPageMail } from "@/lib/onboarding-nudges";
import { SEND_SPACING_MS, runOnboardingNudges } from "@/server/onboarding-nudges";

const listingId = "25e24d36-50be-49e0-8847-28d9e1f0f131";
const operatorId = "22222222-2222-4222-8222-222222222222";
// Wednesday 11:15 in Santo Domingo.
const now = new Date("2026-11-11T15:15:00Z");

/** A business that finished company details under the September agreement and has had three "company details" reminders. */
const reaccept = (over: Record<string, unknown> = {}) => ({
  listing_id: listingId, operator_id: operatorId, title: "Faro a Colón", listing_status: "active",
  island_slug: "dominican-republic", island_name: "Dominican Republic", island_timezone: "America/Santo_Domingo",
  operator_email: "Owner@Example.invalid", operator_name: "Ronnie", business_name: null, email_verified: true, session_version: 4, can_use_link: true,
  business_legal_name: "Island Tours SRL", business_country: "DO", business_address: "Calle El Conde 504, Santo Domingo", representative_name: "Ronnie Mancebo",
  authority_accepted_at: "2026-10-21T23:49:09Z", terms_version: "2026-09-06", terms_accepted_at: "2026-10-21T23:49:09Z",
  stripe_account_id: null, provider_revoked_at: null, charges_enabled: false, payouts_enabled: false, details_submitted: false, card_payments_active: false, transfers_active: false,
  activated_at: null, suspended_at: null, progress_at: "2026-10-22T00:18:54Z", claim_valid: true, listing_valid: true,
  has_price: true, has_capacity: true, has_policy: true, has_open_dates: true, has_price_unit: true,
  payout_status: "pending_review", payout_revoked_at: null, tax_details_confirmed_at: null, w8ben_certified: true, w8ben_signed_at: "2026-10-22T00:18:54Z",
  opted_out: false, operator_last_nudged_at: "2026-11-04T16:15:02Z",
  history: [
    { stage: "business_details", sentAt: "2026-11-04T16:15:02Z" },
    { stage: "business_details", sentAt: "2026-10-27T20:15:02Z" },
    { stage: "business_details", sentAt: "2026-10-20T20:15:02Z" },
  ],
  ...over,
});

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "postgres://synthetic.invalid/db");
  vi.stubEnv("APP_URL", "https://vakaygo.com");
  state.recontact = false;
  state.priceReady = true;
  state.sendPrice.mockClear();
  state.candidates = [reaccept()]; state.capabilities = { agreement_stage: true, setup_links: true }; state.inserted = []; state.deleted = 0; state.taken = []; state.updateFails = false; state.setupPageMail = false; state.send.mockClear(); state.sendSetupPage.mockClear();
});

it("reminds a business about a revised agreement under its own stage, with a fresh count", async () => {
  const result = await runOnboardingNudges({ now, dryRun: true });
  expect(result.wouldSend).toEqual([expect.objectContaining({ listingId, stage: "agreement_update", nudgeNumber: 1, to: "owner@example.invalid" })]);
  expect(result.skipped).toEqual({});
});

it("keeps the old stage and its exhausted count until the database accepts the new stage", async () => {
  state.capabilities = { agreement_stage: false, setup_links: false };
  expect((await runOnboardingNudges({ now, dryRun: true })).skipped).toEqual({ max_reached: 1 });
  state.capabilities = "error";
  const result = await runOnboardingNudges({ now, dryRun: true });
  expect(result.wouldSend).toEqual([]); expect(result.skipped).toEqual({ max_reached: 1 });
});

it("does not give a fresh count to a business that never accepted any agreement and ignored three reminders", async () => {
  state.candidates = [reaccept({ terms_version: null, terms_accepted_at: null })];
  const result = await runOnboardingNudges({ now, dryRun: true });
  expect(result.wouldSend).toEqual([]); expect(result.skipped).toEqual({ max_reached: 1 });
});

it("caps the new stage at three reminders like every other step", async () => {
  state.candidates = [reaccept({ history: [1, 8, 15].map(day => ({ stage: "agreement_update", sentAt: `2026-10-${String(day).padStart(2, "0")}T16:15:00Z` })) })];
  expect((await runOnboardingNudges({ now, dryRun: true })).skipped).toEqual({ max_reached: 1 });
});

it("sends the agreement reminder with a one-time sign-in button when the database can record its use", async () => {
  vi.useFakeTimers();
  try {
    const run = runOnboardingNudges({ now });
    await vi.advanceTimersByTimeAsync(SEND_SPACING_MS * 4);
    const result = await run;
    expect(result.sent).toEqual([expect.objectContaining({ stage: "agreement_update", nudgeNumber: 1 })]);
    expect(state.inserted[0]).toEqual([listingId, operatorId, "agreement_update", "owner@example.invalid", now.toISOString()]);
    const mail = state.send.mock.calls[0][0];
    expect(mail.next.title).toBe("Accept the updated operator agreement");
    expect(mail.signsIn).toBe(true);
    const url = new URL(mail.actionUrl);
    expect(url.origin + url.pathname).toBe("https://vakaygo.com/auth/setup-link");
    expect(url.searchParams.get("next")).toBe(`/operator/setup/${listingId}`);
    expect(url.searchParams.get("token")).toMatch(/^99999999-9999-4999-8999-999999999999\.\d+\.[A-Za-z0-9_-]+$/);
  } finally { vi.useRealTimers(); }
});

it("sends the plain page link when the one-use marker is not in the database yet", async () => {
  state.capabilities = { agreement_stage: true, setup_links: false };
  vi.useFakeTimers();
  try {
    const run = runOnboardingNudges({ now });
    await vi.advanceTimersByTimeAsync(SEND_SPACING_MS * 4);
    await run;
    const mail = state.send.mock.calls[0][0];
    expect(mail.actionUrl).toBe(`https://vakaygo.com/operator/setup/${listingId}`);
    expect(mail.signsIn).toBe(false);
  } finally { vi.useRealTimers(); }
});

/** A spa that ignored three payout reminders in November and went quiet. */
const quietSpa = (over: Record<string, unknown> = {}) => reaccept({
  title: "Priya's Spa", island_name: "Cayman Islands", island_timezone: "America/Cayman", business_country: "KY", terms_version: "2026-10-27",
  listing_type: "spa", price_amount: "110.00", price_currency: "USD", price_unit: "person", max_guests: 2, other_listing_open: false,
  payout_status: null, w8ben_certified: null, w8ben_signed_at: null, operator_last_nudged_at: "2026-11-09T16:15:02Z",
  history: ["2026-11-09T16:15:02Z", "2026-11-02T16:15:02Z", "2026-10-26T16:15:02Z"].map(sentAt => ({ stage: "payout_setup", sentAt })), ...over,
});
// Tuesday 09:15 in the Cayman Islands.
const newsDay = new Date("2026-12-29T14:15:00Z");
const send = async (at: Date) => {
  vi.useFakeTimers();
  try { const run = runOnboardingNudges({ now: at }); await vi.advanceTimersByTimeAsync(SEND_SPACING_MS * 4); return await run; } finally { vi.useRealTimers(); }
};

const priceReview = (over: Record<string, unknown> = {}) => {
  state.capabilities = { agreement_stage: true, setup_links: true, price_reminders: true };
  return quietSpa({ activated_at: "2026-11-01T00:00:00Z", payout_status: "verified", price_currency: "USD", price_cycle_id: listingId, ...over });
};

it("previews and reserves one initial price review before another listing's ordinary reminder", async () => {
  state.setupPageMail = true;
  state.candidates = [priceReview(), reaccept({ listing_id: "second" })];
  const preview = await runOnboardingNudges({ now: newsDay, dryRun: true });
  expect(preview.wouldSend).toEqual([expect.objectContaining({ listingId, stage: "price_confirmation", nudgeNumber: 1 })]);
  expect(preview.skipped).toEqual({ operator_recently_nudged: 1 });
  expect(state.inserted).toEqual([]);
  expect(state.sendPrice).not.toHaveBeenCalled();
  expect((await send(newsDay)).sent).toHaveLength(1);
  expect(state.inserted).toEqual([[listingId, operatorId, "price_confirmation", "owner@example.invalid", newsDay.toISOString(), listingId]]);
  const [mail, delivery] = state.sendPrice.mock.calls[0];
  expect(mail).toMatchObject({ initial: true, price: "110.00", currency: "USD", unit: "person", signsIn: true });
  const link = new URL(mail.actionUrl);
  expect(link.pathname).toBe("/auth/setup-link");
  expect(link.hash).toBe("");
  expect(link.searchParams.get("next")).toBe(`/operator/listings/${listingId}#confirm-prices`);
  expect(delivery.idempotencyKey).toBe("price-reminder-99999999-9999-4999-8999-999999999999");
  expect(state.send).not.toHaveBeenCalled();
  expect(state.sendSetupPage).not.toHaveBeenCalled();
});

it("uses the expired confirmation id as the renewal cycle and respects a lost send reservation", async () => {
  const previous = "77777777-7777-4777-8777-777777777777";
  state.candidates = [priceReview({ price_cycle_id: previous, can_use_link: false })];
  await send(newsDay);
  expect(state.inserted[0][5]).toBe(previous);
  expect(state.sendPrice.mock.calls[0][0]).toMatchObject({ initial: false, signsIn: false, actionUrl: `https://vakaygo.com/operator/listings/${listingId}#confirm-prices` });
  state.taken = [listingId];
  expect((await send(new Date("2027-01-12T14:15:00Z"))).skipped).toEqual({ claimed_elsewhere: 1 });
  expect(state.sendPrice).toHaveBeenCalledTimes(1);
});

it("honors opt-outs, claim checks, working hours and recent reminders for price reviews", async () => {
  for (const [over, reason] of [
    [{ opted_out: true }, "opted_out"], [{ email_verified: false }, "email_unverified"],
    [{ claim_valid: false }, "not_actionable"], [{ operator_last_nudged_at: "2026-12-29T10:00:00Z" }, "operator_recently_nudged"],
    [{ history: [{ stage: "activate", sentAt: "2026-12-28T10:00:00Z" }] }, "recently_nudged"],
  ] as const) {
    state.candidates = [priceReview(over)];
    expect((await send(newsDay)).skipped).toEqual({ [reason]: 1 });
  }
  state.candidates = [priceReview()];
  for (const date of ["2026-12-27T14:15:00Z", "2026-12-29T04:15:00Z"]) {
    expect((await send(new Date(date))).outsideHours).toHaveLength(1);
  }
  expect(state.inserted).toEqual([]);
  expect(state.sendPrice).not.toHaveBeenCalled();
});

it("keeps setup reminders inside 09:00 through 16:59 where the operator works", async () => {
  state.candidates = [priceReview({ island_timezone: "Asia/Bangkok" })];
  for (const [utc, count] of [["01:59", 0], ["02:00", 1], ["09:59", 1], ["10:00", 0], ["11:15", 0]] as const) {
    const result = await runOnboardingNudges({ dryRun: true, now: new Date(`2026-12-29T${utc}:00Z`) });
    expect(result.wouldSend).toHaveLength(count);
    expect(result.outsideHours).toHaveLength(1 - count);
  }
  expect(state.inserted).toEqual([]);
  expect(state.sendPrice).not.toHaveBeenCalled();
});

it("releases a stale price claim before dispatch but retains an uncertain provider handoff", async () => {
  state.candidates = [priceReview()];
  state.priceReady = false;
  expect((await send(newsDay)).failed).toHaveLength(1);
  expect(state.deleted).toBe(1);
  state.priceReady = true;
  state.sendPrice.mockImplementationOnce(async (_mail, delivery) => {
    await delivery.beforeSend();
    throw new Error("synthetic timeout");
  });
  expect((await send(newsDay)).failed).toHaveLength(1);
  expect(state.deleted).toBe(1);
});

it.each([
  { setupPageMail: false, recontact: false },
  { setupPageMail: true, recontact: false },
  { setupPageMail: false, recontact: true },
])("respects the cap unless both flags are on (format $setupPageMail, recontact $recontact)", async ({ setupPageMail, recontact }) => {
  state.setupPageMail = setupPageMail;
  state.recontact = recontact;
  state.candidates = [quietSpa()];
  expect((await send(newsDay)).skipped).toEqual({ max_reached: 1 });
  expect(state.send).not.toHaveBeenCalled();
  expect(state.sendSetupPage).not.toHaveBeenCalled(); expect(state.inserted).toEqual([]);
});

it("tells a quiet business once that everything left is on one page", async () => {
  state.recontact = true;
  state.setupPageMail = true; state.candidates = [quietSpa()];
  expect((await send(new Date("2026-12-28T14:15:00Z"))).skipped).toEqual({ max_reached: 1 });
  const result = await send(newsDay);
  expect(result.sent).toEqual([expect.objectContaining({ listingId, stage: "payout_setup", nudgeNumber: 4, to: "owner@example.invalid" })]);
  expect(state.inserted).toEqual([[listingId, operatorId, "payout_setup", "owner@example.invalid", newsDay.toISOString()]]);
  const mail = state.sendSetupPage.mock.calls[0][0];
  expect(mail).toMatchObject({ items: ["how you'd like to be paid"], onFile: "$110 per person, up to 2 guests", feePercent: 15, payoutReview: true, hadReminders: true, saidLast: true, otherListingOpen: false, final: true, signsIn: true });
  expect(mail.actionUrl).toContain("https://vakaygo.com/auth/setup-link?token=99999999-");
  expect(mail.signInUrl).toBe(`https://vakaygo.com/auth/signin?method=email&next=${encodeURIComponent(`/operator/setup/${listingId}`)}`);
  expect(state.send).not.toHaveBeenCalled();
  // The row that send left behind is what stops a second one.
  state.candidates = [quietSpa({ operator_last_nudged_at: newsDay.toISOString() })];
  expect((await send(new Date("2027-01-12T14:15:00Z"))).skipped).toEqual({ max_reached: 1 });
});

it("uses the same email for ordinary reminders once it is on", async () => {
  state.setupPageMail = true; state.candidates = [quietSpa({ history: [], operator_last_nudged_at: null, other_listing_open: true })];
  await send(new Date("2026-12-28T14:15:00Z"));
  expect(state.sendSetupPage.mock.calls[0][0]).toMatchObject({ nudgeNumber: 1, final: false, hadReminders: false, saidLast: false, otherListingOpen: true });
});

it("includes an outstanding price check inside the ordinary setup reminder with no extra delivery", async () => {
  state.capabilities = { agreement_stage: true, setup_links: true, price_reminders: true };
  state.setupPageMail = true;
  state.candidates = [quietSpa({ price_current: false, history: [], operator_last_nudged_at: null })];
  expect((await send(newsDay)).sent).toHaveLength(1);
  expect(state.sendSetupPage.mock.calls[0][0].items).toEqual(["how you'd like to be paid", "confirmation of your saved prices"]);
  expect(state.sendPrice).not.toHaveBeenCalled();
  state.setupPageMail = false;
  expect((await send(newsDay)).sent).toHaveLength(1);
  expect(state.send.mock.calls[0][0]).toMatchObject({
    checklist: expect.arrayContaining([{ label: "Confirm saved prices every 90 days or when prices change", done: false }]),
    completed: 5, total: 7,
  });
  expect(state.sendPrice).not.toHaveBeenCalled();
});

it("gives a business that has only just claimed its 48 hours, and never tells it that setup got shorter", async () => {
  state.setupPageMail = true;
  const fresh = { history: [], operator_last_nudged_at: null, progress_at: "2027-01-12T16:05:00Z" };
  state.candidates = [quietSpa(fresh)];
  expect((await send(new Date("2027-01-12T16:15:00Z"))).skipped).toEqual({ too_soon: 1 });
  state.candidates = [quietSpa({ ...fresh, history: [{ stage: "payout_setup", sentAt: "2027-01-14T20:15:00Z" }], operator_last_nudged_at: "2027-01-14T20:15:00Z" })];
  await send(new Date("2027-01-21T20:15:00Z"));
  expect(state.sendSetupPage.mock.calls.map(([mail]) => mail)).toEqual([expect.objectContaining({ nudgeNumber: 2, hadReminders: false, saidLast: false })]);
});

it("mentions the other listing only when its details are asked for again, and a restaurant's free table requests", async () => {
  state.recontact = true;
  state.setupPageMail = true;
  state.candidates = [quietSpa({ other_listing_open: true, listing_valid: false, has_price: false, payout_status: "pending_review", listing_type: "dining" })];
  await send(newsDay);
  // Company details are on file and payout details are with the team.
  expect(state.sendSetupPage.mock.calls[0][0]).toMatchObject({ items: ["your price"], otherListingOpen: false, feePercent: 0, payoutReview: true });
});

it("promises no sign-in to an account that cannot use such a link", async () => {
  state.recontact = true;
  state.setupPageMail = true; state.candidates = [quietSpa({ can_use_link: false })];
  await send(newsDay);
  expect(state.sendSetupPage.mock.calls[0][0]).toMatchObject({ signsIn: false, actionUrl: `https://vakaygo.com/operator/setup/${listingId}` });
});

it("does not mail a second listing of an owner whom an overlapping run has just written to", async () => {
  state.recontact = true;
  state.setupPageMail = true; state.taken = [listingId];
  state.candidates = [quietSpa(), quietSpa({ listing_id: "35e24d36-50be-49e0-8847-28d9e1f0f131", title: "Priya's second spa" })];
  expect((await send(newsDay)).sent).toEqual([]);
  expect(state.sendSetupPage).not.toHaveBeenCalled();
});

it("keeps the row of a mail that went out when only its id could not be saved", async () => {
  state.recontact = true;
  state.setupPageMail = true; state.updateFails = true; state.candidates = [quietSpa()];
  expect(await send(newsDay)).toMatchObject({ sent: [expect.objectContaining({ listingId })], failed: [] });
  expect(state.deleted).toBe(0);
});

it("keeps the other emails for a business the setup page cannot finish", async () => {
  state.recontact = true;
  state.setupPageMail = true;
  for (const over of [{ business_country: "US" }, { business_country: "CA" }, { has_open_dates: false }, { payout_status: "rejected" }]) {
    state.candidates = [quietSpa(over)]; await send(newsDay);
  }
  expect(state.sendSetupPage).not.toHaveBeenCalled();
});

it("writes to businesses on working days only", async () => {
  state.recontact = true;
  state.setupPageMail = true; state.candidates = [quietSpa()];
  for (const day of ["2027-01-01T14:15:00Z", "2027-01-02T14:15:00Z", "2027-01-03T14:15:00Z"]) expect(await send(new Date(day))).toMatchObject({ sent: [], outsideHours: [expect.objectContaining({ listingId })] });
  expect((await send(new Date("2027-01-04T14:15:00Z"))).sent).toHaveLength(1);
});

it.each([false, true])("keeps the setup-only preview capped even with live recontact set to %s", async enabled => {
  state.setupPageMail = enabled;
  state.recontact = enabled;
  state.candidates = [quietSpa()];
  const preview = await runOnboardingNudges({ now: newsDay, dryRun: true, setupPageMail: true });
  expect(preview).toMatchObject({ wouldSend: [], skipped: { max_reached: 1 } });
  expect(state.inserted).toEqual([]);
});

it("previews recontact explicitly while both flags are off, and never sends it that way", async () => {
  state.candidates = [quietSpa()];
  const preview = await runOnboardingNudges({ now: newsDay, dryRun: true, setupPageMail: true, previewRecontact: true });
  expect(preview.wouldSend).toEqual([expect.objectContaining({ localTime: "09:15", setupPage: { items: ["how you'd like to be paid"], onFile: "$110 per person, up to 2 guests", feePercent: 15, payoutReview: true, hadReminders: true, saidLast: true, otherListingOpen: false } })]);
  vi.useFakeTimers();
  try {
    for (const enabled of [false, true]) {
      state.setupPageMail = enabled;
      const run = runOnboardingNudges({ now: newsDay, setupPageMail: true, previewRecontact: true });
      await vi.advanceTimersByTimeAsync(SEND_SPACING_MS * 4);
      expect((await run).sent).toEqual([]);
    }
  } finally { vi.useRealTimers(); }
  expect(state.inserted).toEqual([]);
});
