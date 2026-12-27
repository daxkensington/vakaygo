// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  adminReviewDue, agreementContext, agreementVersionDate, completedSteps, decideNudge, describeNextStep, describeWaiting, listingGapsFromFlags, nextOnboardingStep, onlyDatesMissing, snapshotFromOnboardingRow,
  NUDGE_FIRST_AFTER_MS, NUDGE_MAX_PER_STAGE, NUDGE_MIN_GAP_MS, NUDGE_OPERATOR_GAP_MS, NUDGE_REPEAT_AFTER_MS,
  ADMIN_REVIEW_REMIND_AFTER_MS, ADMIN_REVIEW_REPEAT_MS,
  greetingName, priceOnFile, setupPageItems, setupPageNewsDue,
  type ListingGaps, type OnboardingRowLike, type OnboardingSnapshot,
} from "@/lib/onboarding-nudges";

const NOW = new Date("2026-10-25T15:00:00Z");
const h = (n: number) => n * 3_600_000;
const ago = (msAgo: number) => new Date(NOW.getTime() - msAgo);
const TERMS = "2026-09-06";

type SnapshotOverrides = Omit<Partial<OnboardingSnapshot>, "requirements"> & { requirements?: Partial<OnboardingSnapshot["requirements"]> };

function snapshot(over: SnapshotOverrides = {}): OnboardingSnapshot {
  const { requirements, ...rest } = over;
  return {
    listingStatus: "active",
    payoutProfileStatus: null,
    payoutProfileRevoked: false,
    stripeConnected: false,
    suspended: false,
    ...rest,
    requirements: { claim: true, business: true, representative: true, terms: true, listing: true, payments: true, activation: false, ...requirements },
  };
}

describe("nextOnboardingStep", () => {
  it("walks the funnel in order and stops at the first open step", () => {
    expect(nextOnboardingStep(snapshot({ requirements: { terms: false } }))).toEqual({ kind: "stage", stage: "business_details" });
    expect(nextOnboardingStep(snapshot({ requirements: { business: false, listing: false, payments: false } }))).toEqual({ kind: "stage", stage: "business_details" });
    expect(nextOnboardingStep(snapshot({ requirements: { listing: false, payments: false } }))).toEqual({ kind: "stage", stage: "listing_setup" });
    expect(nextOnboardingStep(snapshot({ requirements: { payments: false } }))).toEqual({ kind: "stage", stage: "payout_setup" });
    expect(nextOnboardingStep(snapshot())).toEqual({ kind: "stage", stage: "activate" });
    expect(nextOnboardingStep(snapshot({ requirements: { activation: true } }))).toEqual({ kind: "done" });
  });

  it("treats a paused or draft listing as setup work, and a listing in review as waiting on the team", () => {
    expect(nextOnboardingStep(snapshot({ listingStatus: "draft" }))).toEqual({ kind: "stage", stage: "listing_setup" });
    expect(nextOnboardingStep(snapshot({ listingStatus: "pending_review" }))).toEqual({ kind: "waiting", on: "listing_review" });
    // Incomplete AND in review: the operator can still fix price and dates meanwhile.
    expect(nextOnboardingStep(snapshot({ listingStatus: "pending_review", requirements: { listing: false } }))).toEqual({ kind: "stage", stage: "listing_setup" });
  });

  it("knows the difference between a payout profile in review, rejected, revoked, or missing", () => {
    expect(nextOnboardingStep(snapshot({ requirements: { payments: false }, payoutProfileStatus: "pending_review" }))).toEqual({ kind: "waiting", on: "payout_review" });
    expect(nextOnboardingStep(snapshot({ requirements: { payments: false }, payoutProfileStatus: "rejected" }))).toEqual({ kind: "stage", stage: "payout_rejected" });
    expect(nextOnboardingStep(snapshot({ requirements: { payments: false }, payoutProfileStatus: "verified", payoutProfileRevoked: true }))).toEqual({ kind: "stage", stage: "payout_rejected" });
    expect(nextOnboardingStep(snapshot({ requirements: { payments: false }, payoutProfileStatus: "pending_review", payoutProfileRevoked: true }))).toEqual({ kind: "stage", stage: "payout_setup" });
  });

  it("never nudges an unclaimed or suspended listing", () => {
    expect(nextOnboardingStep(snapshot({ requirements: { claim: false } }))).toEqual({ kind: "blocked", reason: "unclaimed" });
    expect(nextOnboardingStep(snapshot({ suspended: true }))).toEqual({ kind: "blocked", reason: "suspended" });
  });
});

