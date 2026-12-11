import { neon } from "@neondatabase/serverless";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { TEAM_INBOX } from "@/lib/booking-request";

/**
 * Alerts for the person who runs the site, sent to their phone.
 *
 * Telegram first (`OPS_TELEGRAM_BOT_TOKEN` + `OPS_TELEGRAM_CHAT_ID`): a shared
 * inbox was the only channel before, and reminders sat in it unread for weeks.
 * When Telegram is not configured or refuses the message, the same text goes
 * to the team inbox, so an alert is never dropped for want of a channel.
 *
 * Rules every caller relies on:
 *  - It never throws and never rejects.
 *  - One alert per `key` per `dedupeHours`. The claim is a row in
 *    `usage_budget_counters` (feature "ops_alert"), taken BEFORE sending and
 *    given back if nothing was delivered, so overlapping cron runs cannot
 *    double-send and a failed send is retried on the next run.
 *  - If the claim cannot be taken (database unavailable) nothing is sent: a
 *    ten-minute cron without de-duplication would send 144 messages a day.
 *  - The bot token is never logged, and message text is scrubbed of anything
 *    shaped like an email address or an account/phone number. Callers must
 *    still pass business names and counts only.
 */

export interface OpsAlertInput {
  /** Stable identifier for de-duplication: letters, digits and `:_.-`, at most 80 characters. */
  key: string;
  title: string;
  lines: string[];
  /** Optional button; https only. */
  url?: string;
  urlLabel?: string;
  /** Default 24. 0 sends every time. */
  dedupeHours?: number;
}

export type OpsAlertResult =
  | { sent: true; channel: "telegram" | "email" }
  | { sent: false; reason: "duplicate" | "invalid" | "unavailable" | "undeliverable" };

export const OPS_ALERT_FEATURE = "ops_alert";
export const OPS_ALERT_TIMEOUT_MS = 8_000;
const KEY = /^[a-z0-9][a-z0-9:_.-]{0,79}$/i;
const MAX_DEDUPE_HOURS = 24 * 30; // counters are deleted after 35 days (server/privacy-retention.ts)
const TELEGRAM_TEXT_LIMIT = 3_900;

/** Takes the send claim; a returned row means this call owns the alert. */
export const CLAIM_ALERT_SQL = `INSERT INTO usage_budget_counters(day,feature,bucket,calls,units)
  SELECT (now() AT TIME ZONE 'utc')::date,$1::varchar,$2::varchar,1,0
  WHERE NOT EXISTS (SELECT 1 FROM usage_budget_counters
    WHERE feature=$1 AND bucket=$2 AND updated_at>now()-($3::int*interval '1 hour'))
  ON CONFLICT (day,feature,bucket) DO UPDATE
    SET calls=usage_budget_counters.calls+1,updated_at=now()
    WHERE usage_budget_counters.updated_at<=now()-($3::int*interval '1 hour')
  RETURNING day::text AS day`;
export const RELEASE_ALERT_SQL = `DELETE FROM usage_budget_counters WHERE day=$3::date AND feature=$1 AND bucket=$2`;

/** Defence in depth: an alert is not the place for contact or account details, whatever a caller passes. */
export function scrubAlertText(value: string): string {
  return String(value ?? "")
    .replace(/[^\s@<>()]+@[^\s@<>()]+\.[^\s@<>()]+/g, "[email removed]")
    .replace(/\+?\d[\d\s().-]{5,}\d/g, match => (match.replace(/\D/g, "").length >= 7 ? "[number removed]" : match))
    .replace(/[\u0000-\u0008\u000B-\u001F]/g, " ")
    .slice(0, 600);
}

function safeUrl(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.toString() : null;
  } catch {
    return null;
  }
}

const escapeHtml = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Lines keep the links their caller wrote (admin pages); only the surrounding words are scrubbed. */
function scrubLine(line: string): string {
  return String(line ?? "").split(/(https:\/\/\S+)/).map((part, index) => (index % 2 ? part.slice(0, 300) : scrubAlertText(part))).join("");
}

