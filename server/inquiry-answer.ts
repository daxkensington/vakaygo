import { createHash, createHmac } from "node:crypto";
import { neon } from "@neondatabase/serverless";
import { SESSION_SECRET } from "@/lib/env";
import { logger } from "@/lib/logger";
import { DEMO_OPERATOR_ID } from "@/lib/booking-validation";
import { ANSWER_TOKEN_PATTERN, inquiryAnswerUrl, type BusinessAnswer } from "@/lib/inquiry-answer";
import {
  ALTERNATIVES_SQL, ANSWER_CONTEXT_SQL, CLAIM_ANSWER_DELIVERY_SQL, ISSUE_ANSWER_LINK_SQL,
  PENDING_ANSWER_DELIVERIES_SQL, RECORD_ANSWER_SQL, RELEASE_ANSWER_DELIVERY_SQL,
} from "@/lib/inquiry-automation-sql";

/**
 * Answer links for traveler inquiries, and what happens when a business uses one.
 *
 * The token is an HMAC of the inquiry id under the server secret, so the same
 * link can be rebuilt for every message about an inquiry (text, WhatsApp, email)
 * without storing it. The database holds only its SHA-256, which is what the
 * page looks the inquiry up by; clearing that hash revokes the link.
 *
 * All of this needs migration 0026. Until it is applied every function here
 * fails closed: no link is issued and the page reports the link as inactive.
 */

type Query = (text: string, params: unknown[]) => Promise<unknown>;
const defaultQuery: Query = (text, params) => neon(process.env.DATABASE_URL!).query(text, params);
const rowsOf = (result: unknown): Record<string, unknown>[] => {
  const rows = Array.isArray(result) ? result : (result as { rows?: unknown[] } | null)?.rows;
  return Array.isArray(rows) ? rows as Record<string, unknown>[] : [];
};
const brief = (error: unknown) => ({ error: error instanceof Error ? error.message.slice(0, 120) : "unknown" });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function inquiryAnswerToken(inquiryId: string): string {
  if (!UUID.test(inquiryId)) throw new Error("Invalid inquiry id");
  return createHmac("sha256", SESSION_SECRET()).update(`vakaygo-inquiry-answer-v1:${inquiryId.toLowerCase()}`).digest("base64url").slice(0, 16);
}

export function answerTokenHash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * The answer link for an inquiry, recording its hash the first time. Returns
 * null instead of throwing: a message without the link is still a valid message.
 */
export async function issueInquiryAnswerUrl(inquiryId: string, query: Query = defaultQuery): Promise<string | null> {
  try {
    const token = inquiryAnswerToken(inquiryId);
    const rows = rowsOf(await query(ISSUE_ANSWER_LINK_SQL, [inquiryId, answerTokenHash(token)]));
    return rows.length === 1 && rows[0]?.id ? inquiryAnswerUrl(token) : null;
  } catch (error) {
    try { logger.warn("Inquiry answer link unavailable", brief(error)); } catch { /* logging never decides the outcome */ }
    return null;
  }
}

export type AnswerContext = {
  state: "open" | "answered" | "expired";
  inquiryId: string; listingId: string; listingTitle: string; islandSlug: string;
  startDate: string | null; endDate: string | null; partySize: number | null;
  answer: BusinessAnswer | null;
};

/** Null for a token that is malformed or matches nothing. Nothing about the traveler is read. */
export async function loadAnswerContext(token: string, query: Query = defaultQuery): Promise<AnswerContext | null> {
  if (typeof token !== "string" || !ANSWER_TOKEN_PATTERN.test(token)) return null;
  const [row] = rowsOf(await query(ANSWER_CONTEXT_SQL, [answerTokenHash(token)]));
  if (!row || typeof row.id !== "string") return null;
  const answered = row.answer === "available" || row.answer === "unavailable";
  return {
    state: answered ? "answered" : row.answerable === true ? "open" : "expired",
    inquiryId: row.id,
    listingId: String(row.listingId || ""),
    listingTitle: String(row.title || ""),
    islandSlug: String(row.islandSlug || ""),
    startDate: typeof row.startDate === "string" ? row.startDate : null,
    endDate: typeof row.endDate === "string" ? row.endDate : null,
    partySize: typeof row.partySize === "number" ? row.partySize : null,
    answer: answered ? { answer: row.answer as BusinessAnswer["answer"], details: String(row.details || ""), contact: String(row.contact || "") } : null,
  };
}

/**
 * Records the first answer for an inquiry. One statement, so two submissions
 * (a double tap, a shared link) cannot both win; the loser is shown the answer
 * that was recorded. The inquiry is closed: the traveler has an answer and the
 * team has nothing left to do.
 */
export async function recordBusinessAnswer(token: string, answer: BusinessAnswer, query: Query = defaultQuery): Promise<{ recorded: boolean; inquiryId: string | null }> {
  if (typeof token !== "string" || !ANSWER_TOKEN_PATTERN.test(token)) return { recorded: false, inquiryId: null };
  const rows = rowsOf(await query(RECORD_ANSWER_SQL, [answerTokenHash(token), answer.answer, answer.details, answer.contact]));
  const id = rows[0]?.id;
  return typeof id === "string" ? { recorded: true, inquiryId: id } : { recorded: false, inquiryId: null };
}

export type InquiryAlternative = { title: string; url: string; rating: number | null; reviews: number };