describe("everything left on the setup page", () => {
  const none: ListingGaps = { price: false, capacity: false, policy: false, openDates: false, unit: false };
  const open = { payments: false };

  it("lists only what is missing, in the page's order", () => {
    expect(setupPageItems(snapshot({ requirements: { business: false, representative: false, terms: false, listing: false, payments: false } }), { ...none, price: true, capacity: true, policy: true }))
      .toEqual(["your price", "how many guests you can take", "your cancellation policy", "your company details and our terms", "how you'd like to be paid"]);
    expect(setupPageItems(snapshot({ requirements: { listing: false, ...open } }), { ...none, unit: true })).toEqual(["your price", "how you'd like to be paid"]);
    expect(setupPageItems(snapshot({ requirements: open }), none)).toEqual(["how you'd like to be paid"]);
  });

  it("names the terms the way the business met them", () => {
    expect(setupPageItems(snapshot({ requirements: { terms: false, ...open }, acceptedEarlierTerms: true }), none)).toEqual(["your OK on our updated terms", "how you'd like to be paid"]);
    expect(setupPageItems(snapshot({ requirements: { terms: false, ...open } }), none)).toEqual(["our terms", "how you'd like to be paid"]);
  });

  it("does not ask again for payout details that are with our team", () => {
    expect(setupPageItems(snapshot({ requirements: { terms: false, ...open }, payoutProfileStatus: "pending_review" }), none)).toEqual(["our terms"]);
    expect(setupPageItems(snapshot({ requirements: open, payoutProfileStatus: "pending_review" }), none)).toBeNull();
  });

  it("stays silent when part of the work is on another page or nothing is left", () => {
    expect(setupPageItems(snapshot({ requirements: open }), null)).toBeNull();
    expect(setupPageItems(snapshot({ requirements: open }), { ...none, openDates: true })).toBeNull();
    expect(setupPageItems(snapshot({ requirements: open, listingStatus: "draft" }), none)).toBeNull();
    // Incomplete for a reason this page cannot name, such as a shortest stay longer than the longest.
    expect(setupPageItems(snapshot({ requirements: { listing: false, ...open } }), none)).toBeNull();
    expect(setupPageItems(snapshot({ requirements: open, stripeConnected: true }), none)).toBeNull();
    expect(setupPageItems(snapshot({ requirements: open, payoutProfileStatus: "rejected" }), none)).toBeNull();
    expect(setupPageItems(snapshot({ requirements: open, payoutProfileStatus: "verified", payoutProfileRevoked: true }), none)).toBeNull();
    expect(setupPageItems(snapshot(), none)).toBeNull();
  });

  it("shows a price only when a traveler could be charged it", () => {
    expect(priceOnFile({ priceCurrency: "USD", priceAmount: "1450.00", priceUnit: "night", maxGuests: 20 }, none)).toBe("$1,450 per night, up to 20 guests");
    expect(priceOnFile({ priceAmount: "78.25", priceCurrency: "cad", priceUnit: "trip", maxGuests: 4 }, none)).toBe("CAD 78.25 per trip, up to 4 guests");
    expect(priceOnFile({ priceAmount: "250000", priceCurrency: "IDR", priceUnit: "person", maxGuests: null }, none)).toBe("IDR 250,000 per person");
    expect(priceOnFile({ priceAmount: "75", priceCurrency: null, priceUnit: "day", maxGuests: null }, none)).toBeNull();
    expect(priceOnFile({ priceCurrency: "USD", priceAmount: "85.50", priceUnit: "person", maxGuests: null }, { ...none, capacity: true })).toBe("$85.50 per person");
    expect(priceOnFile({ priceCurrency: "USD", priceAmount: "110", priceUnit: "person", maxGuests: 1 }, none)).toBe("$110 per person, up to 1 guest");
    expect(priceOnFile({ priceCurrency: "USD", priceAmount: null, priceUnit: "trip", maxGuests: 10000 }, { ...none, price: true })).toBeNull();
    expect(priceOnFile({ priceCurrency: "USD", priceAmount: "85", priceUnit: "stuff", maxGuests: 2 }, { ...none, unit: true })).toBeNull();
  });

  it("greets a person or a business by what they typed, never by a sentence", () => {
    expect(greetingName(" Hector ")).toBe("Hector");
    expect(greetingName("Reservations Team, The Aerial BVI")).toBe("Reservations Team");
    expect(greetingName("Cayman vibes watersports Cayman vibes charters")).toBeNull();
    expect(greetingName(null)).toBeNull();
  });
});

