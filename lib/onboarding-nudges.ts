/**
 * Operator onboarding nudges — pure policy, no I/O.
 *
 * A business that claims its listing still has to finish company details,
 * listing setup (price, capacity, cancellation policy, open dates), payouts
 * and one final activation before travelers can book. Most stall on the way.
 * This module decides, from a snapshot of one claimed listing, which step is
 * next and whether a reminder is due now.
 *
 * Both the cron (app/api/cron/onboarding-nudges) and the operator dashboard
 * (/api/operator/stats → "Finish setting up") read their answers from here,
 * so the email and the checklist can never disagree about the next step.
 */

export type OnboardingStepKey = "claim" | "business" | "representative" | "terms" | "listing" | "payments" | "activation";
export type OnboardingRequirements = Record<OnboardingStepKey, boolean>;
export type PayoutProfileStatus = "pending_review" | "verified" | "rejected";

/** Steps the operator can act on, in funnel order. */
export type OnboardingStage = "business_details" | "agreement_update" | "listing_setup" | "payout_setup" | "payout_rejected" | "activate";
export const ONBOARDING_STAGES: readonly OnboardingStage[] = ["business_details", "agreement_update", "listing_setup", "payout_setup", "payout_rejected", "activate"];
/**
 * A revised agreement is a new ask, not the old one repeated: a business that
 * finished its company details and accepted an earlier version gets its own
 * stage, with its own three reminders, instead of inheriting the count of
 * "finish your company details" reminders it had already acted on.
 * Needs migration 0022 (the stage CHECK); the sender falls back to
 * "business_details" on a database that does not allow it yet.
 */
export const AGREEMENT_UPDATE_STAGE: OnboardingStage = "agreement_update";

export interface OnboardingSnapshot {
  requirements: OnboardingRequirements;
  /** listings.status — a listing waiting on VakayGo review is not the operator's problem. */
  listingStatus: string;
  payoutProfileStatus: PayoutProfileStatus | null;
  payoutProfileRevoked: boolean;
  /** A Stripe Connect account exists; the operator may still have to finish Stripe's own checks. */
  stripeConnected: boolean;
  suspended: boolean;
  /** An earlier agreement version was accepted; only meaningful while `requirements.terms` is false. */
  acceptedEarlierTerms?: boolean;
}

export type OnboardingNextStep =
  | { kind: "stage"; stage: OnboardingStage }
  | { kind: "waiting"; on: "listing_review" | "payout_review" }
  | { kind: "done" }
  | { kind: "blocked"; reason: "unclaimed" | "suspended" };

/** The single next thing standing between this listing and bookings. */
export function nextOnboardingStep(s: OnboardingSnapshot): OnboardingNextStep {
  const r = s.requirements;
  if (!r.claim) return { kind: "blocked", reason: "unclaimed" };
  if (s.suspended) return { kind: "blocked", reason: "suspended" };
  if (r.activation) return { kind: "done" };
  if (!r.business || !r.representative || !r.terms) {
    if (r.business && r.representative && s.acceptedEarlierTerms === true) return { kind: "stage", stage: "agreement_update" };
    return { kind: "stage", stage: "business_details" };
  }
  if (!r.listing || s.listingStatus !== "active") {
    if (r.listing && s.listingStatus === "pending_review") return { kind: "waiting", on: "listing_review" };
    return { kind: "stage", stage: "listing_setup" };
  }
  if (!r.payments) {
    if (s.payoutProfileStatus === "pending_review" && !s.payoutProfileRevoked) return { kind: "waiting", on: "payout_review" };
    if (s.payoutProfileStatus === "rejected" || (s.payoutProfileStatus === "verified" && s.payoutProfileRevoked)) return { kind: "stage", stage: "payout_rejected" };
    return { kind: "stage", stage: "payout_setup" };
  }
  return { kind: "stage", stage: "activate" };
}

/**
 * The raw listing_onboarding row joined to its listing, claim and payout profile.
 * Mirrors `requirements()` in server/business-onboarding.ts, minus the live
 * provider check: for a reminder, "Stripe connected and every flag on" is close
 * enough to "payments ready" — the live check only decides bookability.
 */
