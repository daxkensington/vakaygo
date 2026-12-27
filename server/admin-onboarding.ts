import { neon } from "@neondatabase/serverless";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/neon-http";
import type { OnboardingDashboard, OnboardingFollowUp } from "@/lib/admin-onboarding";
import { env } from "@/lib/env";
import { bookingFieldGaps } from "@/lib/listing-price-units";
import { nextOnboardingStep, NUDGE_MAX_PER_STAGE, type OnboardingSnapshot } from "@/lib/onboarding-nudges";
import { OPERATOR_TERMS_VERSION } from "@/lib/operator-terms";
import { OUTREACH_CAMPAIGN_KEY } from "@/lib/outreach-campaign-policy";
import { bookingLaunchEnabled } from "@/server/business-onboarding";
import { currentListingBookable, listingHasAvailability, paidBookingWindow, supportsPaidBooking } from "@/server/listing-bookability-sql";
import { publicDirectoryListings } from "@/server/public-listing-eligibility";

// Count outcomes of the same sent cohort. A visit without completed ownership proof is not a claim.
export const inviteMetrics = sql`
  SELECT count(*) AS sent, count(a.delivered_at) AS delivered, count(x.claimed_at) AS "attributedClaims"
  FROM outreach_email_attempts a
  LEFT JOIN outreach_claim_attributions x ON x.attempt_id=a.id AND x.listing_id=a.listing_id
  WHERE a.campaign_key=${OUTREACH_CAMPAIGN_KEY} AND a.accepted_at BETWEEN now()-interval '30 days' AND now()`;

// Count only retained payments on confirmed/completed bookings. Exclude unresolved refunds
// rather than apportioning one across the platform and owner without a settlement record.
export const paidMetrics = sql`
  SELECT upper(currency) AS currency, count(*) AS bookings, sum(total_amount * 100) AS "grossCents",
    CASE WHEN count(operator_earnings_cents)=count(*)
      THEN sum(total_amount * 100 - operator_earnings_cents) END AS "platformCents"
  FROM bookings
  WHERE paid_at BETWEEN now()-interval '30 days' AND now()
    AND status IN ('confirmed','completed') AND total_amount>0 AND upper(currency) ~ '^[A-Z]{3}$'
    AND cancellation_requested_at IS NULL AND coalesce(cancellation_refund_cents,0)=0
    AND refund_id IS NULL AND refund_status IS NULL
  GROUP BY upper(currency) ORDER BY upper(currency)`;

type Verified = {
  id: string; title: string; island: string; slug: string; destination: string; type: string;
  visible: boolean; bookable: boolean; available: boolean; paid_supported: boolean; custom_pricing: boolean;
  status: string; suspended: boolean; us_registered: boolean;
  company: boolean; representative: boolean; terms: boolean; previous_terms: boolean;
  price_current: boolean; price_reminded: boolean;
  listing_valid: boolean; open_dates: boolean; price: number | null; unit: string | null;
  guests: number | null; policy: string | null;
  stripe: boolean; payments: boolean; activated: boolean; payout_status: OnboardingSnapshot["payoutProfileStatus"];
  revoked: boolean; ready_to_activate: boolean; opted_out: boolean;
  history: { stage: string; at: string }[];
  inquiries: number; interests: number;
};

type Snapshot = {
  as_of: string; operators: number; reminders_enabled: boolean;
  invitations: OnboardingDashboard["invites30d"]; paid: OnboardingDashboard["paid30d"]; verified: Verified[];
};