describe("the one-time news about the setup page", () => {
  const step = { kind: "stage", stage: "payout_setup" } as const;
  const sent = (at: string) => ({ stage: "payout_setup", sentAt: at });
  const quiet = { step, progressAt: "2026-11-01T00:00:00Z", optedOut: false, email: "owner@example.invalid", emailVerified: true, history: [sent("2026-11-09T16:15:00Z"), sent("2026-11-02T16:15:00Z"), sent("2026-10-26T16:15:00Z")], operatorLastNudgedAt: "2026-11-09T16:15:00Z" };
  const day = new Date("2026-12-29T14:15:00Z");

  it("reaches a business that used up its reminders, from December 29", () => {
    expect(decideNudge(quiet, day)).toEqual({ send: false, reason: "max_reached" });
    expect(setupPageNewsDue(quiet, day)).toBe(true);
    // 00:15 UTC is still Monday evening in the western Caribbean.
    expect(setupPageNewsDue(quiet, new Date("2026-12-29T00:15:00Z"))).toBe(false);
    expect(setupPageNewsDue(quiet, new Date("2026-12-29T08:15:00Z"))).toBe(true);
  });

  it("leaves a business that still has reminders to the ordinary schedule", () => {
    expect(setupPageNewsDue({ ...quiet, history: quiet.history.slice(0, 2) }, day)).toBe(false);
    // Claimed an hour ago: the first reminder waits its 48 hours.
    const fresh = { ...quiet, history: [], operatorLastNudgedAt: null, progressAt: "2026-12-29T13:15:00Z" };
    expect(decideNudge(fresh, day)).toEqual({ send: false, reason: "too_soon" });
    expect(setupPageNewsDue(fresh, day)).toBe(false);
  });

  it("is never repeated, and skips a business that heard from us since the page went live", () => {
    expect(setupPageNewsDue({ ...quiet, history: [sent("2026-12-29T12:15:00Z"), ...quiet.history], operatorLastNudgedAt: "2026-12-29T12:15:00Z" }, new Date("2027-03-01T15:00:00Z"))).toBe(false);
    expect(setupPageNewsDue({ ...quiet, operatorLastNudgedAt: "2026-12-25T08:15:00Z" }, day)).toBe(false);
  });

  it("respects a stop request, an unverified address and a step that is not theirs", () => {
    expect(setupPageNewsDue({ ...quiet, optedOut: true }, day)).toBe(false);
    expect(setupPageNewsDue({ ...quiet, emailVerified: false }, day)).toBe(false);
    expect(setupPageNewsDue({ ...quiet, email: null }, day)).toBe(false);
    expect(setupPageNewsDue({ ...quiet, step: { kind: "waiting", on: "payout_review" } }, day)).toBe(false);
  });
});

