import { createHmac, timingSafeEqual } from "node:crypto";
import { neon } from "@neondatabase/serverless";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { TEAM_INBOX } from "@/lib/booking-request";
import { signInHref } from "@/lib/claim-return";
import { checkRecipientSendingWindow, isRestDay } from "@/lib/outreach-timezone";
import { withinOperatorHours } from "@/lib/outreach-campaign-policy";
import {
  adminReviewDue, agreementContext, beforeSetupPage, completedSteps, decideNudge, describeNextStep, listingGapsFromFlags, nextOnboardingStep, priceOnFile, setupPageItems, setupPageNewsDue, snapshotFromOnboardingRow,
  NUDGE_MAX_PER_STAGE, NUDGE_MIN_GAP_MS, NUDGE_OPERATOR_GAP_MS, ONBOARDING_CHECKLIST, SETUP_ITEM,
  type NudgeSkipReason, type OnboardingStage, type SetupPageMail,
} from "@/lib/onboarding-nudges";
import { CATEGORY_RATES } from "@/lib/pricing";
import { OPERATOR_TERMS_VERSION } from "@/server/business-onboarding";
import { sendOnboardingNudge, sendOnboardingReviewReminderToTeam, sendPriceConfirmationReminder, sendSetupPageEmail } from "@/server/email-requests";
import { createNotification } from "@/server/notifications";
import { createSetupLinkToken, setupLinkUrl } from "@/server/operator-setup-link";

/**
 * Operator onboarding nudges — the I/O half of lib/onboarding-nudges.ts.
 *
 * Every 4 hours the cron checks incomplete listings and previously activated
 * listings that only need a price confirmation. Each send first reserves a
 * reminder row. For a price reminder the reservation covers the whole cycle
 * and survives uncertain provider responses.
 *
 * Payout profiles and listings that have waited on VakayGo's own review for
 * two days get the team one reminder a week, with an in-app note to admins.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const NUDGE_FEATURE_FLAG = "operator_onboarding_nudges_enabled";
/** Changes the content of reminders already due. */
export const SETUP_PAGE_MAIL_FLAG = "operator_setup_page_mail_enabled";
/** Separate permission for the one-time SETUP_PAGE_NEWS exception to the per-step cap. */
export const SETUP_PAGE_RECONTACT_FLAG = "operator_setup_page_recontact_enabled";
/** Companies registered here are not paid through the setup page: Canada uses Stripe, the United States is not supported yet. */
const PAID_ANOTHER_WAY = new Set(["CA", "US"]);

/**
 * Resend allows 10 requests a second. The first production run fired 13 sends
 * inside one second and lost two of them (plus the team digest) to 429s, so
 * every send is spaced out and a rate-limited one is retried once after a beat.
 */
export const SEND_SPACING_MS = 250;
const RATE_LIMIT_RETRY_MS = 1_200;
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
function isRateLimited(error: unknown) {
  return /too many requests|rate limit|429/i.test(error instanceof Error ? error.message : String(error));
}
async function paced<T>(send: () => Promise<T>): Promise<T> {
  try {
    return await send();
  } catch (error) {
    if (!isRateLimited(error)) throw error;
    await sleep(RATE_LIMIT_RETRY_MS);
    return await send();
  } finally {
    await sleep(SEND_SPACING_MS);
  }
}

function db() {
  if (!process.env.DATABASE_URL) throw new Error("Onboarding nudges are unavailable without a database");
  return neon(process.env.DATABASE_URL);
}
async function query<T>(text: string, values: unknown[] = []): Promise<T[]> {
  return await db().query(text, values) as T[];
}

export function appOrigin(): string {
  const configured = process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL || "https://vakaygo.com";
  try {
    const url = new URL(configured);
    return url.origin;
  } catch {
    return "https://vakaygo.com";
  }
}

// ─── Stop link ─────────────────────────────────────────────────────

