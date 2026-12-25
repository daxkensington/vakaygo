import { neon } from "@neondatabase/serverless";
import { logger } from "@/lib/logger";
import {
  OUTREACH_UNHEALTHY_ALERT_MS, STALL_REPEAT_HOURS,
  buildOutreachAlert, buildOutreachRecoveredAlert, buildReviewQueueAlert, outreachStall, reviewsDue,
  type OutreachStall, type PayoutProfileChecks, type ReviewItem, type ReviewKind, type StallAlert,
} from "@/lib/ops-stalls";
import { OPS_ALERT_FEATURE, sendOpsAlert, type OpsAlertResult } from "@/server/ops-alert";

/**
 * Finds what is stuck waiting for a person and tells them (policy in
 * lib/ops-stalls.ts, delivery in server/ops-alert.ts). Runs every ten minutes
 * from /api/cron/ops-alerts; each alert repeats once a day while its cause
 * remains.
 *
 * It reads; it changes nothing but its own de-duplication rows. In particular
 * it approves nothing.
 */

/** Off only when the flag row exists and is disabled, so the watch is on without a database write. */
export const OPS_ALERTS_FLAG = "ops_alerts_enabled";
const UNHEALTHY_SINCE = "since:outreach_unhealthy";
const UNHEALTHY_ALERT = "outreach_unhealthy";

type Query = <T>(text: string, values?: unknown[]) => Promise<T[]>;

function connection(): Query {
  if (!process.env.DATABASE_URL) throw new Error("Stall alerts are unavailable without a database");
  const sql = neon(process.env.DATABASE_URL);
  return async <T>(text: string, values: unknown[] = []) => await sql.query(text, values) as T[];
}

export function appOrigin(): string {
  try {
    return new URL(process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL || "https://vakaygo.com").origin;
  } catch {
    return "https://vakaygo.com";
  }
}

export async function opsAlertsEnabled(query: Query = connection()): Promise<boolean> {
  const [row] = await query<{ enabled: boolean }>("SELECT enabled FROM feature_flags WHERE key=$1", [OPS_ALERTS_FLAG]);
  return row?.enabled !== false;
}

// ─── Claim-invitation campaign ─────────────────────────────────────

export const OUTREACH_CONTROL_SQL = `SELECT enabled,pause_reason AS "pauseReason",health_ready AS "healthReady",
    health_reason AS "healthReason",health_checked_at AS "healthCheckedAt",updated_at AS "updatedAt"
  FROM outreach_campaign_control WHERE id=true`;

/** Records the first time the problem was seen and returns it; later runs get the same time back. */
export const MARK_UNHEALTHY_SINCE_SQL = `WITH made AS (
    INSERT INTO usage_budget_counters(day,feature,bucket,calls,units)
    SELECT (now() AT TIME ZONE 'utc')::date,$1::varchar,$2::varchar,0,0
    WHERE NOT EXISTS (SELECT 1 FROM usage_budget_counters WHERE feature=$1 AND bucket=$2)
    ON CONFLICT (day,feature,bucket) DO NOTHING RETURNING updated_at
  ) SELECT coalesce((SELECT min(updated_at) FROM usage_budget_counters WHERE feature=$1 AND bucket=$2),
                    (SELECT updated_at FROM made),now()) AS since`;
export const READ_UNHEALTHY_SINCE_SQL = `SELECT min(updated_at) AS since FROM usage_budget_counters WHERE feature=$1 AND bucket=$2`;
/** Forgets the incident. A returned alert row means the person was told about it, so they are told it is over. */
export const CLEAR_UNHEALTHY_SQL = `DELETE FROM usage_budget_counters WHERE feature=$1 AND bucket=ANY($2::text[]) RETURNING bucket,calls`;

/** The driver returns timestamps as Date objects; fixtures and JSON give strings. */
type Timestamp = Date | string;
const toMs = (value: Timestamp | null | undefined) => (value instanceof Date ? value.getTime() : value ? Date.parse(value) : NaN);
type ControlRow = { enabled: boolean; pauseReason: string | null; healthReady: boolean; healthReason: string | null; healthCheckedAt: Timestamp | null; updatedAt: Timestamp | null };

export interface StallRunResult {
  dryRun: boolean;
  outreach: { state: OutreachStall["kind"] | "unknown"; reasons?: string[]; lastingMinutes?: number; alert: OpsAlertResult | "would_send" | "not_due" | "none"; recovered?: OpsAlertResult | "would_send" };
  reviews: { waiting: number; due: number; byKind: Partial<Record<ReviewKind, number>>; alert: OpsAlertResult | "would_send" | "none" };
  errors: string[];
}