describe("snapshotFromOnboardingRow", () => {
  const row = (over: Partial<OnboardingRowLike> = {}): OnboardingRowLike => ({
    claimValid: true, listingValid: true, listingStatus: "active",
    businessLegalName: "Island Tours Ltd", businessCountry: "DO", businessAddress: "Calle El Conde 504, Santo Domingo",
    representativeName: "Ronnie Mancebo", authorityAcceptedAt: "2026-10-21T23:49:09Z", termsVersion: TERMS, termsAcceptedAt: "2026-10-21T23:49:09Z",
    stripeAccountId: null, providerRevokedAt: null, chargesEnabled: false, payoutsEnabled: false, detailsSubmitted: false, cardPaymentsActive: false, transfersActive: false,
    activatedAt: null, suspendedAt: null, payoutStatus: null, payoutRevokedAt: null, taxDetailsConfirmedAt: null, w8benCertified: null, w8benSignedAt: null, ...over,
  });

  it("mirrors the production requirements for the bootstrapped businesses", () => {
    // Bootstrapped on 10-15: legal name and address seeded, terms never accepted.
    const bootstrapped = snapshotFromOnboardingRow(row({ representativeName: "Priya's Spa", authorityAcceptedAt: null, termsVersion: null, termsAcceptedAt: null, listingValid: true }), TERMS);
    expect(bootstrapped.requirements).toMatchObject({ claim: true, business: true, representative: false, terms: false, listing: true, payments: false });
    expect(nextOnboardingStep(bootstrapped)).toEqual({ kind: "stage", stage: "business_details" });
    // Terms accepted, price set, but no open dates.
    const noDates = snapshotFromOnboardingRow(row({ listingValid: false, payoutStatus: "pending_review" }), TERMS);
    expect(nextOnboardingStep(noDates)).toEqual({ kind: "stage", stage: "listing_setup" });
    // Everything but payouts.
    expect(nextOnboardingStep(snapshotFromOnboardingRow(row(), TERMS))).toEqual({ kind: "stage", stage: "payout_setup" });
  });

  it("counts a verified direct payout profile with confirmed tax details as payments ready", () => {
    expect(snapshotFromOnboardingRow(row({ payoutStatus: "verified", taxDetailsConfirmedAt: "2026-12-25T12:00:00Z" }), TERMS).requirements.payments).toBe(true);
    expect(snapshotFromOnboardingRow(row({ payoutStatus: "verified" }), TERMS).requirements.payments).toBe(false);
  });

  it("counts a verified direct payout profile with a signed W-8BEN as payments ready", () => {
    const ready = snapshotFromOnboardingRow(row({ payoutStatus: "verified", w8benCertified: true, w8benSignedAt: "2026-10-23T12:00:00Z" }), TERMS);
    expect(ready.requirements.payments).toBe(true);
    expect(nextOnboardingStep(ready)).toEqual({ kind: "stage", stage: "activate" });
    expect(snapshotFromOnboardingRow(row({ payoutStatus: "verified", w8benCertified: false, w8benSignedAt: "2026-10-23T12:00:00Z" }), TERMS).requirements.payments).toBe(false);
    expect(snapshotFromOnboardingRow(row({ payoutStatus: "verified", w8benCertified: true, w8benSignedAt: "2026-10-23T12:00:00Z", payoutRevokedAt: "2026-10-24T12:00:00Z" }), TERMS).requirements.payments).toBe(false);
  });

  it("treats a connected Stripe account as ready only when every flag is on", () => {
    const flags = { stripeAccountId: "acct_x", chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true, cardPaymentsActive: true, transfersActive: true };
    expect(snapshotFromOnboardingRow(row(flags), TERMS).requirements.payments).toBe(true);
    const partial = snapshotFromOnboardingRow(row({ ...flags, transfersActive: false }), TERMS);
    expect(partial.requirements.payments).toBe(false);
    expect(partial.stripeConnected).toBe(true);
    expect(describeNextStep(nextOnboardingStep(partial), { listingId: "l1", stripeConnected: true })?.actionLabel).toBe("Continue payment setup");
    expect(snapshotFromOnboardingRow(row({ ...flags, providerRevokedAt: "2026-10-24T00:00:00Z" }), TERMS).requirements.payments).toBe(false);
  });

  it("requires the current terms version and a real country code", () => {
    expect(snapshotFromOnboardingRow(row({ termsVersion: "2026-01-01" }), TERMS).requirements.terms).toBe(false);
    expect(snapshotFromOnboardingRow(row({ businessCountry: "dom" }), TERMS).requirements.business).toBe(false);
    expect(snapshotFromOnboardingRow(row({ businessAddress: "short" }), TERMS).requirements.business).toBe(false);
  });
});

