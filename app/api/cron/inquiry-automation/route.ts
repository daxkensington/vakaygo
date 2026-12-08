import { NextResponse } from "next/server";
import { logger } from "@/lib/logger";
import { deliverPendingBusinessAnswers } from "@/server/inquiry-answer";
import { runInquiryFollowups } from "@/server/inquiry-followup";
import { runInquirySmsQueue } from "@/server/inquiry-sms";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * GET — Cron (every 30 minutes): the parts of a traveler inquiry that cannot
 * happen in the request that created it.
 *
 *  1. Texts to businesses that were waiting for local daytime, the daily limit
 *     or Twilio (server/inquiry-sms.ts; kill switch `inquiry_sms_enabled`).
 *  2. Answers a business recorded whose email to the traveler failed.
 *  3. One follow-up to a traveler with no answer after 48 hours, with other
 *     listings to ask (server/inquiry-followup.ts; `inquiry_followup_enabled`).
 *
 *   ?dryRun=1  — count what is due; sends and changes nothing.
 *
 * Each part runs on its own: one failing does not stop the others, and the
 * response is 500 only so the failure shows on the cron dashboard.
 * Protected by CRON_SECRET.
 */
export async function GET(request: Request) {
  if (!process.env.CRON_SECRET || request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const dryRun = new URL(request.url).searchParams.get("dryRun") === "1";
  const failed: string[] = [];
  let migrationPending = false;
  const part = async <T>(name: string, run: () => Promise<T>): Promise<T | null> => {
    try { return await run(); }
    catch (error) {
      // A git deploy applies no migration. Until 0026 is applied there is nothing
      // to do, and the schema-drift cron is what reports the gap.
      if (isMissingSchema(error)) { migrationPending = true; return null; }
      failed.push(name); logger.error(`Inquiry automation: ${name} failed`, error); return null;
    }
  };
  const texts = await part("texts", () => runInquirySmsQueue({ dryRun }));
  const answers = await part("answers", () => deliverPendingBusinessAnswers({ dryRun }));
  const followups = await part("followups", () => runInquiryFollowups({ dryRun }));
  if (!dryRun && ((texts?.sent ?? 0) || (answers?.sent ?? 0) || (followups?.sent ?? 0))) {
    logger.info("Inquiry automation", { texts: texts?.sent ?? 0, answers: answers?.sent ?? 0, followups: followups?.sent ?? 0 });
  }
  if (migrationPending) logger.warn("Inquiry automation is waiting for migration 0026_inquiry_automation");
  return NextResponse.json(
    { ok: failed.length === 0, dryRun, migrationPending, texts, answers, followups, failed, timestamp: new Date().toISOString() },
    { status: failed.length ? 500 : 200 }
  );
}

/** Postgres undefined_column / undefined_table: the columns and table of migration 0026 are not there yet. */
function isMissingSchema(error: unknown): boolean {
  const failure = error as { code?: string; cause?: { code?: string } } | null;
  const code = failure?.code ?? failure?.cause?.code;
  return code === "42703" || code === "42P01";
}