// Aggregate demand, money and delivery independently so several inquiries or bookings
// cannot multiply each other. Keep identity, contact and payout details in Postgres.
export function onboardingSnapshot(launch: boolean) {
  return sql`
    WITH verified AS MATERIALIZED (
      SELECT listings.id, listings.operator_id, listings.title, listings.type, listings.slug,
        islands.name AS island, islands.slug AS destination, listings.status,
        ${publicDirectoryListings()} AS visible,
        ${launch} AND ${currentListingBookable()} AS bookable,
        ${supportsPaidBooking()} AS paid_supported,
        EXISTS(SELECT 1 FROM pricing_rules pr WHERE pr.listing_id=listings.id AND pr.is_active) AS custom_pricing,
        n.business_country='US' AS us_registered,
        n.suspended_at IS NOT NULL AS suspended, n.activated_at IS NOT NULL AS activated,
        length(trim(n.business_legal_name))>=2 AND n.business_country ~ '^[A-Z]{2}$'
          AND length(trim(n.business_address))>=8 AS company,
        n.authority_accepted_at IS NOT NULL AND length(trim(n.representative_name))>=2 AS representative,
        n.terms_accepted_at IS NOT NULL AND n.terms_version=${OPERATOR_TERMS_VERSION} AS terms,
        n.terms_accepted_at IS NOT NULL AND length(trim(n.terms_version))>0 AS previous_terms,
        vakaygo_listing_setup_valid(listings.id) AS listing_valid,
        vakaygo_listing_price_current(listings.id) AS price_current,
        EXISTS(SELECT 1 FROM operator_onboarding_nudges h
          WHERE h.listing_id=listings.id AND h.operator_id=n.operator_id
            AND h.price_cycle_id=coalesce((SELECT c.id FROM listing_price_confirmations c
               WHERE c.listing_id=listings.id AND c.operator_id=n.operator_id
               ORDER BY c.confirmed_at DESC,c.id DESC LIMIT 1),listings.id)) AS price_reminded,
        vakaygo_onboarding_complete(listings.id) AS ready_to_activate,
        listings.price_amount AS price, listings.price_unit AS unit, listings.max_guests AS guests,
        listings.cancellation_policy AS policy,
        EXISTS(SELECT 1 FROM availability a WHERE a.listing_id=listings.id AND a.date>=current_date
          AND a.is_blocked=false AND a.spots>0 AND a.spots_remaining BETWEEN 1 AND a.spots
          AND (a.price_override IS NULL OR a.price_override>0)) AS open_dates,
        n.stripe_account_id IS NOT NULL AS stripe, p.status AS payout_status, p.revoked_at IS NOT NULL AS revoked,
        CASE WHEN n.stripe_account_id IS NOT NULL THEN n.provider_revoked_at IS NULL
          AND n.charges_enabled AND n.payouts_enabled AND n.details_submitted AND n.card_payments_active AND n.transfers_active
        ELSE p.status='verified' AND p.revoked_at IS NULL AND (p.tax_details_confirmed_at IS NOT NULL
          OR (p.w8ben_certified AND p.w8ben_signed_at IS NOT NULL)) END AS payments,
        EXISTS(SELECT 1 FROM operator_onboarding_nudge_optouts o WHERE o.operator_id=n.operator_id) AS opted_out,
        coalesce((SELECT json_agg(json_build_object('stage',h.stage,'at',h.sent_at) ORDER BY h.sent_at DESC)
          FROM operator_onboarding_nudges h WHERE h.listing_id=listings.id AND h.stage<>'admin_review'),'[]') AS history,
        (SELECT count(*) FROM listing_inquiries q WHERE q.listing_id=listings.id
          AND q.created_at BETWEEN now()-interval '30 days' AND now()) AS inquiries,
        (SELECT count(*) FROM listing_interest i WHERE i.listing_id=listings.id AND i.active
          AND i.created_at BETWEEN now()-interval '30 days' AND now()) AS interests
      FROM listing_onboarding n
      JOIN listings ON listings.id=n.listing_id AND listings.operator_id=n.operator_id
      JOIN islands ON islands.id=listings.island_id
      JOIN users u ON u.id=n.operator_id
      LEFT JOIN operator_payout_profiles p ON p.listing_id=n.listing_id AND p.operator_id=n.operator_id
      WHERE lower(u.email) NOT IN ('unclaimed@vakaygo.com','demo@vakaygo.com')
        AND coalesce(listings.type_data->>'demo','false') <> 'true'
        AND vakaygo_listing_claim_verified(listings.id)
    )
    SELECT now() AS as_of, (SELECT count(DISTINCT operator_id)::int FROM verified) AS operators,
      EXISTS(SELECT 1 FROM feature_flags WHERE key='operator_onboarding_nudges_enabled' AND enabled) AS reminders_enabled,
      (SELECT row_to_json(m) FROM (${inviteMetrics}) m) AS invitations,
      coalesce((SELECT json_agg(m) FROM (${paidMetrics}) m),'[]') AS paid,
      coalesce((SELECT json_agg((to_jsonb(v)-'operator_id') || jsonb_build_object('available',
        CASE WHEN v.visible AND v.bookable THEN
          CASE WHEN v.type='dining' THEN ${listingHasAvailability()} ELSE ${paidBookingWindow()} END
        ELSE false END))
        FROM verified v JOIN listings ON listings.id=v.id JOIN islands ON islands.id=listings.island_id),'[]') AS verified`;
}

