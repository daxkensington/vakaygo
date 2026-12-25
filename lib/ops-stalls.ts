/**
 * What counts as "stuck waiting for a person", and how to say it in a phone
 * alert. Pure policy: the I/O half is server/ops-stalls.ts, delivery is
 * server/ops-alert.ts.
 *
 * Two kinds of stall are watched:
 *
 *  1. The claim-invitation campaign cannot send. In November 2026 the mail
 *     provider's API key expired and the campaign was held for four weeks; the
 *     only notice was one email to a shared inbox on the day it stopped.
 *  2. Something a business submitted is waiting for an administrator: a payout
 *     profile, a new listing, a claim, a dispute, a report or an identity check.
 *     Three payout profiles waited two to seven weeks that way.
 *
 * Nothing here approves anything. A payout profile is a business's own bank,
 * PayPal or Wise details for manual settlement, chosen where a connected
 * payment account is not available. No provider verifies those details, so
 * there is no automatic rule to apply: the alert carries the checks the
 * database can make, and a person decides.
 */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** A review has to wait this long before it is raised. */
export const REVIEW_WAIT_ALERT_MS = 24 * HOUR;
/** A sending problem has to last this long before it is raised: one failed check is not an outage. */
export const OUTREACH_UNHEALTHY_ALERT_MS = HOUR;
/** The health check runs every ten minutes; no result for this long means the check itself stopped. */
export const OUTREACH_CHECK_STALE_MS = HOUR;
/** Every alert repeats once a day while its cause remains. */
export const STALL_REPEAT_HOURS = 24;

const ms = (value: Date | string) => (value instanceof Date ? value.getTime() : Date.parse(value));

export function waitedDays(waitingSince: Date | string, now: Date): number {
  const elapsed = now.getTime() - ms(waitingSince);
  return Number.isFinite(elapsed) ? Math.max(0, Math.floor(elapsed / DAY)) : 0;
}

// ─── Claim-invitation campaign ─────────────────────────────────────

export interface OutreachControlSnapshot {
  enabled: boolean;
  pauseReason: string | null;
  healthReady: boolean;
  healthReason: string | null;
  healthCheckedAt: Date | string | null;
}

/**
 * The two reasons the campaign records when it pauses ITSELF
 * (server/outreach-campaign-send.ts). A pause an administrator chose is left
 * alone: that is a decision, not a stall.
 */
export const AUTO_PAUSE_REASONS = [
  "Provider outcome requires review before resuming.",
  "Provider rejected a campaign request; review the recorded attempt before resuming.",
] as const;

export type OutreachStall =
  | { kind: "healthy" }
  | { kind: "paused_by_admin" }
  | { kind: "auto_paused" }
  | { kind: "check_stale"; lastCheckedAt: string | null }
  | { kind: "unhealthy"; reasons: string[] };

/** Machine strings only: a provider's free text never reaches an alert. */
export function safeHealthReasons(raw: string | null | undefined): string[] {
  const reasons = String(raw ?? "").split(",").map(value => value.trim().toLowerCase())
    .filter(value => /^[a-z0-9_]{1,80}$/.test(value));
  return [...new Set(reasons)].slice(0, 6);
}

export function outreachStall(control: OutreachControlSnapshot | null, now: Date): OutreachStall {
  if (!control) return { kind: "check_stale", lastCheckedAt: null };
  if (!control.enabled) {
    return (AUTO_PAUSE_REASONS as readonly string[]).includes(String(control.pauseReason ?? "").trim())
      ? { kind: "auto_paused" } : { kind: "paused_by_admin" };
  }
  const checked = control.healthCheckedAt === null ? NaN : ms(control.healthCheckedAt);
  if (!Number.isFinite(checked) || now.getTime() - checked > OUTREACH_CHECK_STALE_MS) {
    return { kind: "check_stale", lastCheckedAt: Number.isFinite(checked) ? new Date(checked).toISOString() : null };
  }
  if (control.healthReady) return { kind: "healthy" };
  const reasons = safeHealthReasons(control.healthReason);
  return { kind: "unhealthy", reasons: reasons.length ? reasons : ["unknown"] };
}

/** What to do about a recorded reason, when the reason says. */
export function healthReasonAdvice(reason: string): string | null {
  if (/api_key_expired/.test(reason)) return "The mail provider says its API key expired. Create a new key in the provider's dashboard and set SENDCOREX_API_KEY in Vercel (production), then redeploy.";
  if (/invalid_api_key|missing_auth_header|_401(_|$)/.test(reason)) return "The mail provider does not accept the API key. Check SENDCOREX_API_KEY in Vercel (production) against the provider's dashboard.";
  if (/_403(_|$)/.test(reason)) return "The mail provider accepts the key but refuses the request. Check the key's permissions and the account's standing in the provider's dashboard.";
  if (/_429(_|$)/.test(reason)) return "The mail provider is rate-limiting the health check. If this lasts, check the account's limits.";
  if (/_5\d\d(_|$)|telemetry_unavailable/.test(reason)) return "The mail provider did not answer. If this lasts, check the provider's status page.";
  if (/sender_domain/.test(reason)) return "The sending domain is not verified with the mail provider. Check its DNS records in the provider's dashboard.";
  if (/webhook/.test(reason)) return "The provider's delivery webhook is missing, incomplete or signed with a different secret. Check it in the provider's dashboard and Vercel.";
  return null;
}