function stopSignature(operatorId: string) {
  if (env.AUTH_SECRET.length < 32) throw new Error("Reminder signing unavailable");
  return createHmac("sha256", env.AUTH_SECRET).update(`onboarding-nudges-v1:${operatorId}`).digest("base64url");
}
export function nudgeStopToken(operatorId: string) {
  return `${operatorId}.${stopSignature(operatorId)}`;
}
export function verifyNudgeStopToken(token: string | null | undefined): string | null {
  if (typeof token !== "string" || token.length > 200) return null;
  const dot = token.indexOf(".");
  if (dot < 0) return null;
  const operatorId = token.slice(0, dot);
  const signature = token.slice(dot + 1);
  if (!UUID.test(operatorId) || !signature) return null;
  const expected = Buffer.from(stopSignature(operatorId));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  return operatorId.toLowerCase();
}
export function nudgeStopUrl(operatorId: string, origin = appOrigin()) {
  return `${origin}/api/onboarding-nudges/stop?token=${encodeURIComponent(nudgeStopToken(operatorId))}`;
}
export async function recordNudgeOptOut(operatorId: string, source = "email_link"): Promise<boolean> {
  if (!UUID.test(operatorId)) return false;
  const rows = await query<{ operator_id: string }>(
    `INSERT INTO operator_onboarding_nudge_optouts(operator_id,source) SELECT id,$2 FROM users WHERE id=$1::uuid
     ON CONFLICT (operator_id) DO UPDATE SET source=EXCLUDED.source RETURNING operator_id`, [operatorId, source.slice(0, 32)]);
  return rows.length > 0;
}

// ─── Feature flag ──────────────────────────────────────────────────

async function flagEnabled(key: string): Promise<boolean> {
  const [row] = await query<{ enabled: boolean }>("SELECT enabled FROM feature_flags WHERE key=$1", [key]);
  return row?.enabled === true;
}
export const nudgesEnabled = () => flagEnabled(NUDGE_FEATURE_FLAG);

// ─── Candidates ────────────────────────────────────────────────────

type CandidateRow = {
  listing_id: string; operator_id: string; title: string; listing_status: string;
  price_cycle_id: string | null; price_currency: string; price_current: boolean | null;
  listing_type: string; price_amount: string | null; price_unit: string | null; max_guests: number | null; other_listing_open: boolean;
  island_slug: string; island_name: string; island_timezone: string | null;
  operator_email: string; operator_name: string | null; business_name: string | null; email_verified: boolean; can_use_link: boolean;
  business_legal_name: string | null; business_country: string | null; business_address: string | null; representative_name: string | null;
  authority_accepted_at: string | null; terms_version: string | null; terms_accepted_at: string | null;
  stripe_account_id: string | null; provider_revoked_at: string | null;
  charges_enabled: boolean; payouts_enabled: boolean; details_submitted: boolean; card_payments_active: boolean; transfers_active: boolean;
  activated_at: string | null; suspended_at: string | null; progress_at: string;
  claim_valid: boolean; listing_valid: boolean;
  has_price: boolean; has_capacity: boolean; has_policy: boolean; has_open_dates: boolean; has_price_unit: boolean;
  session_version: number;
  payout_status: string | null; payout_revoked_at: string | null; tax_details_confirmed_at: string | null; w8ben_certified: boolean | null; w8ben_signed_at: string | null;
  opted_out: boolean; operator_last_nudged_at: string | null;
  history: { stage: string; sentAt: string }[];
};

// Renewal is keyed to the most recent confirmation, even when the price is unchanged.
// A listing without any prior confirmation uses its own id for the initial prompt.
const latestPrice = `LEFT JOIN LATERAL (
  SELECT c.id,c.expires_at FROM listing_price_confirmations c
  WHERE c.listing_id=l.id AND c.operator_id=l.operator_id
  ORDER BY c.confirmed_at DESC,c.id DESC LIMIT 1
) pc ON true`;

