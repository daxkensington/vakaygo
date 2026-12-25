import { after } from "next/server";
import { logger } from "@/lib/logger";
import { esc } from "@/server/email-requests";

/**
 * Emails about a business's payout details: to the owner when our team decides
 * on them or when they change, and to the team when they need a look. None of
 * them carries an account number, account email or tax number.
 */
const SITE = "https://vakaygo.com";
const SUPPORT = "support@vakaygo.com";

export type PayoutMail = { to: string; subject: string; html: string; replyTo?: string };

const hello = (name: string | null | undefined) => `<p>Hi ${esc(name?.trim()) || "there"},</p>`;
const link = (path: string, text: string) => `<a href="${esc(SITE + path)}">${text}</a>`;
const QUESTIONS = "<p>Questions? Just reply to this email.</p>";

export function payoutDecisionMail(input: {
  to: string; name: string | null; title: string; listingId: string; publicPath: string;
  decision: "verified" | "rejected" | "revoked"; bookable: boolean; note: string | null;
}): PayoutMail {
  const title = `<strong>${esc(input.title)}</strong>`;
  const mail = (subject: string, ...body: string[]) => ({ to: input.to, replyTo: SUPPORT, subject, html: [hello(input.name), ...body, QUESTIONS].join("\n") });
  if (input.decision === "verified") {
    return input.bookable
      ? mail(`${input.title} is open for bookings`,
        `<p>Your payout details are approved, and travelers can now book ${title} on VakayGo.</p>`,
        `<p>${link(input.publicPath, "See your listing")}</p>`,
        `<p>A paid booking is confirmed right away, so block any day you can't take guests in ${link(`/operator/listings/${input.listingId}/calendar`, "your calendar")}.</p>`)
      : mail(`Your payout details for ${input.title} are approved`,
        `<p>Your payout details for ${title} are approved, but travelers can't book it yet.</p>`,
        `<p>${link(`/operator/setup/${input.listingId}`, "See what is left to do")}. It is all on one page.</p>`);
  }
  return mail(`Please check your payout details for ${input.title}`,
    input.decision === "revoked"
      ? `<p>Your payout details for ${title} are no longer approved, so new bookings are paused.</p>`
      : `<p>We could not approve the payout details you sent for ${title}.</p>`,
    ...(input.note ? [`<p><strong>Our team wrote:</strong> ${esc(input.note)}</p>`] : []),
    `<p>${link(`/operator/payouts?listingId=${input.listingId}`, "Check your details and send them again")}. Travelers can't book until we have approved them.</p>`);
}

/** Sent to the address on the account whenever details on file are replaced, so a stranger's change does not go unnoticed. */
export function payoutChangedMail(input: { to: string; name: string | null; title: string }): PayoutMail {
  return {
    to: input.to, replyTo: SUPPORT, subject: `Your payout details for ${input.title} were changed`,
    html: [hello(input.name),
      `<p>Someone signed in to your account just changed the payout details for <strong>${esc(input.title)}</strong>.</p>`,
      "<p>If that was you, there is nothing to do. We check the new details, usually within two business days, and travelers can't make new bookings until then.</p>",
      "<p>If it was not you, reply to this email right away. We pay nothing to the new details until we have checked them.</p>"].join("\n"),
  };
}

export function payoutReviewMail(input: { title: string; islandName: string; method: string; currency: string; taxCountry: string; hasTaxId: boolean }): PayoutMail {
  return {
    to: SUPPORT, subject: `[Payout Profile Review] ${input.title} (${input.method.toUpperCase()} · ${input.currency})`,
    html: `<p>Operator submitted a payout profile for <strong>${esc(input.title)}</strong> (${esc(input.islandName)}).</p>
<ul>
  <li><strong>Method:</strong> ${esc(input.method.toUpperCase())} (${esc(input.currency)})</li>
  <li><strong>Pays tax in:</strong> ${esc(input.taxCountry)} (${input.hasTaxId ? "tax number given" : "no tax number"})</li>
</ul>
<p>${link("/admin/payout-profiles", "Review and verify")}</p>`,
  };
}

/** After the response, so a mail never delays or fails what it reports. A mail that is not sent is logged. */
export function sendPayoutMailLater(compose: () => Promise<PayoutMail | null> | PayoutMail | null) {
  after(async () => {
    try {
      const mail = await compose();
      if (!mail || mail.to.toLowerCase() === "unclaimed@vakaygo.com") return;
      const { sendEmail } = await import("@/server/mail-client");
      await sendEmail({ from: "VakayGo <hello@vakaygo.com>", ...mail });
    } catch (error) {
      logger.error("Payout details email was not sent", error);
    }
  });
}
