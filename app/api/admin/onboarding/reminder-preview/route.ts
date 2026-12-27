import { requireAdmin } from "@/server/admin-auth";
import { nudgesEnabled, runOnboardingNudges, type NudgeRunResult } from "@/server/onboarding-nudges";
import { logger } from "@/lib/logger";

const headers = { "Cache-Control": "private, no-store" };

const stages = {
  business_details: "Business details",
  agreement_update: "Updated terms",
  listing_setup: "Listing setup",
  payout_setup: "Payout setup",
  payout_rejected: "Payout corrections",
  activate: "Open bookings",
  price_confirmation: "Price confirmation",
} satisfies Record<NudgeRunResult["wouldSend"][number]["stage"], string>;
const reasons = {
  not_actionable: "No owner action due",
  opted_out: "Opted out",
  no_email: "Email missing",
  email_unverified: "Email unverified",
  max_reached: "Reminder limit reached",
  recently_nudged: "Recent listing reminder",
  operator_recently_nudged: "Owner contacted recently or already counted in this run",
  too_soon: "Waiting period",
  claimed_elsewhere: "Already handled",
} satisfies Record<keyof NudgeRunResult["skipped"], string>;

// Project only fixed labels and counts. The underlying dry run includes recipient and listing data.
function counts(result: NudgeRunResult) {
  const byStage = Object.entries(stages).map(([key, label]) => ({
    label,
    eligible: result.wouldSend.filter(row => row.stage === key).length,
    held: result.outsideHours.filter(row => row.stage === key).length,
  })).filter(row => row.eligible || row.held);
  const skipped = Object.entries(reasons).map(([key, label]) => ({
    label, count: result.skipped[key as keyof typeof reasons] ?? 0,
  })).filter(row => Number.isSafeInteger(row.count) && row.count > 0);
  return { eligible: result.wouldSend.length, held: result.outsideHours.length, byStage, skipped };
}

export type ReminderPreviewResult = { at: string; enabled: false }
  | ({ at: string; enabled: true } & ReturnType<typeof counts>);

export async function GET(request: Request) {
  try {
    const auth = await requireAdmin();
    if (!auth.ok) {
      auth.error.headers.set("Cache-Control", headers["Cache-Control"]);
      return auth.error;
    }

    // Only one upcoming run of the 15 */4 UTC schedule. Never forward request options.
    const params = new URL(request.url).searchParams;
    const at = params.get("at") ?? "";
    const selected = new Date(at);
    const delay = selected.getTime() - Date.now();
    if (params.size !== 1 || !Number.isFinite(delay) || delay <= 0 || delay > 48 * 60 * 60 * 1000 ||
        selected.toISOString() !== at || selected.getUTCHours() % 4 !== 0 || selected.getUTCMinutes() !== 15 ||
        selected.getUTCSeconds() !== 0 || selected.getUTCMilliseconds() !== 0) {
      return Response.json({ error: "Choose an upcoming scheduled run." }, { status: 400, headers });
    }
    if (!await nudgesEnabled()) return Response.json({ at, enabled: false }, { headers });
    const result = await runOnboardingNudges({ dryRun: true, now: selected });
    return Response.json({ at, enabled: true, ...counts(result) }, { headers });
  } catch {
    logger.error("Unable to preview onboarding reminders");
    return Response.json({ error: "Preview unavailable." }, { status: 503, headers });
  }
}
