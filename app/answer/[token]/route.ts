import { NextRequest, NextResponse } from "next/server";
import { logger } from "@/lib/logger";
import { getClientIp, rateLimit, type RateLimitResult } from "@/lib/rate-limit";
import { sharedRateLimit } from "@/server/shared-rate-limit";
import { invitationLanguage } from "@/lib/outreach-invitation-copy";
import {
  ANSWER_TOKEN_PATTERN, parseBusinessAnswer, renderAnswerExpired, renderAnswerForm, renderAnswerRecorded, renderAnswerUnavailable,
} from "@/lib/inquiry-answer";
import { deliverBusinessAnswer, loadAnswerContext, recordBusinessAnswer, type AnswerContext } from "@/server/inquiry-answer";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * The private page where an unclaimed business answers a traveler inquiry
 * (lib/inquiry-answer.ts). The link is the only credential: it reaches the
 * business by text, WhatsApp or email and shows nothing about the traveler.
 *
 * GET only shows the form. Mail scanners and link previews open every link in a
 * message, so nothing is ever recorded on GET; the answer is recorded on POST,
 * once, and later visits show what was recorded.
 *
 * This route is outside /api, so it applies the shared rate limit itself.
 */

const HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
};
const html = (body: string, status = 200, extra: Record<string, string> = {}) => new NextResponse(body, { status, headers: { ...HEADERS, ...extra } });

const MAX_FORM_BYTES = 8192;

async function limited(request: NextRequest, kind: "read" | "write"): Promise<NextResponse | null> {
  const ip = getClientIp(request.headers);
  let result: RateLimitResult;
  try { result = await sharedRateLimit(ip, kind); }
  catch (error) {
    logger.error("Shared rate limiter unavailable", error);
    // Reading the page may fall back to this instance's own bucket; recording an answer may not.
    if (kind === "write") return html(renderAnswerUnavailable(), 503, { "Retry-After": "30" });
    result = rateLimit(ip, kind);
  }
  return result.allowed ? null : html(renderAnswerUnavailable(), 429, { "Retry-After": String(result.retryAfter) });
}

async function context(token: string): Promise<AnswerContext | null | "unavailable"> {
  if (!ANSWER_TOKEN_PATTERN.test(token)) return null;
  try { return await loadAnswerContext(token); }
  catch (error) { logger.error("Inquiry answer page unavailable", error); return "unavailable"; }
}

const pageInquiry = (found: AnswerContext) => ({
  listingId: found.listingId, listingTitle: found.listingTitle, islandSlug: found.islandSlug,
  startDate: found.startDate, endDate: found.endDate, partySize: found.partySize,
});

function settled(found: AnswerContext | null | "unavailable"): NextResponse | null {
  if (found === "unavailable") return html(renderAnswerUnavailable(), 503, { "Retry-After": "30" });
  // Unknown and expired links get the same page, so a link cannot be probed.
  if (!found) return html(renderAnswerExpired(), 404);
  if (found.state === "expired") return html(renderAnswerExpired(invitationLanguage(found.islandSlug)), 410);
  if (found.state === "answered" && found.answer) return html(renderAnswerRecorded({ inquiry: pageInquiry(found), answer: found.answer, deliveryPending: true }));
  return null;
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const refused = await limited(request, "read");
  if (refused) return refused;
  const { token } = await params;
  const found = await context(token);
  const done = settled(found);
  if (done) return done;
  return html(renderAnswerForm({ token, inquiry: pageInquiry(found as AnswerContext) }));
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const refused = await limited(request, "write");
  if (refused) return refused;
  const { token } = await params;
  const found = await context(token);
  const done = settled(found);
  if (done) return done;
  const open = found as AnswerContext;

  const type = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  const length = Number(request.headers.get("content-length") || 0);
  if (type !== "application/x-www-form-urlencoded" || length > MAX_FORM_BYTES) return html(renderAnswerForm({ token, inquiry: pageInquiry(open), error: "answer" }), 400);
  let form: Record<string, unknown>;
  try {
    const raw = await request.text();
    if (raw.length > MAX_FORM_BYTES) return html(renderAnswerForm({ token, inquiry: pageInquiry(open), error: "details" }), 400);
    form = Object.fromEntries(new URLSearchParams(raw));
  } catch { return html(renderAnswerForm({ token, inquiry: pageInquiry(open), error: "answer" }), 400); }

  const parsed = parseBusinessAnswer(form);
  if (!parsed.ok) {
    // A filled honeypot gets the form back and nothing is recorded.
    if (parsed.error === "spam") return html(renderAnswerForm({ token, inquiry: pageInquiry(open) }));
    const entered = {
      answer: typeof form.answer === "string" ? form.answer : "",
      details: typeof form.details === "string" ? form.details.slice(0, 600) : "",
      contact: typeof form.contact === "string" ? form.contact.slice(0, 120) : "",
    };
    return html(renderAnswerForm({ token, inquiry: pageInquiry(open), error: parsed.error, entered }), 400);
  }

  let recorded: { recorded: boolean; inquiryId: string | null };
  try { recorded = await recordBusinessAnswer(token, parsed.value); }
  catch (error) {
    logger.error("Inquiry answer could not be recorded", error);
    return html(renderAnswerUnavailable(), 503, { "Retry-After": "30" });
  }
  if (!recorded.recorded || !recorded.inquiryId) {
    // Someone answered a moment ago, or the request closed: show what is on record.
    return settled(await context(token)) ?? html(renderAnswerExpired(invitationLanguage(open.islandSlug)), 410);
  }
  let deliveryPending = true;
  try { deliveryPending = await deliverBusinessAnswer(recorded.inquiryId) !== "sent"; }
  catch (error) { logger.error("Inquiry answer delivery failed", error); }
  return html(renderAnswerRecorded({ inquiry: pageInquiry(open), answer: parsed.value, deliveryPending }));
}