export interface StallAlert { key: string; title: string; lines: string[]; url: string; urlLabel: string }

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "8 Dec 14:20 UTC": short enough for a phone, and not shaped like an account number. */
export function shortUtc(value: Date | string): string {
  const date = new Date(ms(value));
  if (!Number.isFinite(date.getTime())) return "unknown";
  const two = (n: number) => String(n).padStart(2, "0");
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${two(date.getUTCHours())}:${two(date.getUTCMinutes())} UTC`;
}

/** The alert for a campaign that has not been able to send for `sinceMs`, or null when nothing is wrong. */
export function buildOutreachAlert(stall: OutreachStall, sinceMs: number, origin: string): StallAlert | null {
  const hours = Math.max(1, Math.floor(sinceMs / HOUR));
  const lasting = hours >= 48 ? `${Math.floor(hours / 24)} days` : `${hours} hour${hours === 1 ? "" : "s"}`;
  const url = `${origin}/admin/outreach`;
  if (stall.kind === "unhealthy") {
    const advice = stall.reasons.map(healthReasonAdvice).find(value => value !== null);
    return {
      key: "outreach_unhealthy", title: "VakayGo: invitations to businesses are not sending", url, urlLabel: "Open campaign controls",
      lines: [
        `No claim invitation or traveler-inquiry notice has been able to go out for ${lasting}.`,
        `Recorded reason: ${stall.reasons.join(", ")}`,
        ...(advice ? [advice] : []),
        "Sending resumes on its own at the next ten-minute check once this is fixed.",
      ],
    };
  }
  if (stall.kind === "auto_paused") {
    return {
      key: "outreach_unhealthy", title: "VakayGo: the invitation campaign paused itself", url, urlLabel: "Open campaign controls",
      lines: [
        `The mail provider gave an answer the campaign could not confirm, so it stopped ${lasting} ago.`,
        "It stays paused until someone reviews the recorded attempt and enables it again.",
      ],
    };
  }
  if (stall.kind === "check_stale") {
    return {
      key: "outreach_unhealthy", title: "VakayGo: the invitation health check has stopped running", url, urlLabel: "Open campaign controls",
      lines: [
        stall.lastCheckedAt ? `Last result: ${shortUtc(stall.lastCheckedAt)}. It should run every ten minutes.` : "No result is recorded. It should run every ten minutes.",
        "Nothing is sent while the check is silent. Look at the enrich-listing-emails cron in Vercel.",
      ],
    };
  }
  return null;
}

export function buildOutreachRecoveredAlert(origin: string): StallAlert {
  return {
    key: "outreach_recovered", title: "VakayGo: invitations to businesses are sending again", url: `${origin}/admin/outreach`, urlLabel: "Open campaign controls",
    lines: ["The mail provider passed the health check. Nothing more to do."],
  };
}

// ─── Reviews waiting for an administrator ──────────────────────────

export type ReviewKind = "payout_profile" | "listing" | "claim" | "dispute" | "report" | "id_verification";

/**
 * Checks the database can make on a payout profile, worked out in SQL so the
 * names and account details themselves never leave it. `null` = does not
 * apply to this payout method.
 */
export interface PayoutProfileChecks {
  claimVerified: boolean;
  listingSetupValid: boolean;
  termsCurrent: boolean;
  taxDetailsConfirmed: boolean;
  taxCountryMatchesBusiness: boolean;
  bankCountryMatchesBusiness: boolean | null;
  accountHolderMatchesBusiness: boolean | null;
}

const CHECK_LABELS: Record<keyof PayoutProfileChecks, string> = {
  claimVerified: "business phone verified",
  listingSetupValid: "listing setup complete",
  termsCurrent: "current agreement accepted",
  taxDetailsConfirmed: "tax details confirmed",
  taxCountryMatchesBusiness: "tax country matches the business",
  bankCountryMatchesBusiness: "bank country matches the business",
  accountHolderMatchesBusiness: "account holder matches the business or its representative",
};

/** "6 of 6 checks pass", or the ones that do not. Never a recommendation. */
export function summarizePayoutChecks(checks: PayoutProfileChecks): string {
  const entries = (Object.keys(CHECK_LABELS) as (keyof PayoutProfileChecks)[])
    .map(key => ({ label: CHECK_LABELS[key], value: checks[key] }))
    .filter((entry): entry is { label: string; value: boolean } => entry.value !== null && entry.value !== undefined);
  const failing = entries.filter(entry => entry.value !== true);
  if (!failing.length) return `${entries.length} of ${entries.length} automatic checks pass`;
  return `check by hand: ${failing.map(entry => entry.label).join("; ")}`;
}

export interface ReviewItem {
  kind: ReviewKind;
  /** Business or listing name. Never a person's name, address, email or account detail. */
  title: string | null;
  place: string | null;
  detail: string | null;
  waitingSince: Date | string;
  checks: PayoutProfileChecks | null;
}

const KIND_LABEL: Record<ReviewKind, [string, string]> = {
  payout_profile: ["payout profile", "payout profiles"],
  listing: ["new listing", "new listings"],
  claim: ["listing claim", "listing claims"],
  dispute: ["booking dispute", "booking disputes"],
  report: ["report", "reports"],
  id_verification: ["identity check", "identity checks"],
};
const KIND_PAGE: Record<ReviewKind, string> = {
  payout_profile: "/admin/payout-profiles",
  listing: "/admin/listings?status=pending_review",
  claim: "/admin/claims",
  dispute: "/admin/disputes",
  report: "/admin/reports",
  id_verification: "/admin/verifications",
};
const KIND_ORDER: ReviewKind[] = ["dispute", "payout_profile", "claim", "listing", "id_verification", "report"];
/** Kinds listed by name; the rest are counted. A queue of 65 listings is one line. */
const NAMED_LIMIT = 6;

export function reviewsDue(items: ReviewItem[], now: Date): ReviewItem[] {
  return items.filter(item => {
    const waited = now.getTime() - ms(item.waitingSince);
    return Number.isFinite(waited) && waited >= REVIEW_WAIT_ALERT_MS;
  });
}

/** One message for everything that has waited more than a day, or null when nothing has. */
export function buildReviewQueueAlert(items: ReviewItem[], now: Date, origin: string): StallAlert | null {
  const due = reviewsDue(items, now);
  if (!due.length) return null;
  const lines: string[] = [];
  let firstPage: string | null = null;
  for (const kind of KIND_ORDER) {
    const group = due.filter(item => item.kind === kind).sort((a, b) => ms(a.waitingSince) - ms(b.waitingSince));
    if (!group.length) continue;
    firstPage ??= KIND_PAGE[kind];
    const oldest = waitedDays(group[0].waitingSince, now);
    lines.push(`${group.length} ${KIND_LABEL[kind][group.length === 1 ? 0 : 1]}, oldest ${oldest} day${oldest === 1 ? "" : "s"}: ${origin}${KIND_PAGE[kind]}`);
    if (kind === "payout_profile" || group.length <= NAMED_LIMIT) {
      const named = group.filter(entry => entry.title);
      for (const item of named.slice(0, NAMED_LIMIT)) {
        const days = waitedDays(item.waitingSince, now);
        const parts = [item.place, item.detail?.replaceAll("_", " "), `${days} day${days === 1 ? "" : "s"}`, item.checks ? summarizePayoutChecks(item.checks) : null].filter(Boolean);
        lines.push(`  • ${item.title} (${parts.join(" · ")})`);
      }
      if (named.length > NAMED_LIMIT) lines.push(`  • and ${named.length - NAMED_LIMIT} more`);
    }
  }
  const payouts = due.filter(item => item.kind === "payout_profile").length;
  if (payouts) lines.push("A business with a payout profile in review cannot take bookings until it is verified. Verifying sends no money: each settlement to the business is still sent and recorded by hand.");
  return {
    key: "review_queue",
    title: `VakayGo: ${due.length} item${due.length === 1 ? "" : "s"} waiting for your review`,
    lines,
    url: `${origin}${firstPage ?? "/admin"}`,
    urlLabel: "Open the review page",
  };
}

/** Sent once when a business submits or changes a payout profile. */
export function buildPayoutSubmittedAlert(input: { listingTitle: string; islandName: string; payoutMethod: string; payoutCurrency: string }, origin: string): Omit<StallAlert, "key"> {
  const method = { paypal: "PayPal", wise: "Wise", bank_wire: "bank wire" }[input.payoutMethod] ?? "manual payout";
  return {
    title: "VakayGo: a payout profile needs your review",
    lines: [
      `${input.listingTitle} (${input.islandName}) sent ${method} details in ${input.payoutCurrency}.`,
      "The business cannot take bookings until you verify or reject it.",
    ],
    url: `${origin}/admin/payout-profiles`,
    urlLabel: "Review payout profiles",
  };
}