type Action = Pick<OnboardingFollowUp, "nextParty" | "nextAction" | "reviewPath">;
function nextAction(row: Verified, launch: boolean, missing: string[]): Action {
  const team = (nextAction: string, reviewPath: Action["reviewPath"] = null): Action => ({ nextParty: "team", nextAction, reviewPath });
  const owner = (nextAction: string): Action => ({ nextParty: "operator", nextAction, reviewPath: null });
  if (row.suspended) return team("Check the suspension");
  if (row.status === "pending_review") return team("Review listing", "/admin/listings?status=pending_review");
  if (!row.visible && row.status === "active") return team("Check directory visibility");
  if (row.payout_status === "pending_review" && !row.revoked) return team("Review payout details", "/admin/payout-profiles");
  if (row.us_registered && !row.payments && !row.stripe) return team("Check payout options for US registration");
  if (!row.activated && Number(row.guests) >= 10_000) return team("Confirm capacity before activation");
  // A missing price also fails supportsPaidBooking. That is a listing setup task for the owner.
  if (row.type !== "dining" && !row.paid_supported && Number(row.price) > 0)
    return team(row.custom_pricing ? "Review request-only pricing rules" : "Check request-only listing status");
  if (row.status !== "active") return owner("Publish listing");
  if (!row.company || !row.representative) return owner("Finish company details");
  if (!row.terms) return owner("Accept current terms");
  if (!row.listing_valid) return owner("Complete listing setup");
  if (!row.payments) {
    if (row.stripe) return owner("Finish Stripe verification");
    return owner(row.payout_status ? "Update payout details" : "Submit payout details");
  }
  if (!launch) return team("Check booking launch settings");
  if (!row.ready_to_activate) return team("Check eligibility and payment verification");
  if (!row.price_current) return owner("Confirm prices");
  if (!row.activated) return owner("Open bookings");
  if (row.bookable && !row.available) {
    missing.push("Available dates in next 30 days");
    return owner("Check upcoming availability");
  }
  return team("Check booking eligibility");
}