describe("describeNextStep", () => {
  const id = "25e24d36-50be-49e0-8847-28d9e1f0f131";
  it("links every stage to the page where the operator fixes it", () => {
    expect(describeNextStep({ kind: "stage", stage: "business_details" }, { listingId: id, stripeConnected: false })?.href).toBe(`/operator/setup/${id}`);
    expect(describeNextStep({ kind: "stage", stage: "listing_setup" }, { listingId: id, stripeConnected: false })?.href).toBe(`/operator/setup/${id}`);
    expect(describeNextStep({ kind: "stage", stage: "payout_setup" }, { listingId: id, stripeConnected: false })?.href).toBe(`/operator/setup/${id}`);
    expect(describeNextStep({ kind: "stage", stage: "payout_setup" }, { listingId: id, stripeConnected: true })?.href).toBe(`/operator/onboarding/${id}`);
    expect(describeNextStep({ kind: "stage", stage: "payout_rejected" }, { listingId: id, stripeConnected: false })?.href).toBe(`/operator/payouts?listingId=${id}`);
    expect(describeNextStep({ kind: "stage", stage: "activate" }, { listingId: id, stripeConnected: false })?.href).toBe(`/operator/setup/${id}`);
  });
  it("has nothing to say when the operator cannot act", () => {
    expect(describeNextStep({ kind: "waiting", on: "payout_review" }, { listingId: id, stripeConnected: false })).toBeNull();
    expect(describeNextStep({ kind: "done" }, { listingId: id, stripeConnected: false })).toBeNull();
    expect(describeWaiting({ kind: "waiting", on: "payout_review" })).toMatch(/with our team/);
    expect(describeWaiting({ kind: "stage", stage: "activate" })).toBeNull();
  });
  it("asks only for the agreement when the company details are already on file", () => {
    const step = { kind: "stage" as const, stage: "business_details" as const };
    const done = { business: true, representative: true, terms: false };
    // Accepted the September version; the agreement has since been revised.
    const updated = describeNextStep(step, { listingId: id, stripeConnected: false, agreement: agreementContext(done, "2026-09-06", "2026-10-27") });
    expect(updated?.title).toBe("Accept the updated operator agreement");
    expect(updated?.detail).toContain("on October 27, 2026");
    expect(updated?.detail).toContain("Your company details are saved");
    expect(updated?.detail).not.toMatch(/legal name|registered address/);
    expect(updated?.href).toBe(`/operator/setup/${id}`);
    // Details saved, agreement never accepted: no claim that anything was "updated".
    const first = describeNextStep(step, { listingId: id, stripeConnected: false, agreement: agreementContext(done, null, "2026-10-27") });
    expect(first?.title).toBe("Accept the operator agreement");
    expect(first?.detail).not.toMatch(/updated/);
    // Company details still missing: the full company-details copy, whatever was accepted before.
    const incomplete = describeNextStep(step, { listingId: id, stripeConnected: false, agreement: agreementContext({ business: false, representative: true, terms: false }, "2026-09-06", "2026-10-27") });
    expect(incomplete?.title).toBe("Finish your company details");
    // A version that is not a date is never printed as one.
    const undated = describeNextStep(step, { listingId: id, stripeConnected: false, agreement: agreementContext(done, "v1", "v2") });
    expect(undated?.detail).toContain("We updated the operator agreement, and");
  });
  it("reads the agreement state from the requirements and the accepted version", () => {
    expect(agreementContext({ business: true, representative: true, terms: false }, "2026-09-06", "2026-10-27")).toEqual({ onlyAgreementMissing: true, acceptedEarlierVersion: true, currentVersion: "2026-10-27" });
    expect(agreementContext({ business: true, representative: true, terms: true }, "2026-10-27", "2026-10-27")).toMatchObject({ onlyAgreementMissing: false, acceptedEarlierVersion: false });
    expect(agreementContext({ business: true, representative: false, terms: false }, " ", "2026-10-27")).toMatchObject({ onlyAgreementMissing: false, acceptedEarlierVersion: false });
    expect(agreementVersionDate("2026-10-27")).toBe("October 27, 2026");
    expect(agreementVersionDate("2026-13-01")).toBeNull();
    expect(agreementVersionDate("draft-3")).toBeNull();
    expect(agreementVersionDate(null)).toBeNull();
  });
  it("escapes the listing id inside links", () => {
    expect(describeNextStep({ kind: "stage", stage: "payout_setup" }, { listingId: "a b&c", stripeConnected: false })?.href).toBe("/operator/setup/a%20b%26c");
  });
  it("sends a business whose only gap is open dates to the calendar, and names the other gaps otherwise", () => {
    const step = { kind: "stage" as const, stage: "listing_setup" as const };
    const datesOnly = describeNextStep(step, { listingId: id, stripeConnected: false, listingGaps: { price: false, capacity: false, policy: false, openDates: true } });
    expect(datesOnly?.title).toBe("Open your dates");
    expect(datesOnly?.href).toBe(`/operator/listings/${id}/calendar`);
    const priceAndDates = describeNextStep(step, { listingId: id, stripeConnected: false, listingGaps: { price: true, capacity: false, policy: false, openDates: true } });
    expect(priceAndDates?.href).toBe(`/operator/setup/${id}`);
    expect(priceAndDates?.detail).toContain("Still missing: a price and open dates.");
    const capacityOnly = describeNextStep(step, { listingId: id, stripeConnected: false, listingGaps: { price: false, capacity: true, policy: false, openDates: false } });
    expect(capacityOnly?.detail).toContain("Still missing: guest capacity.");
    // Unknown gaps keep the generic copy.
    expect(describeNextStep(step, { listingId: id, stripeConnected: false })?.detail).toContain("Still missing: a price, guest capacity, a cancellation policy and open dates.");
    expect(onlyDatesMissing(null)).toBe(false);
    expect(onlyDatesMissing({ price: false, capacity: false, policy: false, openDates: false })).toBe(false);
  });
  it("derives gaps only when every flag is known", () => {
    expect(listingGapsFromFlags({ hasPrice: true, hasCapacity: false, hasPolicy: true, hasOpenDates: false })).toEqual({ price: false, capacity: true, policy: false, openDates: true });
    expect(listingGapsFromFlags({ hasPrice: true, hasCapacity: undefined, hasPolicy: true, hasOpenDates: false })).toBeNull();
    expect(listingGapsFromFlags(null)).toBeNull();
  });
  it("counts completed checklist steps", () => {
    expect(completedSteps(snapshot().requirements)).toBe(6);
    expect(completedSteps(snapshot({ requirements: { terms: false, listing: false, payments: false } }).requirements)).toBe(3);
  });
});