async function sendTelegram(token: string, chatId: string, text: string, url: string | null, urlLabel: string): Promise<boolean> {
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: text.slice(0, TELEGRAM_TEXT_LIMIT),
        disable_web_page_preview: true,
        ...(url ? { reply_markup: { inline_keyboard: [[{ text: urlLabel.slice(0, 60), url }]] } } : {}),
      }),
      signal: AbortSignal.timeout(OPS_ALERT_TIMEOUT_MS),
    });
    let accepted = false;
    let errorCode: unknown;
    try {
      const body = await response.json() as { ok?: unknown; error_code?: unknown };
      accepted = body?.ok === true;
      errorCode = body?.error_code;
    } catch { /* a non-JSON answer is a refusal */ }
    if (response.ok && accepted) return true;
    // Status and Telegram's numeric code only: its description can echo the request.
    logger.error("Ops alert: Telegram refused the message", null, { status: response.status, errorCode: typeof errorCode === "number" ? errorCode : undefined });
    return false;
  } catch (error) {
    // The error name only: a fetch failure can carry the request URL, and the URL carries the token.
    logger.error("Ops alert: Telegram request failed", null, { error: error instanceof Error ? error.name : "unknown" });
    return false;
  }
}

async function sendTeamEmail(title: string, lines: string[], url: string | null, urlLabel: string): Promise<boolean> {
  try {
    const { sendEmail } = await import("@/server/mail-client");
    const body = lines.map(line => `<p style="color:#4A4F73;margin:0 0 10px;line-height:1.6;white-space:pre-wrap">${escapeHtml(line)}</p>`).join("");
    await sendEmail({
      from: "VakayGo <hello@vakaygo.com>",
      to: TEAM_INBOX,
      subject: `ACTION: ${title}`.slice(0, 200),
      html: `<div style="font-family:Arial,sans-serif;max-width:560px">
<h2 style="color:#1F2340;margin:0 0 16px">${escapeHtml(title)}</h2>
${body}
${url ? `<p style="margin:16px 0 0"><a href="${escapeHtml(url)}">${escapeHtml(urlLabel)}</a></p>` : ""}
<p style="color:#9A9DB0;font-size:12px;margin:16px 0 0">Sent to this inbox because the phone alert was not delivered or is not set up.</p>
</div>`,
    });
    return true;
  } catch (error) {
    logger.error("Ops alert: team email failed", null, {
      error: error instanceof Error ? error.name : "unknown",
      reason: error instanceof Error ? scrubAlertText(error.message).slice(0, 120) : "unknown",
    });
    return false;
  }
}

export async function sendOpsAlert(input: OpsAlertInput): Promise<OpsAlertResult> {
  try {
    const key = String(input?.key ?? "");
    const title = scrubAlertText(String(input?.title ?? "")).slice(0, 160).trim();
    const lines = (Array.isArray(input?.lines) ? input.lines : []).map(scrubLine).filter(line => line.trim()).slice(0, 30);
    if (!KEY.test(key) || !title) return { sent: false, reason: "invalid" };
    const hours = Number.isFinite(input.dedupeHours) ? Math.min(MAX_DEDUPE_HOURS, Math.max(0, Math.floor(input.dedupeHours as number))) : 24;
    const url = safeUrl(input.url);
    const urlLabel = scrubAlertText(input.urlLabel || "Open").slice(0, 60) || "Open";

    let claimedDay: string | null = null;
    let query: ((text: string, values: unknown[]) => Promise<unknown>) | null = null;
    if (hours > 0) {
      if (!process.env.DATABASE_URL) return { sent: false, reason: "unavailable" };
      try {
        const sql = neon(process.env.DATABASE_URL);
        query = (text, values) => sql.query(text, values);
        const rows = await query(CLAIM_ALERT_SQL, [OPS_ALERT_FEATURE, key, hours]) as { day: string }[];
        if (!rows.length) return { sent: false, reason: "duplicate" };
        claimedDay = String(rows[0].day);
      } catch (error) {
        logger.error("Ops alert: de-duplication unavailable, nothing sent", null, { key, error: error instanceof Error ? error.name : "unknown" });
        return { sent: false, reason: "unavailable" };
      }
    }

    const token = env.OPS_TELEGRAM_BOT_TOKEN?.trim();
    const chatId = env.OPS_TELEGRAM_CHAT_ID?.trim();
    const text = [title, "", ...lines].join("\n").trim();
    if (token && chatId && await sendTelegram(token, chatId, text, url, urlLabel)) return { sent: true, channel: "telegram" };
    if (await sendTeamEmail(title, lines, url, urlLabel)) return { sent: true, channel: "email" };

    if (claimedDay && query) {
      await query(RELEASE_ALERT_SQL, [OPS_ALERT_FEATURE, key, claimedDay]).catch(() => undefined);
    }
    return { sent: false, reason: "undeliverable" };
  } catch (error) {
    logger.error("Ops alert failed", null, { error: error instanceof Error ? error.name : "unknown" });
    return { sent: false, reason: "undeliverable" };
  }
}