function followUp(row: Verified, launch: boolean, remindersEnabled: boolean): OnboardingFollowUp {
  const missing: string[] = [];
  if (!row.company) missing.push("Company details");
  if (!row.representative) missing.push("Representative");
  if (!row.terms) missing.push("Current terms");
  // The listing editor's upper bound warrants confirmation, never an automatic block.
  if (!row.activated && row.guests !== null && row.guests >= 10_000) missing.push(`Confirm ${row.guests.toLocaleString("en-US")} guests`);
  if (!row.listing_valid) {
    const gaps = bookingFieldGaps({ price: row.price, unit: row.unit, maxGuests: row.guests, policy: row.policy })
      .map(gap => gap.replace(/^a /, "").replace(/^what the price is per$/, "price unit").replace(/^./, c => c.toUpperCase()));
    if (!row.open_dates) gaps.push("Open dates");
    missing.push(...(gaps.length ? gaps : ["Listing rules"]));
  }
  if (row.listing_valid && !row.price_current) missing.push("Current price confirmation");
  if (!row.payments) missing.push(row.stripe ? "Stripe verification" :
    row.payout_status === "pending_review" && !row.revoked ? "Payout review" : "Payout and tax details");
  const action = nextAction(row, launch, missing);
  if (!missing.length) missing.push(action.nextAction);
  const step = nextOnboardingStep({
    requirements: { claim: true, business: row.company, representative: row.representative, terms: row.terms,
      listing: row.listing_valid, payments: row.payments, activation: row.activated },
    listingStatus: row.status, acceptedEarlierTerms: row.previous_terms && !row.terms, suspended: row.suspended,
    payoutProfileStatus: row.payout_status, payoutProfileRevoked: row.revoked, stripeConnected: row.stripe,
  });
  // Match Finish Setup. Owners can review a valid listing while the team checks payouts.
  // Only the existing activated, price-only case uses the dedicated reminder cycle.
  const ownerPriceReview = !row.suspended && (row.status === "active" || row.status === "pending_review")
    && row.listing_valid && row.price_current === false;
  const priceReminder = row.activated && action.nextParty === "operator" && action.nextAction === "Confirm prices";
  const reminders = priceReminder ? Number(row.price_reminded) : step.kind === "stage" ? row.history.filter(h => h.stage === step.stage).length : 0;
  const reminderStatus = row.opted_out ? "Opted out" : !remindersEnabled ? "Paused" :
    priceReminder ? (row.price_reminded ? "Price reminder sent" : "Price reminder pending") :
    step.kind === "waiting" && ownerPriceReview ? "No owner reminder during team review" :
    step.kind !== "stage" ? "No active step" : reminders >= NUDGE_MAX_PER_STAGE ? "Standard limit reached" : "Below limit";
  return {
    listingId: row.id, title: row.title, island: row.island, type: row.type, ...action, missing, ownerPriceReview,
    publicPath: row.visible ? `/${encodeURIComponent(row.destination)}/${encodeURIComponent(row.slug)}` : null,
    inquiries30d: row.inquiries, interests30d: row.interests,
    reminders, reminderLimit: priceReminder ? 1 : NUDGE_MAX_PER_STAGE, reminderStatus,
    lastReminderAt: row.history[0]?.at ?? null,
  };
}

export function summarizeOnboarding(data: Snapshot, bookingsEnabled: boolean): OnboardingDashboard {
  const followUps: OnboardingFollowUp[] = [];
  let bookablePaid = 0, bookableDining = 0;
  for (const row of data.verified) {
    const eligible = bookingsEnabled && row.visible && row.bookable && row.available;
    if (eligible && row.type === "dining") bookableDining++;
    else if (eligible && row.paid_supported) bookablePaid++;
    else followUps.push(followUp(row, bookingsEnabled, data.reminders_enabled));
  }
  followUps.sort((a, b) => Number(b.nextParty === "team") - Number(a.nextParty === "team")
    || b.inquiries30d - a.inquiries30d || b.interests30d - a.interests30d || a.missing.length - b.missing.length
    || a.title.localeCompare(b.title) || a.listingId.localeCompare(b.listingId));
  return {
    asOf: new Date(data.as_of).toISOString(), bookingsEnabled,
    invites30d: data.invitations, verifiedListings: data.verified.length, verifiedOperators: data.operators,
    bookablePaid, bookableDining, incomplete: followUps.length, paid30d: data.paid, followUps,
  };
}

export async function getOnboardingDashboard(): Promise<OnboardingDashboard> {
  const launch = await bookingLaunchEnabled();
  const db = drizzle(neon(env.DATABASE_URL));
  const { rows } = await db.execute<Snapshot>(onboardingSnapshot(launch));
  return summarizeOnboarding(rows[0], launch);
}