async function candidates(priceReminders: boolean, now: Date): Promise<CandidateRow[]> {
  const priceDue = priceReminders ? `OR (
    n.activated_at IS NOT NULL AND i.is_active AND vakaygo_listing_ready_except_price(l.id)
    AND (NOT vakaygo_listing_price_current(l.id) OR pc.expires_at<=$1::timestamptz)
    AND NOT EXISTS (SELECT 1 FROM operator_onboarding_nudges h WHERE h.listing_id=l.id
      AND h.operator_id=l.operator_id AND h.price_cycle_id=coalesce(pc.id,l.id))
  )` : "";
  return query<CandidateRow>(`
    SELECT l.id listing_id,l.operator_id,l.title,l.status listing_status,
      ${priceReminders ? "CASE WHEN n.activated_at IS NOT NULL THEN coalesce(pc.id,l.id) END" : "NULL::uuid"} price_cycle_id,
      l.price_currency,${priceReminders ? "vakaygo_listing_price_current(l.id)" : "NULL::boolean"} price_current,
      l.type::text listing_type,l.price_amount::text price_amount,l.price_unit,l.max_guests,
      EXISTS(SELECT 1 FROM listing_onboarding o WHERE o.operator_id=l.operator_id AND o.listing_id<>l.id AND vakaygo_listing_bookable(o.listing_id)) other_listing_open,
      i.slug island_slug,i.name island_name,i.timezone island_timezone,
      u.email operator_email,u.name operator_name,u.business_name,coalesce(u.email_verified,false) email_verified,u.session_version,
      (u.role='operator' AND NOT coalesce(u.totp_enabled,false)) can_use_link,
      n.business_legal_name,n.business_country,n.business_address,n.representative_name,
      n.authority_accepted_at,n.terms_version,n.terms_accepted_at,
      n.stripe_account_id,n.provider_revoked_at,
      n.charges_enabled,n.payouts_enabled,n.details_submitted,n.card_payments_active,n.transfers_active,
      n.activated_at,n.suspended_at,n.updated_at progress_at,
      vakaygo_listing_claim_verified(l.id) claim_valid,vakaygo_listing_setup_valid(l.id) listing_valid,
      coalesce(l.price_amount>0,false) has_price,coalesce(l.max_guests>0,false) has_capacity,
      coalesce(l.price_unit IN ('night','person','group','hour','day','trip','vehicle','event','session','meal','entry','ticket'),false) has_price_unit,
      l.cancellation_policy IN ('flexible','moderate','strict','non_refundable') has_policy,
      EXISTS(SELECT 1 FROM availability a WHERE a.listing_id=l.id AND a.date>=current_date AND a.is_blocked=false
        AND a.spots>0 AND a.spots_remaining>0 AND a.spots_remaining<=a.spots AND (a.price_override IS NULL OR a.price_override>0)) has_open_dates,
      p.status payout_status,p.revoked_at payout_revoked_at,p.tax_details_confirmed_at,p.w8ben_certified,p.w8ben_signed_at,
      EXISTS(SELECT 1 FROM operator_onboarding_nudge_optouts o WHERE o.operator_id=l.operator_id) opted_out,
      (SELECT max(x.sent_at) FROM operator_onboarding_nudges x WHERE x.operator_id=l.operator_id AND x.stage<>'admin_review') operator_last_nudged_at,
      coalesce((SELECT json_agg(json_build_object('stage',x.stage,'sentAt',x.sent_at) ORDER BY x.sent_at DESC)
                FROM operator_onboarding_nudges x WHERE x.listing_id=l.id AND x.stage<>'admin_review'),'[]'::json) history
    FROM listing_onboarding n
    JOIN listings l ON l.id=n.listing_id AND l.operator_id=n.operator_id
    JOIN users u ON u.id=l.operator_id
    JOIN islands i ON i.id=l.island_id
    LEFT JOIN operator_payout_profiles p ON p.listing_id=l.id AND p.operator_id=l.operator_id
    ${priceReminders ? latestPrice : ""}
    WHERE n.suspended_at IS NULL AND (n.activated_at IS NULL ${priceDue})
      AND u.role IN ('operator','admin')
      AND lower(u.email) NOT IN ('unclaimed@vakaygo.com','demo@vakaygo.com')
    ORDER BY (n.activated_at IS NOT NULL) DESC,n.updated_at ASC,l.id LIMIT 200`, priceReminders ? [now.toISOString()] : []);
}