const deliver = (alert: StallAlert, dedupeHours = STALL_REPEAT_HOURS) =>
  sendOpsAlert({ key: alert.key, title: alert.title, lines: alert.lines, url: alert.url, urlLabel: alert.urlLabel, dedupeHours });

async function watchOutreach(query: Query, now: Date, dryRun: boolean, origin: string): Promise<StallRunResult["outreach"]> {
  const [control] = await query<ControlRow>(OUTREACH_CONTROL_SQL);
  const stall = outreachStall(control ?? null, now);

  if (stall.kind === "healthy" || stall.kind === "paused_by_admin") {
    if (dryRun) return { state: stall.kind, alert: "none" };
    const cleared = await query<{ bucket: string; calls: number }>(CLEAR_UNHEALTHY_SQL, [OPS_ALERT_FEATURE, [UNHEALTHY_SINCE, UNHEALTHY_ALERT]]);
    const wasTold = cleared.some(row => row.bucket === UNHEALTHY_ALERT && Number(row.calls) > 0);
    if (stall.kind === "healthy" && wasTold) return { state: stall.kind, alert: "none", recovered: await deliver(buildOutreachRecoveredAlert(origin), 1) };
    return { state: stall.kind, alert: "none" };
  }

  // How long it has lasted: a self-pause and a silent check carry their own time; a failing check is timed from when it was first seen.
  let since: number;
  if (stall.kind === "auto_paused") {
    since = toMs(control?.updatedAt);
  } else if (stall.kind === "check_stale") {
    since = stall.lastCheckedAt ? toMs(stall.lastCheckedAt) : now.getTime() - OUTREACH_UNHEALTHY_ALERT_MS;
  } else {
    const [row] = await query<{ since: Timestamp | null }>(dryRun ? READ_UNHEALTHY_SINCE_SQL : MARK_UNHEALTHY_SINCE_SQL, [OPS_ALERT_FEATURE, UNHEALTHY_SINCE]);
    since = toMs(row?.since);
  }
  const lasting = Math.max(0, now.getTime() - (Number.isFinite(since) ? since : now.getTime()));
  const summary = { state: stall.kind, ...(stall.kind === "unhealthy" ? { reasons: stall.reasons } : {}), lastingMinutes: Math.floor(lasting / 60_000) };
  if (stall.kind === "unhealthy" && lasting < OUTREACH_UNHEALTHY_ALERT_MS) return { ...summary, alert: "not_due" };
  const alert = buildOutreachAlert(stall, lasting, origin);
  if (!alert) return { ...summary, alert: "none" };
  return { ...summary, alert: dryRun ? "would_send" : await deliver(alert) };
}

// ─── Reviews waiting for an administrator ──────────────────────────

const NORM = (column: string) => `regexp_replace(lower(coalesce(${column},'')),'[^a-z0-9]','','g')`;

/**
 * One query per queue, so a queue that cannot be read does not hide the others.
 * Columns: title, place, detail, waiting_since, checks. Names of people, contact
 * details and account details are never selected; the payout checks compare them
 * inside the database and return true or false.
 */
