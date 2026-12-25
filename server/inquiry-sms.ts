import twilio from "twilio";
import { neon } from "@neondatabase/serverless";
import { logger } from "@/lib/logger";
import { internationalPhoneDigits } from "@/lib/inquiry-relay";
import { INQUIRY_SMS_BATCH, INQUIRY_SMS_FLAG, buildInquirySms, checkInquirySmsWindow, inquirySmsCountry } from "@/lib/inquiry-sms";
import {
  FLAG_SQL, NOTICE_EMAILED_SQL, SMS_CLAIM_SQL, SMS_COUNT_STALE_CLAIMS_SQL, SMS_EXPIRE_QUEUED_SQL, SMS_FINISH_SQL, SMS_LOAD_SQL,
  SMS_MARK_STALE_UNCERTAIN_SQL, SMS_PHONE_SUPPRESSED_SQL,
  SMS_QUEUED_SQL, SMS_QUEUE_SQL, SMS_RELEASE_PHONE_SQL, SMS_REQUEUE_SQL, SMS_RESERVE_PHONE_SQL, SMS_RETRY_BLOCKED_SQL, SMS_SENT_PHONE_SQL, SMS_SUPPRESS_PHONE_SQL,
} from "@/lib/inquiry-automation-sql";
import { issueInquiryAnswerUrl } from "@/server/inquiry-answer";
import { consumeUsageBudget } from "@/server/usage-budget";

/**
 * The automatic text to an unclaimed business about a traveler inquiry.
 *
 * `listing_inquiries.business_notice_status` is the whole state machine:
 *
 *   NULL        never considered (older inquiries, or the kill switch was off)
 *   queued      wants a text; waiting for local daytime, the daily limit or Twilio
 *   sending     claimed by one worker; the cron records an uncertain outcome after 45 minutes
 *   sent        a notice went out (`business_notice_channel` says sms or email)
 *   skipped:*   a gate refused it for good (reason after the colon)
 *   failed:*    Twilio refused it, or the outcome is unknown; not retried
 *
 * Two outcomes go back to `queued` once a day while the inquiry is open, because
 * nothing was sent and the cause can be fixed: `failed:twilio_21408` (country
 * switched off at Twilio) and `skipped:phone_not_international`.
 *
 * Only `queued` rows are ever picked up, so nothing here can text a business
 * about an inquiry that predates the feature, and nothing is sent twice.
 * Needs migration 0026; before it is applied every statement fails and the
 * callers log and move on.
 */

type Query = (text: string, params: unknown[]) => Promise<unknown>;
export type InquirySmsDeps = {
  query?: Query;
  now?: Date;
  /** Sends one text. Throws an error carrying Twilio's numeric `code` when Twilio refuses it. */
  send?: (to: string, body: string) => Promise<void>;
  /** Whether Twilio credentials and a sender number are present. */
  configured?: () => boolean;
  budget?: () => Promise<{ allowed: boolean }>;
};

const defaultQuery: Query = (text, params) => neon(process.env.DATABASE_URL!).query(text, params);
const rowsOf = (result: unknown): Record<string, unknown>[] => {
  const rows = Array.isArray(result) ? result : (result as { rows?: unknown[] } | null)?.rows;
  return Array.isArray(rows) ? rows as Record<string, unknown>[] : [];
};

function twilioConfigured(): boolean {
  return !!(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_PHONE_NUMBER);
}

async function twilioSend(to: string, body: string): Promise<void> {
  const { TWILIO_ACCOUNT_SID: sid, TWILIO_AUTH_TOKEN: auth, TWILIO_PHONE_NUMBER: from } = process.env;
  await twilio(sid, auth, { timeout: 10_000, autoRetry: false }).messages.create({ body, from, to });
}

/** The recipient replied STOP to this sender (21610), or the number can never take a text (21211 invalid, 21614 not a mobile). */
const SUPPRESSING_TWILIO_CODES = new Set([21610, 21211, 21614]);

export type InquirySmsGateInput = {
  open: boolean; answered: boolean; listingStatus: string; islandActive: boolean; claimVerified: boolean | null;
  doNotContact: boolean; emailedSince: boolean; phone: string | null; islandSlug: string;
};

export type InquirySmsGate =
  | { action: "send"; digits: string; country: string }
  | { action: "wait"; reason: "outside_local_hours" }
  | { action: "email"; reason: "email_sent" }
  | { action: "skip"; reason: "inquiry_closed" | "listing_inactive" | "listing_claimed" | "business_opted_out" | "phone_not_international" | "destination_not_allowed" };

/**
 * Every gate that needs no side effect, in order. Anything not positively
 * allowed is refused: an unknown claim state counts as claimed, an ambiguous
 * number is not dialled, and a number outside the listed ranges is not texted.
 */