/** Up to three other listings of the same type at the same destination: claimed businesses first, then best rated. */
export async function inquiryAlternatives(input: { islandId: number; islandSlug: string; type: string; listingId: string }, query: Query = defaultQuery): Promise<InquiryAlternative[]> {
  if (!/^[a-z0-9-]{1,200}$/.test(input.islandSlug) || !Number.isInteger(input.islandId) || !UUID.test(input.listingId)) return [];
  const rows = rowsOf(await query(ALTERNATIVES_SQL, [input.islandId, input.type, input.listingId, DEMO_OPERATOR_ID]));
  return rows
    .filter(row => typeof row.title === "string" && typeof row.slug === "string" && /^[a-z0-9-]{1,300}$/.test(row.slug))
    .slice(0, 3)
    .map(row => ({
      title: String(row.title).replace(/[\r\n]+/g, " ").trim().slice(0, 160),
      url: `https://vakaygo.com/${input.islandSlug}/${row.slug}`,
      rating: Number(row.rating) > 0 ? Number(row.rating) : null,
      reviews: Number(row.reviews) > 0 ? Number(row.reviews) : 0,
    }));
}

/** Alternatives are a courtesy: a failed lookup must never hold an email back. */
export async function inquiryAlternativesOrNone(input: Parameters<typeof inquiryAlternatives>[0], query: Query = defaultQuery): Promise<InquiryAlternative[]> {
  try { return await inquiryAlternatives(input, query); }
  catch (error) { logger.warn("Inquiry alternatives unavailable", brief(error)); return []; }
}

/** The public listing page, or the home page when a slug is not what a slug looks like. */
export function publicListingUrl(islandSlug: string, slug: string): string {
  return /^[a-z0-9-]{1,200}$/.test(islandSlug) && /^[a-z0-9-]{1,300}$/.test(slug) ? `https://vakaygo.com/${islandSlug}/${slug}` : "https://vakaygo.com";
}

export function inquiryDatesText(startDate: unknown, endDate: unknown): string {
  const start = typeof startDate === "string" && startDate ? startDate : null;
  const end = typeof endDate === "string" && endDate ? endDate : null;
  return start ? (end && end !== start ? `${start} to ${end}` : start) : "Flexible / not specified";
}

/**
 * Emails a recorded answer to the traveler, exactly once. The claim is taken
 * first and released if the send fails, so the cron can try again; the team
 * copy is sent only after the traveler's, and its failure changes nothing.
 */
export async function deliverBusinessAnswer(inquiryId: string, query: Query = defaultQuery): Promise<"sent" | "already" | "failed"> {
  const [row] = rowsOf(await query(CLAIM_ANSWER_DELIVERY_SQL, [inquiryId]));
  if (!row) return "already";
  const islandSlug = String(row.islandSlug || "");
  const available = row.answer === "available";
  const message = {
    listingTitle: String(row.title || ""), listingUrl: publicListingUrl(islandSlug, String(row.slug || "")), islandName: String(row.islandName || ""),
    whenText: inquiryDatesText(row.startDate, row.endDate), partySize: Number(row.partySize) || 1, available,
    details: String(row.details || ""), contact: String(row.contact || ""),
  };
  let mail: typeof import("@/server/email-requests");
  try {
    mail = await import("@/server/email-requests");
    const alternatives = available ? [] : await inquiryAlternativesOrNone(
      { islandId: Number(row.islandId), islandSlug, type: String(row.type || ""), listingId: String(row.listingId || "") }, query);
    await mail.sendInquiryAnswerToTraveler({ to: String(row.travelerEmail || ""), ...message, alternatives });
  } catch (error) {
    await query(RELEASE_ANSWER_DELIVERY_SQL, [inquiryId]).catch(() => {});
    logger.error("Inquiry answer email failed", error);
    return "failed";
  }
  try { await mail.sendInquiryAnswerToTeam({ inquiryId, travelerEmail: String(row.travelerEmail || ""), ...message }); }
  catch (error) { logger.error("Inquiry answer team notice failed", error); }
  // The owner's phone: a business that answers is the one to follow up with for a claim.
  // Business name and outcome only; nothing about the traveler.
  try {
    const { sendOpsAlert } = await import("@/server/ops-alert");
    await sendOpsAlert({
      key: `inquiry_answer:${inquiryId}`, dedupeHours: 720,
      title: `VakayGo: ${message.listingTitle.slice(0, 80)} answered a traveler`,
      lines: [
        available ? "They can take the traveler." : "They are not available. The traveler was sent other options.",
        `${message.islandName} · party of ${message.partySize}`,
        "The traveler has been emailed the answer. Nothing is needed from you.",
      ],
      url: message.listingUrl, urlLabel: "Open the listing",
    });
  } catch { /* an alert never changes the outcome */ }
  return "sent";
}

/** Cron: answers recorded in the last week whose email to the traveler did not go out. */
export async function deliverPendingBusinessAnswers(options: { dryRun?: boolean; query?: Query } = {}): Promise<{ due: number; sent: number; failed: number }> {
  const query = options.query ?? defaultQuery;
  const rows = rowsOf(await query(PENDING_ANSWER_DELIVERIES_SQL, []));
  const result = { due: rows.length, sent: 0, failed: 0 };
  if (options.dryRun) return result;
  for (const row of rows) {
    const outcome = await deliverBusinessAnswer(String(row.id), query).catch(() => "failed" as const);
    if (outcome === "sent") result.sent++;
    else if (outcome === "failed") result.failed++;
  }
  return result;
}