type ReminderStage = OnboardingStage | "price_confirmation";
function priceReminderDecision(row: CandidateRow, operatorLast: number | null, now: Date):
  { send: false; reason: NudgeSkipReason } | { send: true; stage: "price_confirmation"; nudgeNumber: 1; final: true } {
  if (!row.activated_at || !row.claim_valid || row.suspended_at || row.listing_status !== "active") return { send: false, reason: "not_actionable" };
  if (row.opted_out) return { send: false, reason: "opted_out" };
  if (!row.email_verified) return { send: false, reason: "email_unverified" };
  if (!row.operator_email?.includes("@")) return { send: false, reason: "no_email" };
  if (row.history.some(entry => now.getTime() - Date.parse(entry.sentAt) < NUDGE_MIN_GAP_MS)) return { send: false, reason: "recently_nudged" };
  if (operatorLast !== null && now.getTime() - operatorLast < NUDGE_OPERATOR_GAP_MS) return { send: false, reason: "operator_recently_nudged" };
  return { send: true, stage: "price_confirmation", nudgeNumber: 1, final: true };
}

/** The owner may have confirmed, changed the price or opted out while the job was running. */
async function verifyPriceReminder(row: CandidateRow, to: string) {
  const [eligible] = await query<{ id: string }>(`
    SELECT l.id FROM listings l JOIN users u ON u.id=l.operator_id JOIN islands i ON i.id=l.island_id
    ${latestPrice}
    WHERE l.id=$1::uuid AND l.operator_id=$2::uuid AND lower(trim(u.email))=$3 AND u.email_verified
      AND i.is_active AND coalesce(pc.id,l.id)=$4::uuid AND l.price_amount=$5::numeric
      AND l.price_currency=$6 AND l.price_unit=$7
      AND vakaygo_listing_ready_except_price(l.id) AND NOT vakaygo_listing_price_current(l.id)
      AND vakaygo_listing_claim_verified(l.id)
      AND EXISTS (SELECT 1 FROM feature_flags WHERE key='operator_onboarding_nudges_enabled' AND enabled)
      AND NOT EXISTS (SELECT 1 FROM operator_onboarding_nudge_optouts WHERE operator_id=l.operator_id)`,
    [row.listing_id, row.operator_id, to, row.price_cycle_id, row.price_amount, row.price_currency, row.price_unit]);
  if (!eligible) throw new Error("Price reminder no longer eligible");
}

/**
 * What the database allows. Migration 0022 adds the "agreement_update" stage
 * to the stage CHECK and the one-time sign-in marker; a git deploy applies no
 * migration, so each run asks instead of assuming.
 */
export interface NudgeCapabilities { agreementStage: boolean; setupLinks: boolean; priceReminders: boolean }
export async function nudgeCapabilities(): Promise<NudgeCapabilities> {
  try {
    const [row] = await query<{ agreement_stage: boolean; setup_links: boolean; price_reminders: boolean }>(`
      SELECT EXISTS(SELECT 1 FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid
               WHERE t.relname='operator_onboarding_nudges' AND c.contype='c'
                 AND pg_get_constraintdef(c.oid) LIKE '%agreement_update%') agreement_stage,
             EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema()
               AND table_name='operator_onboarding_nudges' AND column_name='signin_used_at') setup_links,
             EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema()
               AND table_name='operator_onboarding_nudges' AND column_name='price_cycle_id') price_reminders`);
    return { agreementStage: row?.agreement_stage === true, setupLinks: row?.setup_links === true, priceReminders: row?.price_reminders === true };
  } catch (error) {
    logger.warn("Onboarding nudge capabilities unavailable", { error });
    return { agreementStage: false, setupLinks: false, priceReminders: false };
  }
}