export interface OnboardingRowLike {
  claimValid: boolean;
  listingValid: boolean;
  listingStatus: string;
  businessLegalName: string | null;
  businessCountry: string | null;
  businessAddress: string | null;
  representativeName: string | null;
  authorityAcceptedAt: string | Date | null;
  termsVersion: string | null;
  termsAcceptedAt: string | Date | null;
  stripeAccountId: string | null;
  providerRevokedAt: string | Date | null;
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  detailsSubmitted: boolean;
  cardPaymentsActive: boolean;
  transfersActive: boolean;
  activatedAt: string | Date | null;
  suspendedAt: string | Date | null;
  payoutStatus: string | null;
  payoutRevokedAt: string | Date | null;
  taxDetailsConfirmedAt: string | Date | null;
  w8benCertified: boolean | null;
  w8benSignedAt: string | Date | null;
}

const COUNTRY_CODE = /^[A-Z]{2}$/;

export function snapshotFromOnboardingRow(row: OnboardingRowLike, currentTermsVersion: string): OnboardingSnapshot {
  const stripeConnected = !!row.stripeAccountId && !row.providerRevokedAt;
  const directPayout = row.payoutStatus === "verified" && !row.payoutRevokedAt && (!!row.taxDetailsConfirmedAt || (row.w8benCertified === true && !!row.w8benSignedAt)) && !row.stripeAccountId;
  const stripeReady = stripeConnected && row.chargesEnabled && row.payoutsEnabled && row.detailsSubmitted && row.cardPaymentsActive && row.transfersActive;
  const payoutStatus = row.payoutStatus === "pending_review" || row.payoutStatus === "verified" || row.payoutStatus === "rejected" ? row.payoutStatus : null;
  return {
    requirements: {
      claim: row.claimValid === true,
      business: (row.businessLegalName?.trim().length || 0) >= 2 && COUNTRY_CODE.test(row.businessCountry || "") && (row.businessAddress?.trim().length || 0) >= 8,
      representative: !!row.authorityAcceptedAt && (row.representativeName?.trim().length || 0) >= 2,
      terms: row.termsVersion === currentTermsVersion && !!row.termsAcceptedAt,
      listing: row.listingValid === true,
      payments: directPayout || stripeReady,
      activation: !!row.activatedAt && !row.suspendedAt,
    },
    listingStatus: row.listingStatus,
    payoutProfileStatus: payoutStatus,
    payoutProfileRevoked: !!row.payoutRevokedAt,
    stripeConnected,
    suspended: !!row.suspendedAt,
    acceptedEarlierTerms: !!row.termsAcceptedAt && !!row.termsVersion?.trim() && row.termsVersion.trim() !== currentTermsVersion,
  };
}

/** Steps shown as the progress checklist (activation is the finish line, not a step). */
export const ONBOARDING_CHECKLIST: readonly { key: OnboardingStepKey; label: string }[] = [
  { key: "claim", label: "Business claim verified" },
  { key: "business", label: "Company details" },
  { key: "representative", label: "Authorized representative" },
  { key: "terms", label: "Operator terms accepted" },
  { key: "listing", label: "Price, capacity, policy and open dates" },
  { key: "payments", label: "Payouts verified" },
];

export function completedSteps(r: OnboardingRequirements): number {
  return ONBOARDING_CHECKLIST.filter(step => r[step.key] === true).length;
}

export interface NextStepContent {
  /** Short imperative headline, also the email subject. */
  title: string;
  /** One or two sentences: what is missing and why it matters. */
  detail: string;
  actionLabel: string;
  /** Site-relative path; the email prefixes the origin. */
  href: string;
}

/** What `vakaygo_listing_setup_valid` is still missing; `true` means missing. Unknown when not loaded. */
export interface ListingGaps { price: boolean; capacity: boolean; policy: boolean; openDates: boolean; /** Price has no unit, or one bookings cannot use. Absent when not loaded. */ unit?: boolean }