export function inquirySmsGate(input: InquirySmsGateInput, now = new Date()): InquirySmsGate {
  if (!input.open || input.answered) return { action: "skip", reason: "inquiry_closed" };
  if (input.listingStatus !== "active" || input.islandActive !== true) return { action: "skip", reason: "listing_inactive" };
  if (input.claimVerified !== false) return { action: "skip", reason: "listing_claimed" };
  if (input.doNotContact) return { action: "skip", reason: "business_opted_out" };
  if (input.emailedSince) return { action: "email", reason: "email_sent" };
  const digits = internationalPhoneDigits(input.phone, input.islandSlug);
  if (!digits) return { action: "skip", reason: "phone_not_international" };
  const country = inquirySmsCountry(digits);
  if (!country) return { action: "skip", reason: "destination_not_allowed" };
  if (!checkInquirySmsWindow(input.islandSlug, now).allowed) return { action: "wait", reason: "outside_local_hours" };
  return { action: "send", digits, country };
}

export type InquirySmsOutcome = { status: string; reason?: string };

/** One phone alert a day per Twilio code and country. Never throws. */
async function alertTextRefused(country: string, code: number): Promise<void> {
  try {
    const { sendOpsAlert } = await import("@/server/ops-alert");
    await sendOpsAlert({
      key: `inquiry_sms_refused:${code}:${country}`.toLowerCase(), dedupeHours: code === 21408 ? 72 : 24,
      title: "VakayGo: Twilio refused a text to a business",
      lines: [
        `Country ${country}, Twilio code ${code}.`,
        code === 21408
          ? "This country is switched off in Twilio's SMS geo permissions. Turn it on in the Twilio console (Messaging, Settings, Geo permissions)."
          : code === 21211 || code === 21614 ? "The listed number cannot receive texts. Nothing to do."
          : "Look the code up in Twilio's error list.",
        "The inquiry still reached the team inbox with its WhatsApp button.",
        code === 21408 ? "The text is tried again once a day while the inquiry is open." : "This text is not retried.",
      ],
    });
  } catch { /* an alert never changes the outcome */ }
}

async function finish(query: Query, inquiryId: string, from: "queued" | "sending", status: string, channel: "sms" | "email" | null = null) {
  await query(SMS_FINISH_SQL, [inquiryId, status.slice(0, 48), channel, from]);
}

/** Works one queued inquiry through every gate and, if all pass, sends its one text. */
export async function processInquirySms(inquiryId: string, deps: InquirySmsDeps = {}): Promise<InquirySmsOutcome> {
  const query = deps.query ?? defaultQuery;
  const now = deps.now ?? new Date();
  const [row] = rowsOf(await query(SMS_LOAD_SQL, [inquiryId]));
  if (!row) return { status: "missing" };
  if (row.noticeStatus !== "queued") return { status: typeof row.noticeStatus === "string" ? row.noticeStatus : "not_queued" };

  const islandSlug = String(row.islandSlug || "");
  const gate = inquirySmsGate({
    open: row.open === true, answered: row.answered === true, listingStatus: String(row.listingStatus || ""),
    islandActive: row.islandActive === true, claimVerified: typeof row.claimVerified === "boolean" ? row.claimVerified : null,
    doNotContact: row.doNotContact === true, emailedSince: row.emailedSince === true,
    phone: typeof row.phone === "string" ? row.phone : null, islandSlug,
  }, now);
  if (gate.action === "skip") { await finish(query, inquiryId, "queued", `skipped:${gate.reason}`); return { status: "skipped", reason: gate.reason }; }
  if (gate.action === "email") { await finish(query, inquiryId, "queued", "sent", "email"); return { status: "sent", reason: gate.reason }; }
  if (gate.action === "wait") return { status: "queued", reason: gate.reason };

  if (!(deps.configured ?? twilioConfigured)()) return { status: "queued", reason: "sms_not_configured" };
  const answerUrl = await issueInquiryAnswerUrl(inquiryId, query);
  if (!answerUrl) return { status: "queued", reason: "answer_link_unavailable" };
  const body = buildInquirySms({
    islandSlug, listingTitle: String(row.title || ""), startDate: typeof row.startDate === "string" ? row.startDate : null,
    endDate: typeof row.endDate === "string" ? row.endDate : null, partySize: typeof row.partySize === "number" ? row.partySize : null,
    answerUrl, now,
  });
  if (!body) { await finish(query, inquiryId, "queued", "skipped:message_too_long"); return { status: "skipped", reason: "message_too_long" }; }

  // One worker per inquiry from here on.
  const claimed = rowsOf(await query(SMS_CLAIM_SQL, [inquiryId]));
  if (!claimed.length) return { status: "not_queued" };

  // One text per number per 30 days, and never to a suppressed number. A
  // reservation whose outcome is unknown counts as a text for the same 30 days.
  const reserved = rowsOf(await query(SMS_RESERVE_PHONE_SQL, [gate.digits, inquiryId]));
  if (!reserved.length) {
    const [existing] = rowsOf(await query(SMS_PHONE_SUPPRESSED_SQL, [gate.digits]));
    const reason = existing?.suppressed === true ? "phone_suppressed" : "phone_recently_texted";
    await finish(query, inquiryId, "sending", `skipped:${reason}`);
    return { status: "skipped", reason };
  }
  const release = () => query(SMS_RELEASE_PHONE_SQL, [gate.digits]).catch(() => {});

  // The daily ceiling, counted only for a text that is about to be sent.
  const budget = await (deps.budget ?? (() => consumeUsageBudget("inquiry_sms", { ip: "system:inquiry-sms" })))();
  if (!budget.allowed) {
    await release();
    await query(SMS_REQUEUE_SQL, [inquiryId]);
    return { status: "queued", reason: "daily_limit" };
  }

  try {
    await (deps.send ?? twilioSend)(`+${gate.digits}`, body);
  } catch (error) {
    const code = Number((error as { code?: unknown } | null)?.code);
    if (Number.isInteger(code) && code > 0) {
      // Twilio answered and refused: nothing was sent.
      if (SUPPRESSING_TWILIO_CODES.has(code)) {
        await query(SMS_SUPPRESS_PHONE_SQL, [gate.digits, `twilio_${code}`]).catch(() => {});
      } else await release();
      const reason = code === 21610 ? "recipient_opted_out" : `twilio_${code}`;
      await finish(query, inquiryId, "sending", code === 21610 ? `skipped:${reason}` : `failed:${reason}`);
      logger.warn("Inquiry text refused", { inquiryId, country: gate.country, code });
      // A refusal other than an opt-out is usually a setting only the owner can change.
      if (code !== 21610) await alertTextRefused(gate.country, code);
      return { status: code === 21610 ? "skipped" : "failed", reason };
    }
    // A timeout or network error: the text may have gone. Keep the reservation and never retry.
    await finish(query, inquiryId, "sending", "failed:uncertain");
    logger.error("Inquiry text outcome unknown", { inquiryId, country: gate.country });
    return { status: "failed", reason: "uncertain" };
  }
  await query(SMS_SENT_PHONE_SQL, [gate.digits]).catch(() => {});
  await finish(query, inquiryId, "sending", "sent", "sms");
  logger.info("Inquiry text sent", { inquiryId, country: gate.country });
  return { status: "sent" };
}

