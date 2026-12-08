import { neon } from "@neondatabase/serverless";
import { logger } from "@/lib/logger";
import { FLAG_SQL, FOLLOWUP_CLAIM_SQL, FOLLOWUP_DUE_SQL, FOLLOWUP_RELEASE_SQL } from "@/lib/inquiry-automation-sql";
import { inquiryAlternativesOrNone, inquiryDatesText, publicListingUrl } from "@/server/inquiry-answer";

/**
 * One follow-up to a traveler whose inquiry has had no answer from the
 * business: "we have not heard back yet", with up to three other listings of
 * the same type at the same destination. Sent once per inquiry, ever.
 *
 * Due after 48 hours, or after 12 hours when the requested date is within two
 * days: a reminder that arrives on the day of travel is no use to anyone
 * (FOLLOWUP_DUE_SQL in lib/inquiry-automation-sql.ts).
 */

/** Kill switch at /admin/feature-flags (seeded by migration 0026). */
export const INQUIRY_FOLLOWUP_FLAG = "inquiry_followup_enabled";
export const INQUIRY_FOLLOWUP_BATCH = 25;

type Query = (text: string, params: unknown[]) => Promise<unknown>;
const defaultQuery: Query = (text, params) => neon(process.env.DATABASE_URL!).query(text, params);
const rowsOf = (result: unknown): Record<string, unknown>[] => {
  const rows = Array.isArray(result) ? result : (result as { rows?: unknown[] } | null)?.rows;
  return Array.isArray(rows) ? rows as Record<string, unknown>[] : [];
};

export type FollowupResult = { enabled: boolean; dryRun: boolean; due: number; sent: number; failed: number };

export async function runInquiryFollowups(options: { dryRun?: boolean; query?: Query } = {}): Promise<FollowupResult> {
  const query = options.query ?? defaultQuery;
  const dryRun = options.dryRun === true;
  const [flag] = rowsOf(await query(FLAG_SQL, [INQUIRY_FOLLOWUP_FLAG]));
  const result: FollowupResult = { enabled: flag?.enabled === true, dryRun, due: 0, sent: 0, failed: 0 };
  const due = rowsOf(await query(FOLLOWUP_DUE_SQL, [INQUIRY_FOLLOWUP_BATCH]));
  result.due = due.length;
  if (dryRun || !result.enabled || !due.length) return result;

  const { sendInquiryNoAnswerYet } = await import("@/server/email-requests");
  for (const item of due) {
    const inquiryId = String(item.id);
    let claimed = false;
    try {
      const [row] = rowsOf(await query(FOLLOWUP_CLAIM_SQL, [inquiryId]));
      // Answered, closed or already followed up since the list was read.
      if (!row) continue;
      claimed = true;
      const islandSlug = String(row.islandSlug || "");
      const alternatives = await inquiryAlternativesOrNone(
        { islandId: Number(row.islandId), islandSlug, type: String(row.type || ""), listingId: String(row.listingId || "") }, query);
      await sendInquiryNoAnswerYet({
        to: String(row.travelerEmail || ""), listingTitle: String(row.title || ""),
        listingUrl: publicListingUrl(islandSlug, String(row.slug || "")), islandName: String(row.islandName || ""),
        whenText: inquiryDatesText(row.startDate, row.endDate), partySize: Number(row.partySize) || 1, alternatives,
        // Only say the request was passed on when a notice really went out.
        businessNotified: row.businessNotified === true,
      });
      result.sent++;
    } catch (error) {
      result.failed++;
      // Release the claim so the next run tries again; never when nothing was claimed.
      if (claimed) await query(FOLLOWUP_RELEASE_SQL, [inquiryId]).catch(() => {});
      logger.error("Inquiry follow-up failed", error);
    }
  }
  return result;
}
