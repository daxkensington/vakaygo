import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { isDryRun } from "@/lib/dry-run";
import { logger } from "@/lib/logger";
import { OPS_ALERTS_FLAG, opsAlertsEnabled, runOpsStallAlerts } from "@/server/ops-stalls";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * GET — Cron (every 10 min): tell the person who runs the site what is stuck
 * waiting for them. Policy in lib/ops-stalls.ts, queries in
 * server/ops-stalls.ts, delivery in server/ops-alert.ts.
 *
 *  - The claim-invitation campaign has not been able to send for an hour.
 *  - A payout profile, new listing, claim, dispute, report or identity check
 *    has waited more than a day for review.
 *
 * Each alert repeats once a day while its cause remains. Reads only: nothing
 * is approved, enabled or changed here.
 *
 *   ?dryRun=1  — report what would be sent; sends and writes nothing.
 *
 * Kill switch: feature flag `ops_alerts_enabled` set to off (/admin/feature-flags).
 * The watch is on when the flag does not exist. Protected by CRON_SECRET.
 */
function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  const header = request.headers.get("authorization");
  if (!secret || !header) return false;
  const actual = Buffer.from(header);
  const expected = Buffer.from(`Bearer ${secret}`);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export async function GET(request: Request) {
  if (!authorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const dryRun = isDryRun(request);
  try {
    if (!await opsAlertsEnabled()) {
      return NextResponse.json({ ok: true, enabled: false, reason: `${OPS_ALERTS_FLAG} is off`, dryRun });
    }
    const result = await runOpsStallAlerts({ dryRun });
    return NextResponse.json({ ok: result.errors.length === 0, enabled: true, ...result, timestamp: new Date().toISOString() }, { status: result.errors.length ? 500 : 200 });
  } catch (error) {
    logger.error("Stall alerts cron error", error);
    return NextResponse.json({ error: "Failed to check for stalls" }, { status: 500 });
  }
}