async function flagEnabled(query: Query): Promise<boolean> {
  const [row] = rowsOf(await query(FLAG_SQL, [INQUIRY_SMS_FLAG]));
  return row?.enabled === true;
}

/**
 * Called once when an inquiry is created, after the email notice was attempted.
 * An email that went out is the business's one notice; otherwise the inquiry is
 * queued for a text and tried straight away. With the kill switch off nothing
 * is queued, so turning it on later never texts about old inquiries.
 */
export async function notifyBusinessOfInquiry(inquiryId: string, options: { emailed: boolean }, deps: InquirySmsDeps = {}): Promise<InquirySmsOutcome> {
  const query = deps.query ?? defaultQuery;
  if (options.emailed) {
    await query(NOTICE_EMAILED_SQL, [inquiryId]);
    return { status: "sent", reason: "email_sent" };
  }
  if (!(await flagEnabled(query))) return { status: "disabled" };
  const queued = rowsOf(await query(SMS_QUEUE_SQL, [inquiryId]));
  if (!queued.length) return { status: "not_queued" };
  return processInquirySms(inquiryId, deps);
}

/** Cron: texts that were waiting for local daytime, the daily limit or Twilio. */
export async function runInquirySmsQueue(options: { dryRun?: boolean } & InquirySmsDeps = {}): Promise<{ enabled: boolean; due: number; staleClaims: number; markedUncertain: number; sent: number; skipped: number; failed: number; waiting: number }> {
  const query = options.query ?? defaultQuery;
  const result = { enabled: await flagEnabled(query), due: 0, staleClaims: 0, markedUncertain: 0, sent: 0, skipped: 0, failed: 0, waiting: 0 };
  if (result.enabled && !options.dryRun) await query(SMS_RETRY_BLOCKED_SQL, []).catch(error => logger.warn("Blocked inquiry texts not requeued", { error }));
  const rows = rowsOf(await query(SMS_QUEUED_SQL, [INQUIRY_SMS_BATCH]));
  result.due = rows.length;
  if (options.dryRun || !result.enabled) {
    const [stale] = rowsOf(await query(SMS_COUNT_STALE_CLAIMS_SQL, []));
    result.staleClaims = Number(stale?.count) || 0;
    return result;
  }
  const [marked] = rowsOf(await query(SMS_MARK_STALE_UNCERTAIN_SQL, []));
  result.markedUncertain = Number(marked?.count) || 0;
  result.staleClaims = result.markedUncertain;
  if (result.markedUncertain) logger.warn("Inquiry text claims marked uncertain", { count: result.markedUncertain });
  // A queued inquiry that closed or passed its date will never be texted; say so.
  await query(SMS_EXPIRE_QUEUED_SQL, []).catch(() => {});
  for (const row of rows) {
    let outcome: InquirySmsOutcome;
    try { outcome = await processInquirySms(String(row.id), options); }
    catch (error) { logger.error("Inquiry text failed", error); outcome = { status: "queued", reason: "error" }; }
    if (outcome.status === "sent") result.sent++;
    else if (outcome.status === "skipped") result.skipped++;
    else if (outcome.status === "failed") result.failed++;
    else result.waiting++;
  }
  return result;
}