export function listingGapsFromFlags(flags: { hasPrice?: boolean | null; hasCapacity?: boolean | null; hasPolicy?: boolean | null; hasOpenDates?: boolean | null; hasPriceUnit?: boolean | null } | null | undefined): ListingGaps | null {
  if (!flags) return null;
  const known = [flags.hasPrice, flags.hasCapacity, flags.hasPolicy, flags.hasOpenDates].every(value => typeof value === "boolean");
  if (!known) return null;
  return {
    price: !flags.hasPrice, capacity: !flags.hasCapacity, policy: !flags.hasPolicy, openDates: !flags.hasOpenDates,
    // Only a unit known to be missing counts; an older caller that never loaded it reports no gap.
    ...(typeof flags.hasPriceUnit === "boolean" ? { unit: !flags.hasPriceUnit } : {}),
  };
}

/** Only the calendar is left: price, capacity and policy are all set. */
export function onlyDatesMissing(gaps: ListingGaps | null | undefined): boolean {
  return !!gaps && gaps.openDates && !gaps.price && !gaps.capacity && !gaps.policy && gaps.unit !== true;
}

/**
 * What is open inside the company-details step. When the company and its
 * representative are on file and only the agreement is missing, asking for
 * "company details" again sends the operator looking for something they
 * already did; say what is actually needed.
 */
export interface AgreementContext {
  /** Company and representative are complete; only the agreement is open. */
  onlyAgreementMissing: boolean;
  /** The operator accepted an earlier version, so this is a re-acceptance. */
  acceptedEarlierVersion: boolean;
  /** Current agreement version; a `YYYY-MM-DD` version is shown as its date. */
  currentVersion?: string | null;
}