export const REVIEW_QUEUE_SQL: Record<ReviewKind, string> = {
  // Same rows as the weekly team reminder (server/onboarding-nudges.ts); timed from the latest submission.
  payout_profile: `SELECT l.title,i.name AS place,(p.payout_method||' · '||p.payout_currency)::text AS detail,p.updated_at::timestamptz AS waiting_since,
      jsonb_build_object(
        'claimVerified',vakaygo_listing_claim_verified(l.id),
        'listingSetupValid',vakaygo_listing_setup_valid(l.id),
        'termsCurrent',coalesce(n.terms_accepted_at IS NOT NULL AND n.terms_version=vakaygo_operator_terms_version(),false),
        'taxDetailsConfirmed',coalesce(p.tax_details_confirmed_at IS NOT NULL OR (p.w8ben_certified AND p.w8ben_signed_at IS NOT NULL),false),
        'taxCountryMatchesBusiness',coalesce(coalesce(p.tax_country,p.w8ben_country)=n.business_country,false),
        'bankCountryMatchesBusiness',CASE WHEN p.payout_method='bank_wire' THEN coalesce(p.bank_country=n.business_country,false) END,
        'accountHolderMatchesBusiness',CASE WHEN p.payout_method='bank_wire' THEN coalesce(${NORM("p.bank_account_holder")}<>''
          AND ${NORM("p.bank_account_holder")} IN (${NORM("n.business_legal_name")},${NORM("n.representative_name")}),false) END
      ) AS checks
    FROM operator_payout_profiles p JOIN listings l ON l.id=p.listing_id JOIN islands i ON i.id=l.island_id
    LEFT JOIN listing_onboarding n ON n.listing_id=p.listing_id AND n.operator_id=p.operator_id
    WHERE p.status='pending_review' AND p.revoked_at IS NULL ORDER BY p.updated_at ASC LIMIT 100`,
  listing: `SELECT l.title,i.name AS place,l.type::text AS detail,l.updated_at::timestamptz AS waiting_since,NULL::jsonb AS checks
    FROM listings l JOIN islands i ON i.id=l.island_id JOIN users u ON u.id=l.operator_id
    WHERE l.status='pending_review' AND lower(u.email) NOT IN ('unclaimed@vakaygo.com','demo@vakaygo.com')
    ORDER BY l.updated_at ASC LIMIT 300`,
  claim: `SELECT l.title,i.name AS place,NULL::text AS detail,c.created_at::timestamptz AS waiting_since,NULL::jsonb AS checks
    FROM listing_claims c JOIN listings l ON l.id=c.listing_id JOIN islands i ON i.id=l.island_id
    WHERE c.status='pending' ORDER BY c.created_at ASC LIMIT 100`,
  dispute: `SELECT l.title,i.name AS place,d.status::text AS detail,d.created_at::timestamptz AS waiting_since,NULL::jsonb AS checks
    FROM disputes d JOIN bookings b ON b.id=d.booking_id JOIN listings l ON l.id=b.listing_id JOIN islands i ON i.id=l.island_id
    WHERE d.status IN ('open','under_review') ORDER BY d.created_at ASC LIMIT 100`,
  report: `SELECT NULL::text AS title,NULL::text AS place,r.target_type::text AS detail,r.created_at::timestamptz AS waiting_since,NULL::jsonb AS checks
    FROM reports r WHERE r.status='pending' ORDER BY r.created_at ASC LIMIT 100`,
  id_verification: `SELECT NULL::text AS title,NULL::text AS place,NULL::text AS detail,v.created_at::timestamptz AS waiting_since,NULL::jsonb AS checks
    FROM id_verifications v WHERE v.status='pending' ORDER BY v.created_at ASC LIMIT 100`,
};

type ReviewRow = { title: string | null; place: string | null; detail: string | null; waiting_since: Timestamp; checks: PayoutProfileChecks | null };

async function watchReviews(query: Query, now: Date, dryRun: boolean, origin: string, errors: string[]): Promise<StallRunResult["reviews"]> {
  const items: ReviewItem[] = [];
  for (const kind of Object.keys(REVIEW_QUEUE_SQL) as ReviewKind[]) {
    try {
      const rows = await query<ReviewRow>(REVIEW_QUEUE_SQL[kind]);
      for (const row of rows) items.push({ kind, title: row.title, place: row.place, detail: row.detail, waitingSince: row.waiting_since, checks: row.checks ?? null });
    } catch (error) {
      errors.push(`review queue unreadable: ${kind}`);
      logger.error("Stall alerts: review queue unreadable", { kind, error });
    }
  }
  const due = reviewsDue(items, now);
  const byKind: Partial<Record<ReviewKind, number>> = {};
  for (const item of due) byKind[item.kind] = (byKind[item.kind] ?? 0) + 1;
  const alert = buildReviewQueueAlert(items, now, origin);
  if (!alert) return { waiting: items.length, due: 0, byKind, alert: "none" };
  return { waiting: items.length, due: due.length, byKind, alert: dryRun ? "would_send" : await deliver(alert) };
}

/** One pass. Safe to overlap: each alert's database row is its send claim. */
export async function runOpsStallAlerts(options: { now?: Date; dryRun?: boolean } = {}): Promise<StallRunResult> {
  const now = options.now ?? new Date();
  const dryRun = options.dryRun === true;
  const origin = appOrigin();
  const query = connection();
  const errors: string[] = [];
  let outreach: StallRunResult["outreach"] = { state: "unknown", alert: "none" };
  try {
    outreach = await watchOutreach(query, now, dryRun, origin);
  } catch (error) {
    errors.push("campaign state unreadable");
    logger.error("Stall alerts: campaign state unreadable", { error });
  }
  let reviews: StallRunResult["reviews"] = { waiting: 0, due: 0, byKind: {}, alert: "none" };
  try {
    reviews = await watchReviews(query, now, dryRun, origin, errors);
  } catch (error) {
    errors.push("review queues unreadable");
    logger.error("Stall alerts: review queues unreadable", { error });
  }
  return { dryRun, outreach, reviews, errors };
}