export interface NudgeRunResult {
  dryRun: boolean;
  candidates: number;
  sent: { listingId: string; title: string; stage: ReminderStage; to: string; nudgeNumber: number }[];
  /** Dry run only: who would have been emailed right now. */
  wouldSend: { listingId: string; title: string; stage: ReminderStage; to: string; nudgeNumber: number; localTime: string; setupPage?: SetupPageMail }[];
  skipped: Partial<Record<NudgeSkipReason | "claimed_elsewhere", number>>;
  outsideHours: { listingId: string; stage: ReminderStage; localTime: string; timeZone: string }[];
  failed: { listingId: string; error: string }[];
  team: { items: number; sent: boolean; dueListings: string[] };
}

/** Run one pass. Safe to call concurrently: the database row is the send claim. Only dry runs may simulate feature flags. */
export async function runOnboardingNudges(options: { now?: Date; dryRun?: boolean; setupPageMail?: boolean; previewRecontact?: boolean } = {}): Promise<NudgeRunResult> {
  const now = options.now ?? new Date();
  const dryRun = options.dryRun === true;
  const origin = appOrigin();
  const previewSetup = dryRun && options.setupPageMail === true;
  const [capabilities, setupPageMail, recontact] = await Promise.all([
    nudgeCapabilities(),
    previewSetup ? true : flagEnabled(SETUP_PAGE_MAIL_FLAG),
    previewSetup ? options.previewRecontact === true : flagEnabled(SETUP_PAGE_RECONTACT_FLAG),
  ]);
  const rows = await candidates(capabilities.priceReminders, now);
  const result: NudgeRunResult = { dryRun, candidates: rows.length, sent: [], wouldSend: [], skipped: {}, outsideHours: [], failed: [], team: { items: 0, sent: false, dueListings: [] } };
  const skip = (reason: keyof NudgeRunResult["skipped"]) => { result.skipped[reason] = (result.skipped[reason] || 0) + 1; };
  const nudgedOperators = new Map<string, number>();

  for (const row of rows) {
    const snapshot = snapshotFromOnboardingRow({
      claimValid: row.claim_valid, listingValid: row.listing_valid, listingStatus: row.listing_status,
      businessLegalName: row.business_legal_name, businessCountry: row.business_country, businessAddress: row.business_address,
      representativeName: row.representative_name, authorityAcceptedAt: row.authority_accepted_at,
      termsVersion: row.terms_version, termsAcceptedAt: row.terms_accepted_at,
      stripeAccountId: row.stripe_account_id, providerRevokedAt: row.provider_revoked_at,
      chargesEnabled: row.charges_enabled, payoutsEnabled: row.payouts_enabled, detailsSubmitted: row.details_submitted,
      cardPaymentsActive: row.card_payments_active, transfersActive: row.transfers_active,
      activatedAt: row.activated_at, suspendedAt: row.suspended_at,
      payoutStatus: row.payout_status, payoutRevokedAt: row.payout_revoked_at, taxDetailsConfirmedAt: row.tax_details_confirmed_at, w8benCertified: row.w8ben_certified, w8benSignedAt: row.w8ben_signed_at,
    }, OPERATOR_TERMS_VERSION);
    const policyStep = nextOnboardingStep(snapshot);
    // Until the database accepts the new stage, a revised agreement is reminded under the old one (same copy, old count).
    const step = policyStep.kind === "stage" && policyStep.stage === "agreement_update" && !capabilities.agreementStage
      ? { kind: "stage" as const, stage: "business_details" as const } : policyStep;
    const operatorLast = nudgedOperators.get(row.operator_id) ?? (row.operator_last_nudged_at ? Date.parse(row.operator_last_nudged_at) : null);
    const history = Array.isArray(row.history) ? row.history : [];
    const input = {
      step, progressAt: row.progress_at, optedOut: row.opted_out, email: row.operator_email, emailVerified: row.email_verified,
      history, operatorLastNudgedAt: operatorLast === null ? null : new Date(operatorLast),
    };
    const listingGaps = listingGapsFromFlags({ hasPrice: row.has_price, hasCapacity: row.has_capacity, hasPolicy: row.has_policy, hasOpenDates: row.has_open_dates, hasPriceUnit: row.has_price_unit });
    const priceReminder = capabilities.priceReminders && !!row.price_cycle_id;
    const items = !priceReminder && setupPageMail && !PAID_ANOTHER_WAY.has(row.business_country || "") ? setupPageItems(snapshot, listingGaps) : null;
    if (items && row.price_current === false) items.push("confirmation of your saved prices");
    let decision = priceReminder ? priceReminderDecision(row, operatorLast, now) : decideNudge(input, now);
    let news = false;
    if (recontact && !decision.send && items && step.kind === "stage" && setupPageNewsDue(input, now)) {
      const nudgeNumber = history.filter(entry => entry.stage === step.stage).length + 1;
      decision = { send: true, stage: step.stage, nudgeNumber, final: nudgeNumber >= NUDGE_MAX_PER_STAGE };
      news = true;
    }
    if (!decision.send) { skip(decision.reason); continue; }
    const content = describeNextStep(step, {
      listingId: row.listing_id, stripeConnected: snapshot.stripeConnected, listingGaps,
      agreement: agreementContext(snapshot.requirements, row.terms_accepted_at ? row.terms_version : null, OPERATOR_TERMS_VERSION),
    });
    const href = priceReminder ? `/operator/listings/${row.listing_id}#confirm-prices` : content?.href;
    if (!href) { skip("not_actionable"); continue; }
    const setupPage: SetupPageMail | undefined = items ? {
      items,
      onFile: priceOnFile({ priceAmount: row.price_amount, priceCurrency: row.price_currency, priceUnit: row.price_unit, maxGuests: row.max_guests }, listingGaps),
      feePercent: row.listing_type === "dining" ? 0 : Math.round((CATEGORY_RATES[row.listing_type] || CATEGORY_RATES.tour).operatorFee * 100),
      payoutReview: !snapshot.requirements.payments,
      hadReminders: history.some(entry => beforeSetupPage(entry.sentAt)),
      saidLast: news,
      otherListingOpen: row.other_listing_open === true && [SETUP_ITEM.company, SETUP_ITEM.payout].some(item => items.includes(item)),
    } : undefined;

    // Daytime on a working day where the business is: the destination's zone first, then its registered country.
    const window = checkRecipientSendingWindow({ timeZoneOverride: row.island_timezone, islandSlug: row.island_slug, country: row.business_country, email: row.operator_email }, now);
    if (!window.allowed || !withinOperatorHours(window.localHour, window.localMinute) || isRestDay(now, window.timeZone)) {
      result.outsideHours.push({ listingId: row.listing_id, stage: decision.stage, localTime: window.localTimeFormatted, timeZone: window.timeZone });
      continue;
    }
    const to = row.operator_email.trim().toLowerCase();
    if (dryRun) {
      result.wouldSend.push({ listingId: row.listing_id, title: row.title, stage: decision.stage, to, nudgeNumber: decision.nudgeNumber, localTime: window.localTimeFormatted, ...(setupPage ? { setupPage } : {}) });
      nudgedOperators.set(row.operator_id, now.getTime());
      continue;
    }

    // Claim first; only the winner sends.
    const claimed = priceReminder ? await query<{ id: string }>(
      `INSERT INTO operator_onboarding_nudges(listing_id,operator_id,stage,recipient,sent_on,sent_at,price_cycle_id)
       VALUES($1::uuid,$2::uuid,$3,$4,($5::timestamptz)::date,$5::timestamptz,$6::uuid)
       ON CONFLICT DO NOTHING RETURNING id`,
      [row.listing_id, row.operator_id, decision.stage, to, now.toISOString(), row.price_cycle_id],
    ) : await query<{ id: string }>(
      `INSERT INTO operator_onboarding_nudges(listing_id,operator_id,stage,recipient,sent_on,sent_at)
       VALUES($1::uuid,$2::uuid,$3,$4,($5::timestamptz)::date,$5::timestamptz)
       ON CONFLICT (listing_id,stage,sent_on) DO NOTHING RETURNING id`,
      [row.listing_id, row.operator_id, decision.stage, to, now.toISOString()]);
    // Whoever claimed it, this owner has now been written to: an overlapping run must not mail the next listing.
    nudgedOperators.set(row.operator_id, now.getTime());
    if (!claimed.length) { skip("claimed_elsewhere"); continue; }
    // The button signs the business in (one use, seven days) when the database can record that use and the account may use such a link.
    const setupToken = capabilities.setupLinks && row.can_use_link
      ? createSetupLinkToken({ nudgeId: claimed[0].id, operatorId: row.operator_id, sessionVersion: Number(row.session_version), sentAt: now, next: href })
      : null;
    const { nudgeNumber, final } = decision;
    let priceDispatchStarted = false;
    try {
      const common = {
        to, operatorName: row.operator_name || row.business_name, listingTitle: row.title, nudgeNumber, final,
        actionUrl: setupToken ? setupLinkUrl(origin, setupToken, href) : origin + href,
        signsIn: setupToken !== null,
        stopUrl: nudgeStopUrl(row.operator_id, origin),
      };
      const checklist = ONBOARDING_CHECKLIST.map(item => ({ label: item.label, done: snapshot.requirements[item.key] === true }));
      if (typeof row.price_current === "boolean") checklist.push({ label: "Confirm saved prices every 90 days or when prices change", done: row.price_current });
      const delivery = await paced(() => priceReminder ? sendPriceConfirmationReminder({
        ...common, price: row.price_amount!, currency: row.price_currency, unit: row.price_unit!,
        initial: row.price_cycle_id === row.listing_id,
      }, {
        idempotencyKey: `price-reminder-${claimed[0].id}`,
        beforeSend: async () => { await verifyPriceReminder(row, to); priceDispatchStarted = true; },
      }) : setupPage ? sendSetupPageEmail({
        ...common, ...setupPage,
        signInUrl: origin + signInHref(null, { method: "email", next: href }),
      }) : sendOnboardingNudge({
        ...common,
        islandName: row.island_name,
        next: content!,
        checklist,
        completed: completedSteps(snapshot.requirements) + Number(row.price_current === true),
        total: checklist.length,
      }));
      const messageId = delivery?.data?.id;
      // The mail is out: losing its id must not delete the row, or the next run would send it again.
      if (messageId) await query("UPDATE operator_onboarding_nudges SET provider_message_id=$2 WHERE id=$1::uuid", [claimed[0].id, String(messageId).slice(0, 128)])
        .catch(error => logger.warn("Onboarding nudge message id not saved", { listingId: row.listing_id, error }));
      result.sent.push({ listingId: row.listing_id, title: row.title, stage: decision.stage, to, nudgeNumber: decision.nudgeNumber });
    } catch (error) {
      // A timeout after a price send may mean the provider accepted it. Never
      // start a new send for this cycle without resolving that uncertainty.
      if (!priceDispatchStarted) {
        await query("DELETE FROM operator_onboarding_nudges WHERE id=$1::uuid", [claimed[0].id]).catch(() => undefined);
        nudgedOperators.delete(row.operator_id);
      }
      logger.error("Onboarding nudge failed", { listingId: row.listing_id, stage: decision.stage, error });
      result.failed.push({ listingId: row.listing_id, error: error instanceof Error ? error.message : "send failed" });
    }
  }

  try {
    result.team = await remindTeamAboutReviews(now, dryRun, origin);
  } catch (error) {
    logger.error("Onboarding review reminder failed", { error });
  }
  if (result.sent.length || result.failed.length || result.team.sent) logger.info("Onboarding nudges", { sent: result.sent.length, failed: result.failed.length, team: result.team });
  return result;
}