export function agreementContext(
  requirements: Pick<OnboardingRequirements, "business" | "representative" | "terms">,
  acceptedVersion: string | null | undefined,
  currentVersion: string,
): AgreementContext {
  const accepted = typeof acceptedVersion === "string" ? acceptedVersion.trim() : "";
  return {
    onlyAgreementMissing: requirements.business === true && requirements.representative === true && requirements.terms !== true,
    acceptedEarlierVersion: accepted.length > 0 && accepted !== currentVersion,
    currentVersion,
  };
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "2026-10-27" → "October 27, 2026"; anything else → null. No Date parsing, so no time-zone drift. */
export function agreementVersionDate(version: string | null | undefined): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(version || "");
  if (!match) return null;
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${MONTHS[month - 1]} ${day}, ${match[1]}`;
}

/** The one page that asks a claimed business only for what is still missing (app/operator/setup). Takes an encoded id. */
const finishSetupPath = (encodedListingId: string) => `/operator/setup/${encodedListingId}`;

function agreementUpdateContent(encodedListingId: string, currentVersion: string | null | undefined): NextStepContent {
  const dated = agreementVersionDate(currentVersion);
  return {
    title: "Accept the updated operator agreement",
    detail: `We updated the operator agreement${dated ? ` on ${dated}` : ""}, and an earlier acceptance does not carry over to the new version. Your company details are saved; nothing needs retyping. Read the new version, tick the acceptance box and save. It takes about a minute, and your listing cannot open for bookings until it is done.`,
    actionLabel: "Review and accept",
    href: finishSetupPath(encodedListingId),
  };
}

export interface NextStepContext { listingId: string; stripeConnected: boolean; listingGaps?: ListingGaps | null; agreement?: AgreementContext | null }

/** Copy and link for a stage. `null` for waiting/done/blocked — nothing for the operator to do. */
export function describeNextStep(step: OnboardingNextStep, ctx: NextStepContext): NextStepContent | null {
  if (step.kind !== "stage") return null;
  const id = encodeURIComponent(ctx.listingId);
  switch (step.stage) {
    case "agreement_update":
      return agreementUpdateContent(id, ctx.agreement?.currentVersion);
    case "business_details":
      if (ctx.agreement?.onlyAgreementMissing) {
        if (ctx.agreement.acceptedEarlierVersion) return agreementUpdateContent(id, ctx.agreement.currentVersion);
        return {
          title: "Accept the operator agreement",
          detail: "Your company details are saved. The one thing left on this step is to read the operator agreement, tick the acceptance box and save. It takes about a minute.",
          actionLabel: "Review and accept",
          href: finishSetupPath(id),
        };
      }
      return {
        title: "Finish your company details",
        detail: "Add your company's legal name, registered address and an authorized representative, then accept the operator terms. It takes about three minutes.",
        actionLabel: "Complete company details",
        href: finishSetupPath(id),
      };
    case "listing_setup": {
      if (onlyDatesMissing(ctx.listingGaps)) {
        return {
          title: "Open your dates",
          detail: "Your price, capacity and cancellation policy are set. Mark the dates you can take guests in the calendar; travelers can only book open dates.",
          actionLabel: "Open the calendar",
          href: `/operator/listings/${id}/calendar`,
        };
      }
      const gaps = ctx.listingGaps;
      const missing = gaps
        ? [gaps.price && "a price", gaps.unit === true && "what the price is per (person, night, trip…)", gaps.capacity && "guest capacity", gaps.policy && "a cancellation policy", gaps.openDates && "open dates"].filter((item): item is string => typeof item === "string")
        : ["a price", "guest capacity", "a cancellation policy", "open dates"];
      const list = missing.length <= 1 ? missing.join("") : `${missing.slice(0, -1).join(", ")} and ${missing[missing.length - 1]}`;
      return {
        title: "Set your price and open dates",
        detail: `Travelers can see your page but cannot book it yet. Still missing: ${list || "listing details"}. It takes about a minute to add.`,
        actionLabel: "Finish your listing",
        href: finishSetupPath(id),
      };
    }
    case "payout_setup":
      return ctx.stripeConnected
        ? {
            title: "Finish secure payment setup",
            detail: "Your payment account was started, but Stripe still needs to confirm your company, identity and payout details before bookings can open.",
            actionLabel: "Continue payment setup",
            href: `/operator/onboarding/${id}`,
          }
        : {
            title: "Tell us how you want to be paid",
            detail: "Choose PayPal, Wise or a bank transfer. Add your tax number if your business has one. We usually review payout details within two business days.",
            actionLabel: "Set up payouts",
            href: finishSetupPath(id),
          };
    case "payout_rejected":
      return {
        title: "Update your payout details",
        detail: "We could not verify the payout details you submitted. Review the note from our team and resubmit so bookings can open.",
        actionLabel: "Review payout details",
        href: `/operator/payouts?listingId=${id}`,
      };
    case "activate":
      return {
        title: "Check whether bookings can open",
        detail: "Review your price and available dates. When all checks pass, you can open bookings on your setup page.",
        actionLabel: "Check booking status",
        href: finishSetupPath(id),
      };
  }
}

export function describeWaiting(step: OnboardingNextStep): string | null {
  if (step.kind !== "waiting") return null;
  return step.on === "payout_review"
    ? "Your payout details are with our team for verification. Nothing is needed from you right now."
    : "Your listing is with our team for review. Nothing is needed from you right now.";
}

// ─── Everything left, on one page ──────────────────────────────────

/** What the setup-page email says to one business. A practice run reports exactly this. */
export interface SetupPageMail {
  /** What is left (setupPageItems). */
  items: string[];
  /** The price on file, for the owner to check; null when there is none yet. */
  onFile: string | null;
  /** VakayGo's share of a booking, in percent; 0 for a restaurant, whose table requests are free. */
  feePercent: number;
  /** Payout details are still to be sent or checked; otherwise the owner opens the listing with a button on the page. */
  payoutReview: boolean;
  /** Earlier reminders pointed at three separate pages. */
  hadReminders: boolean;
  /** An earlier reminder said it was the last one about this step. */
  saidLast: boolean;
  /** Another listing of this business takes bookings, and this one still needs company or payout details. */
  otherListingOpen: boolean;
}

/** Company and payout details are asked for once per listing, also when the business has given them for another one. */
export const SETUP_ITEM = { company: "your company details and our terms", payout: "how you'd like to be paid" } as const;

/**
 * What a business still has to do, in the setup page's own order. Null when
 * part of it is on another page (a hidden listing, a calendar with no open day,
 * a stay whose shortest stay is longer than its longest, a Stripe account,
 * payout details that were sent back) or nothing is left: those keep their own
 * reminder.
 */
export function setupPageItems(s: OnboardingSnapshot, gaps: ListingGaps | null): string[] | null {
  const r = s.requirements;
  const payoutSent = s.payoutProfileStatus === "pending_review" && !s.payoutProfileRevoked;
  const payoutOpen = !r.payments && !payoutSent;
  if (!gaps || gaps.openDates || s.listingStatus !== "active") return null;
  if (!r.listing && !(gaps.price || gaps.unit || gaps.capacity || gaps.policy)) return null;
  if (payoutOpen && (s.stripeConnected || s.payoutProfileStatus !== null)) return null;
  const items: string[] = [];
  if (gaps.price || gaps.unit) items.push("your price");
  if (gaps.capacity) items.push("how many guests you can take");
  if (gaps.policy) items.push("your cancellation policy");
  if (!r.business || !r.representative) items.push(SETUP_ITEM.company);
  else if (!r.terms) items.push(s.acceptedEarlierTerms ? "your OK on our updated terms" : "our terms");
  if (payoutOpen) items.push(SETUP_ITEM.payout);
  return items.length ? items : null;
}

/** What a traveler would pay today. Much of it came with the listing, so the owner is shown it before going live. */
export function priceOnFile(listing: { priceAmount: string | number | null; priceCurrency: string | null; priceUnit: string | null; maxGuests: number | null }, gaps: ListingGaps | null): string | null {
  const price = Number(listing.priceAmount);
  const guests = Number(listing.maxGuests);
  const currency = listing.priceCurrency?.trim().toUpperCase();
  if (!gaps || gaps.price || gaps.unit || !Number.isFinite(price) || price <= 0 || !listing.priceUnit || !currency || !/^[A-Z]{3}$/.test(currency)) return null;
  const amount = (currency === "USD" ? "$" : currency + " ") + price.toLocaleString("en-US", {
    minimumFractionDigits: Number.isInteger(price) ? 0 : 2, maximumFractionDigits: 2,
  });
  return `${amount} per ${listing.priceUnit}${guests > 0 ? `, up to ${guests.toLocaleString("en-US")} ${guests === 1 ? "guest" : "guests"}` : ""}`;
}

/** The name after "Hi": what stands before a comma, or null when it is too long to be a name. */
export function greetingName(name: string | null | undefined): string | null {
  const short = (name || "").split(",")[0].replace(/\s+/g, " ").trim();
  return short.length > 1 && short.length <= 32 ? short : null;
}

/**
 * December 2026: everything a business has left moved onto one page. One that
 * had used up its three reminders for a step is told so once. The third said we
 * would not write about that step again, so this email names that promise.
 * One that heard from us since `quietSince` already has a link to the page.
 * `from` is a moment when it is December 29 at every destination.
 */
export const SETUP_PAGE_NEWS = { from: "2026-12-29T08:00:00Z", quietSince: "2026-12-25T00:00:00Z" } as const;
export const beforeSetupPage = (at: Date | string) => ms(at) < ms(SETUP_PAGE_NEWS.quietSince);

export function setupPageNewsDue(input: NudgeDecisionInput, now: Date): boolean {
  const usual = decideNudge(input, now);
  return !usual.send && usual.reason === "max_reached" && now.getTime() >= ms(SETUP_PAGE_NEWS.from)
    && (!input.operatorLastNudgedAt || beforeSetupPage(input.operatorLastNudgedAt)) && input.history.every(entry => beforeSetupPage(entry.sentAt));
}

// ─── Reminder cadence ──────────────────────────────────────────────

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** A step has to be open this long before the first reminder. */
export const NUDGE_FIRST_AFTER_MS = 48 * HOUR;
/** Same step still open: remind again after this long. */
export const NUDGE_REPEAT_AFTER_MS = 7 * DAY;
/** Never two reminders for one listing closer than this, whatever the step. */
export const NUDGE_MIN_GAP_MS = 5 * DAY;
/** One business, several listings: at most one reminder a day across all of them. */
export const NUDGE_OPERATOR_GAP_MS = 24 * HOUR;
/** Reminders per step, then we go quiet. */
export const NUDGE_MAX_PER_STAGE = 3;

export interface NudgeHistoryEntry { stage: string; sentAt: Date | string }

export interface NudgeDecisionInput {
  step: OnboardingNextStep;
  /** Last onboarding progress (listing_onboarding.updated_at). */
  progressAt: Date | string;
  optedOut: boolean;
  email: string | null;
  emailVerified: boolean;
  /** Every reminder already sent for this listing, any order. */
  history: NudgeHistoryEntry[];
  /** Most recent reminder to this operator about any listing, if any. */
  operatorLastNudgedAt?: Date | string | null;
}

export type NudgeSkipReason =
  | "not_actionable" | "opted_out" | "no_email" | "email_unverified" | "max_reached" | "recently_nudged" | "operator_recently_nudged" | "too_soon";

export type NudgeDecision =
  | { send: true; stage: OnboardingStage; nudgeNumber: number; final: boolean }
  | { send: false; reason: NudgeSkipReason };

const ms = (value: Date | string) => (value instanceof Date ? value : new Date(value)).getTime();

export function decideNudge(input: NudgeDecisionInput, now: Date): NudgeDecision {
  if (input.step.kind !== "stage") return { send: false, reason: "not_actionable" };
  if (input.optedOut) return { send: false, reason: "opted_out" };
  if (!input.email || !input.email.includes("@")) return { send: false, reason: "no_email" };
  if (!input.emailVerified) return { send: false, reason: "email_unverified" };
  const stage = input.step.stage;
  const t = now.getTime();
  const sent = input.history
    .map(h => ({ stage: h.stage, at: ms(h.sentAt) }))
    .filter(h => Number.isFinite(h.at))
    .sort((a, b) => b.at - a.at);
  const sameStage = sent.filter(h => h.stage === stage);
  if (sameStage.length >= NUDGE_MAX_PER_STAGE) return { send: false, reason: "max_reached" };
  if (sent.length && t - sent[0].at < NUDGE_MIN_GAP_MS) return { send: false, reason: "recently_nudged" };
  if (input.operatorLastNudgedAt && t - ms(input.operatorLastNudgedAt) < NUDGE_OPERATOR_GAP_MS) return { send: false, reason: "operator_recently_nudged" };
  if (sameStage.length === 0) {
    if (t - ms(input.progressAt) < NUDGE_FIRST_AFTER_MS) return { send: false, reason: "too_soon" };
  } else if (t - sameStage[0].at < NUDGE_REPEAT_AFTER_MS) {
    return { send: false, reason: "too_soon" };
  }
  const nudgeNumber = sameStage.length + 1;
  return { send: true, stage, nudgeNumber, final: nudgeNumber >= NUDGE_MAX_PER_STAGE };
}

// ─── Items waiting on VakayGo (admin) ──────────────────────────────

/** A payout profile or listing left in review this long gets the team a reminder. */
export const ADMIN_REVIEW_REMIND_AFTER_MS = 48 * HOUR;
/** And again, while it still waits, every week. */
export const ADMIN_REVIEW_REPEAT_MS = 7 * DAY;

export function adminReviewDue(input: { waitingSince: Date | string; lastReminderAt: Date | string | null }, now: Date): boolean {
  const t = now.getTime();
  if (t - ms(input.waitingSince) < ADMIN_REVIEW_REMIND_AFTER_MS) return false;
  if (input.lastReminderAt !== null && t - ms(input.lastReminderAt) < ADMIN_REVIEW_REPEAT_MS) return false;
  return true;
}
