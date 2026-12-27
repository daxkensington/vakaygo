import { NextResponse } from "next/server";
import { isDryRun } from "@/lib/dry-run";
import { logger } from "@/lib/logger";
import { nudgesEnabled, runOnboardingNudges, NUDGE_FEATURE_FLAG } from "@/server/onboarding-nudges";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * GET — Cron (every 4 h): remind claimed businesses of their next onboarding
 * step, activated businesses of a missing or expired price confirmation,
 * and the team of reviews it owes. Policy in lib/onboarding-nudges.ts,
 * delivery in server/onboarding-nudges.ts.
 *
 *   ?dryRun=1  — compute who would be emailed right now; writes and sends nothing.
 *     &at=2026-12-29T14:15:00Z  — … at that moment instead
 *     &setupPage=1              — … preview the setup-page email within the usual cap
 *     &setupPage=1&recontact=1  — … also preview the one-time exception for capped owners
 *
 * Kill switch: feature flag `operator_onboarding_nudges_enabled` (/admin/feature-flags).
 * Protected by CRON_SECRET.
 */
export async function GET(request: Request) {
  if (!process.env.CRON_SECRET || request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const params = new URL(request.url).searchParams;
  const dryRun = isDryRun(request);
  const at = dryRun && params.get("at") ? new Date(params.get("at")!) : undefined;
  if (at && Number.isNaN(at.getTime())) return NextResponse.json({ error: "at is not a time" }, { status: 400 });
  try {
    if (!await nudgesEnabled()) {
      return NextResponse.json({ ok: true, enabled: false, reason: `${NUDGE_FEATURE_FLAG} is off`, dryRun });
    }
    const result = await runOnboardingNudges({
      dryRun, now: at,
      setupPageMail: params.get("setupPage") === "1",
      previewRecontact: params.get("recontact") === "1",
    });
    return NextResponse.json({ ok: true, enabled: true, ...result, timestamp: new Date().toISOString() });
  } catch (error) {
    logger.error("Onboarding nudges cron error", error);
    return NextResponse.json({ error: "Failed to process onboarding nudges" }, { status: 500 });
  }
}