// ─── Team: items waiting on VakayGo ────────────────────────────────

type ReviewRow = {
  kind: "payout_profile" | "listing"; listing_id: string; operator_id: string; title: string; island_name: string;
  waiting_since: string; detail: string | null; last_reminder_at: string | null;
};

async function remindTeamAboutReviews(now: Date, dryRun: boolean, origin: string): Promise<NudgeRunResult["team"]> {
  const rows = await query<ReviewRow>(`
    SELECT 'payout_profile'::text kind,p.listing_id,l.operator_id,l.title,i.name island_name,p.created_at::timestamptz waiting_since,
      (p.payout_method||' · '||p.payout_currency)::text detail,
      (SELECT max(x.sent_at) FROM operator_onboarding_nudges x WHERE x.listing_id=p.listing_id AND x.stage='admin_review') last_reminder_at
    FROM operator_payout_profiles p JOIN listings l ON l.id=p.listing_id JOIN islands i ON i.id=l.island_id
    WHERE p.status='pending_review' AND p.revoked_at IS NULL
    UNION ALL
    SELECT 'listing'::text,l.id,l.operator_id,l.title,i.name,l.updated_at::timestamptz,l.type::text,
      (SELECT max(x.sent_at) FROM operator_onboarding_nudges x WHERE x.listing_id=l.id AND x.stage='admin_review')
    FROM listings l JOIN islands i ON i.id=l.island_id JOIN users u ON u.id=l.operator_id
    WHERE l.status='pending_review' AND lower(u.email) NOT IN ('unclaimed@vakaygo.com','demo@vakaygo.com')
    ORDER BY 6 ASC LIMIT 50`);
  const due = rows.filter(row => adminReviewDue({ waitingSince: row.waiting_since, lastReminderAt: row.last_reminder_at }, now));
  const team = { items: due.length, sent: false, dueListings: due.map(row => row.listing_id) };
  if (!due.length || dryRun) return team;

  const claimed: string[] = [];
  for (const row of due) {
    const inserted = await query<{ id: string }>(
      `INSERT INTO operator_onboarding_nudges(listing_id,operator_id,stage,recipient,sent_on,sent_at)
       VALUES($1::uuid,$2::uuid,'admin_review',$3,($4::timestamptz)::date,$4::timestamptz)
       ON CONFLICT (listing_id,stage,sent_on) DO NOTHING RETURNING id`,
      [row.listing_id, row.operator_id, TEAM_INBOX, now.toISOString()]);
    if (inserted.length) claimed.push(inserted[0].id);
  }
  if (!claimed.length) return team; // another run already reminded the team today
  try {
    await paced(() => sendOnboardingReviewReminderToTeam({
      items: due.map(row => ({ kind: row.kind, title: row.title, islandName: row.island_name, waitingSince: row.waiting_since, detail: row.detail })),
      payoutUrl: origin + "/admin/payout-profiles",
      listingsUrl: origin + "/admin/listings",
    }));
    team.sent = true;
  } catch (error) {
    await query(`DELETE FROM operator_onboarding_nudges WHERE id = ANY($1::uuid[])`, [claimed]).catch(() => undefined);
    throw error;
  }
  const admins = await query<{ id: string }>("SELECT id FROM users WHERE role='admin'");
  const payoutCount = due.filter(row => row.kind === "payout_profile").length;
  const listingCount = due.length - payoutCount;
  const summary = [payoutCount ? `${payoutCount} payout profile${payoutCount === 1 ? "" : "s"}` : "", listingCount ? `${listingCount} listing${listingCount === 1 ? "" : "s"}` : ""].filter(Boolean).join(" and ");
  await Promise.all(admins.map(admin => createNotification({
    userId: admin.id, type: "system",
    title: "Onboarding review waiting",
    body: `${summary} waiting on VakayGo for more than two days: ${due.map(row => row.title).slice(0, 3).join(", ")}${due.length > 3 ? "…" : ""}`,
    link: payoutCount ? "/admin/payout-profiles" : "/admin/listings",
  }).catch(() => undefined)));
  return team;
}