describe("decideNudge", () => {
  const stage = { kind: "stage" as const, stage: "listing_setup" as const };
  const base = { step: stage, progressAt: ago(h(72)), optedOut: false, email: "owner@example.invalid", emailVerified: true, history: [] as { stage: string; sentAt: Date }[] };

  it("waits 48 hours after the last progress before the first reminder", () => {
    expect(decideNudge({ ...base, progressAt: ago(NUDGE_FIRST_AFTER_MS - 1) }, NOW)).toEqual({ send: false, reason: "too_soon" });
    expect(decideNudge({ ...base, progressAt: ago(NUDGE_FIRST_AFTER_MS) }, NOW)).toEqual({ send: true, stage: "listing_setup", nudgeNumber: 1, final: false });
  });

  it("repeats weekly for the same step, three times, then goes quiet", () => {
    const one = [{ stage: "listing_setup", sentAt: ago(NUDGE_REPEAT_AFTER_MS - h(1)) }];
    expect(decideNudge({ ...base, history: one }, NOW)).toEqual({ send: false, reason: "too_soon" });
    const oneDue = [{ stage: "listing_setup", sentAt: ago(NUDGE_REPEAT_AFTER_MS) }];
    expect(decideNudge({ ...base, history: oneDue }, NOW)).toEqual({ send: true, stage: "listing_setup", nudgeNumber: 2, final: false });
    const twoDue = [{ stage: "listing_setup", sentAt: ago(NUDGE_REPEAT_AFTER_MS) }, { stage: "listing_setup", sentAt: ago(NUDGE_REPEAT_AFTER_MS * 2) }];
    expect(decideNudge({ ...base, history: twoDue }, NOW)).toEqual({ send: true, stage: "listing_setup", nudgeNumber: 3, final: true });
    const three = [...twoDue, { stage: "listing_setup", sentAt: ago(NUDGE_REPEAT_AFTER_MS * 3) }];
    expect(decideNudge({ ...base, history: three }, NOW)).toEqual({ send: false, reason: "max_reached" });
    expect(NUDGE_MAX_PER_STAGE).toBe(3);
  });

  it("starts a fresh count when the operator reaches a new step, but keeps a five-day gap", () => {
    const previousStage = [{ stage: "business_details", sentAt: ago(NUDGE_MIN_GAP_MS - h(1)) }];
    expect(decideNudge({ ...base, history: previousStage }, NOW)).toEqual({ send: false, reason: "recently_nudged" });
    const spaced = [{ stage: "business_details", sentAt: ago(NUDGE_MIN_GAP_MS) }, { stage: "business_details", sentAt: ago(NUDGE_MIN_GAP_MS * 3) }, { stage: "business_details", sentAt: ago(NUDGE_MIN_GAP_MS * 5) }];
    expect(decideNudge({ ...base, history: spaced }, NOW)).toEqual({ send: true, stage: "listing_setup", nudgeNumber: 1, final: false });
  });

  it("sends a business with several listings at most one reminder a day", () => {
    expect(decideNudge({ ...base, operatorLastNudgedAt: ago(NUDGE_OPERATOR_GAP_MS - 1) }, NOW)).toEqual({ send: false, reason: "operator_recently_nudged" });
    expect(decideNudge({ ...base, operatorLastNudgedAt: ago(NUDGE_OPERATOR_GAP_MS) }, NOW).send).toBe(true);
  });

  it("respects opt-outs, missing or unverified addresses, and steps the operator cannot act on", () => {
    expect(decideNudge({ ...base, optedOut: true }, NOW)).toEqual({ send: false, reason: "opted_out" });
    expect(decideNudge({ ...base, email: null }, NOW)).toEqual({ send: false, reason: "no_email" });
    expect(decideNudge({ ...base, email: "not-an-address" }, NOW)).toEqual({ send: false, reason: "no_email" });
    expect(decideNudge({ ...base, emailVerified: false }, NOW)).toEqual({ send: false, reason: "email_unverified" });
    expect(decideNudge({ ...base, step: { kind: "waiting", on: "payout_review" } }, NOW)).toEqual({ send: false, reason: "not_actionable" });
    expect(decideNudge({ ...base, step: { kind: "done" } }, NOW)).toEqual({ send: false, reason: "not_actionable" });
    expect(decideNudge({ ...base, step: { kind: "blocked", reason: "suspended" } }, NOW)).toEqual({ send: false, reason: "not_actionable" });
  });

  it("ignores unparseable history timestamps instead of blocking forever", () => {
    expect(decideNudge({ ...base, history: [{ stage: "listing_setup", sentAt: "garbage" }] }, NOW).send).toBe(true);
  });
});

describe("adminReviewDue", () => {
  it("reminds the team after two days, then weekly while the item still waits", () => {
    expect(adminReviewDue({ waitingSince: ago(ADMIN_REVIEW_REMIND_AFTER_MS - 1), lastReminderAt: null }, NOW)).toBe(false);
    expect(adminReviewDue({ waitingSince: ago(ADMIN_REVIEW_REMIND_AFTER_MS), lastReminderAt: null }, NOW)).toBe(true);
    expect(adminReviewDue({ waitingSince: ago(h(24 * 10)), lastReminderAt: ago(ADMIN_REVIEW_REPEAT_MS - 1) }, NOW)).toBe(false);
    expect(adminReviewDue({ waitingSince: ago(h(24 * 10)), lastReminderAt: ago(ADMIN_REVIEW_REPEAT_MS) }, NOW)).toBe(true);
  });
});
