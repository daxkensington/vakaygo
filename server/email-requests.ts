import { sendEmail, type EmailDeliveryOptions } from "@/server/mail-client";
import { TEAM_INBOX } from "@/lib/booking-request";
import { NUDGE_MAX_PER_STAGE, greetingName, type NextStepContent, type SetupPageMail } from "@/lib/onboarding-nudges";
import { EMAIL_FOOTER_LINE } from "@/lib/brand";

/**
 * Emails for booking REQUESTS and listing CLAIMS.
 *
 * Booking requests replace "Booking Confirmed" for the ~7,100 listings whose
 * business cannot see bookings yet (see lib/booking-request.ts). Claims are
 * the path by which one of those businesses takes its listing over.
 *
 * Every traveler/operator-facing mail sets reply-to to the team inbox: the
 * `hello@` sender has no mailbox, so replies to it were bouncing.
 */


const FROM = "VakayGo <hello@vakaygo.com>";

function shell(inner: string, header: { eyebrow: string; title: string; tone?: "teal" | "gold" }) {
  const bg = header.tone === "gold" ? "#C8912E" : "#1A6B6A";
  return `
<!DOCTYPE html>
<html><head><meta charset="utf-8"></head>
<body style="margin:0;padding:0;background:#FEFCF7;font-family:'Helvetica Neue',Arial,sans-serif">
<div style="max-width:560px;margin:0 auto;padding:40px 24px">
  <div style="text-align:center;margin-bottom:24px">
    <span style="font-size:24px;font-weight:bold;color:#1C2333">Vakay<span style="color:#C8912E">Go</span></span>
  </div>
  <div style="background:${bg};border-radius:16px;padding:32px;text-align:center;margin-bottom:24px">
    <p style="color:white;font-size:14px;margin:0 0 8px">${esc(header.eyebrow)}</p>
    <h1 style="color:white;font-size:22px;margin:0">${esc(header.title)}</h1>
  </div>
  <div style="background:white;border-radius:16px;padding:24px;box-shadow:0 2px 12px rgba(28,35,51,0.08)">
    ${inner}
  </div>
  <p style="text-align:center;color:#9A9DB0;font-size:11px;margin-top:24px">${EMAIL_FOOTER_LINE} · <a href="https://vakaygo.com" style="color:#C8912E">vakaygo.com</a></p>
</div>
</body></html>`.trim();
}

/** Listing titles, notes and names are user/operator supplied — escape them. */
export function esc(s: string | null | undefined): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function row(label: string, valueHtml: string) {
  return `<tr><td style="padding:4px 0;font-weight:600;color:#1C2333;vertical-align:top">${label}</td><td style="text-align:right;color:#4A4F73">${valueHtml}</td></tr>`;
}

function link(href: string, text: string) {
  return `<a href="${esc(href)}" style="color:#C8912E">${esc(text)}</a>`;
}

// ─── Booking requests ─────────────────────────────────────────────

/** Traveler: request received, nothing charged, nothing confirmed yet. */
export async function sendBookingRequestReceived(params: {
  to: string;
  travelerName: string;
  bookingNumber: string;
  listingTitle: string;
  whenText: string; // pre-formatted wall-clock text
  guestCount: number;
}) {
  const p = params;
  await sendEmail({
    from: FROM,
    to: p.to,
    replyTo: TEAM_INBOX,
    subject: `Request received — ${p.listingTitle}`,
    html: shell(
      `
    <p style="color:#1C2333;margin:0 0 16px">Hi ${esc(p.travelerName)},</p>
    <p style="color:#4A4F73;margin:0 0 16px;line-height:1.6">We have received your request for <strong>${esc(p.listingTitle)}</strong>. <strong>Nothing has been charged and nothing is confirmed yet.</strong> Our team will contact the business directly to confirm your date and get back to you by email, usually within 24 hours.</p>
    <div style="background:#F5EDD8;border-radius:12px;padding:16px;margin-bottom:16px">
      <table style="width:100%;font-size:14px;color:#4A4F73">
        ${row("Request #", esc(p.bookingNumber))}
        ${row("When", esc(p.whenText))}
        ${row("Guests", String(p.guestCount))}
      </table>
    </div>
    <p style="color:#9A9DB0;font-size:12px;margin:16px 0 0;line-height:1.5">Need to change something? Reply to this email. You can also see the status at ${link("https://vakaygo.com/bookings", "vakaygo.com/bookings")}.</p>`,
      { eyebrow: "Request received", title: p.listingTitle, tone: "gold" }
    ),
  });
}

/** Team inbox: everything needed to phone the business and confirm. */
export async function sendBookingRequestToTeam(params: {
  bookingNumber: string;
  listingTitle: string;
  listingUrl: string;
  islandName: string;
  businessPhone: string | null;
  businessWebsite: string | null;
  whenText: string;
  guestCount: number;
  guestNotes: string | null;
  travelerName: string;
  travelerEmail: string;
  travelerPhone: string | null;
  unclaimed: boolean;
}) {
  const p = params;
  const why = p.unclaimed
    ? "an <strong>unclaimed</strong> listing. The business has NOT been notified. Call them, confirm, then tell the traveler."
    : "a listing with no price. Confirm details and pricing with the business, then tell the traveler.";
  await sendEmail({
    from: FROM,
    to: TEAM_INBOX,
    replyTo: p.travelerEmail,
    subject: `ACTION: booking request ${p.bookingNumber} — ${p.listingTitle} (${p.islandName})`,
    html: shell(
      `
    <p style="color:#4A4F73;margin:0 0 16px;line-height:1.6">A traveler requested a booking on ${why}</p>
    <div style="background:#F5EDD8;border-radius:12px;padding:16px;margin-bottom:16px">
      <table style="width:100%;font-size:14px;color:#4A4F73">
        ${row("Business", link(p.listingUrl, p.listingTitle))}
        ${row("Island", esc(p.islandName))}
        ${row("Business phone", p.businessPhone ? esc(p.businessPhone) : "<em>none on file</em>")}
        ${row("Website", p.businessWebsite ? link(p.businessWebsite, p.businessWebsite) : "—")}
        ${row("When", esc(p.whenText))}
        ${row("Guests", String(p.guestCount))}
        ${row("Notes", p.guestNotes ? esc(p.guestNotes) : "—")}
      </table>
    </div>
    <div style="background:#EAF4F4;border-radius:12px;padding:16px">
      <table style="width:100%;font-size:14px;color:#4A4F73">
        ${row("Traveler", esc(p.travelerName))}
        ${row("Email", link(`mailto:${p.travelerEmail}`, p.travelerEmail))}
        ${row("Phone", p.travelerPhone ? esc(p.travelerPhone) : "—")}
        ${row("Request #", esc(p.bookingNumber))}
      </table>
    </div>
    <p style="color:#9A9DB0;font-size:12px;margin:16px 0 0;line-height:1.5">Reply-to is the traveler. Manage in ${link("https://vakaygo.com/admin/bookings", "admin → bookings")}.</p>`,
      { eyebrow: "Booking request", title: p.listingTitle, tone: "gold" }
    ),
  });
}

// ─── Listing claims ───────────────────────────────────────────────

export async function sendClaimReceived(params: {
  to: string;
  contactName: string;
  listingTitle: string;
}) {
  const p = params;
  await sendEmail({
    from: FROM,
    to: p.to,
    replyTo: TEAM_INBOX,
    subject: `We received your claim for ${p.listingTitle}`,
    html: shell(
      `
    <p style="color:#1C2333;margin:0 0 16px">Hi ${esc(p.contactName)},</p>
    <p style="color:#4A4F73;margin:0 0 16px;line-height:1.6">Thanks for claiming <strong>${esc(p.listingTitle)}</strong> on VakayGo. To protect your business from impersonation, a member of our team verifies every claim by phone before handing over the listing, usually within one business day.</p>
    <p style="color:#4A4F73;margin:0 0 16px;line-height:1.6">Once approved you can edit photos, pricing and availability, and bookings come straight to you.</p>
    <p style="color:#9A9DB0;font-size:12px;margin:16px 0 0;line-height:1.5">Questions? Reply to this email.</p>`,
      { eyebrow: "Claim received", title: p.listingTitle, tone: "gold" }
    ),
  });
}

export async function sendClaimToTeam(params: {
  claimId: string;
  listingTitle: string;
  listingUrl: string;
  islandName: string;
  listingPhone: string | null;
  contactName: string;
  contactPhone: string;
  contactEmail: string;
  roleAtBusiness: string | null;
  notes: string | null;
}) {
  const p = params;
  await sendEmail({
    from: FROM,
    to: TEAM_INBOX,
    replyTo: p.contactEmail,
    subject: `ACTION: listing claim — ${p.listingTitle} (${p.islandName})`,
    html: shell(
      `
    <p style="color:#4A4F73;margin:0 0 16px;line-height:1.6">Verify by calling the number <strong>on the listing</strong> (not the one the claimant typed), then approve or reject in ${link("https://vakaygo.com/admin/claims", "admin → claims")}.</p>
    <div style="background:#F5EDD8;border-radius:12px;padding:16px;margin-bottom:16px">
      <table style="width:100%;font-size:14px;color:#4A4F73">
        ${row("Listing", link(p.listingUrl, p.listingTitle))}
        ${row("Island", esc(p.islandName))}
        ${row("Phone on listing", p.listingPhone ? esc(p.listingPhone) : "<em>none</em>")}
      </table>
    </div>
    <div style="background:#EAF4F4;border-radius:12px;padding:16px">
      <table style="width:100%;font-size:14px;color:#4A4F73">
        ${row("Claimant", esc(p.contactName))}
        ${row("Role", p.roleAtBusiness ? esc(p.roleAtBusiness) : "—")}
        ${row("Phone given", esc(p.contactPhone))}
        ${row("Email", esc(p.contactEmail))}
        ${row("Notes", p.notes ? esc(p.notes) : "—")}
        ${row("Claim id", esc(p.claimId))}
      </table>
    </div>`,
      { eyebrow: "Listing claim", title: p.listingTitle, tone: "gold" }
    ),
  });
}

export async function sendClaimDecision(params: {
  to: string;
  contactName: string;
  listingTitle: string;
  /** Required for an approval: the welcome links straight to this listing's onboarding. */
  listingId?: string;
  approved: boolean;
  adminNotes: string | null;
  /** Days of availability opened by default at approval (0 when the listing already had dates). */
  openedDays?: number;
}) {
  const p = params;
  const onboardingUrl = p.listingId ? `https://vakaygo.com/operator/setup/${encodeURIComponent(p.listingId)}` : "https://vakaygo.com/operator/listings";
  const stepStyle = "color:#4A4F73;margin:0 0 10px;line-height:1.6";
  const body = p.approved
    ? `
    <p style="color:#1C2333;margin:0 0 16px">Hi ${esc(p.contactName)},</p>
    <p style="color:#4A4F73;margin:0 0 16px;line-height:1.6">Your claim is approved. You now manage <strong>${esc(p.listingTitle)}</strong> on VakayGo.${p.openedDays ? ` We added ${p.openedDays} days to your calendar. Block any dates when you cannot take guests.` : ""}</p>
    <p style="color:#1C2333;font-weight:600;margin:0 0 8px">Before travelers can book, complete these steps.</p>
    <ol style="padding-left:20px;margin:0 0 16px">
      <li style="${stepStyle}">Confirm your company details and accept the operator terms (about three minutes).</li>
      <li style="${stepStyle}">Set your guest capacity and cancellation policy, review your open dates, then save and confirm your prices. Confirm again every 90 days or when prices change.</li>
      <li style="${stepStyle}">Tell us how you want to be paid: Wise, PayPal or bank transfer, or Stripe where supported.</li>
    </ol>
    <p style="${stepStyle}">Check your setup page for the outcome of payout review and any remaining steps to open bookings.</p>
    <p style="margin:24px 0 0;text-align:center"><a href="${esc(onboardingUrl)}" style="background:#C8912E;color:white;padding:12px 24px;border-radius:12px;text-decoration:none;font-weight:600">Start onboarding</a></p>
    <p style="color:#4A4F73;margin:16px 0 0;line-height:1.6;font-size:14px">Stuck on any step? Reply to this email and a person on our team will help.</p>
    ${p.adminNotes ? `<p style="color:#9A9DB0;font-size:12px;margin:16px 0 0">${esc(p.adminNotes)}</p>` : ""}`
    : `
    <p style="color:#1C2333;margin:0 0 16px">Hi ${esc(p.contactName)},</p>
    <p style="color:#4A4F73;margin:0 0 16px;line-height:1.6">We could not verify your claim for <strong>${esc(p.listingTitle)}</strong>${p.adminNotes ? `: ${esc(p.adminNotes)}` : "."}</p>
    <p style="color:#4A4F73;margin:0 0 16px;line-height:1.6">If you own or manage this business, reply to this email and we will sort it out.</p>`;
  await sendEmail({
    from: FROM,
    to: p.to,
    replyTo: TEAM_INBOX,
    subject: p.approved ? `${p.listingTitle} is now yours on VakayGo` : `About your claim for ${p.listingTitle}`,
    html: shell(body, {
      eyebrow: p.approved ? "Claim approved" : "Claim update",
      title: p.listingTitle,
      tone: p.approved ? "teal" : "gold",
    }),
  });
}

// ─── Request outcomes (after the team phoned the business) ────────

export async function sendRequestConfirmed(params: {
  to: string;
  travelerName: string;
  bookingNumber: string;
  listingTitle: string;
  whenText: string;
  guestCount: number;
  businessPhone: string | null;
  note: string | null;
}) {
  const p = params;
  await sendEmail({
    from: FROM,
    to: p.to,
    replyTo: TEAM_INBOX,
    subject: `Confirmed by the business — ${p.listingTitle}`,
    html: shell(
      `
    <p style="color:#1C2333;margin:0 0 16px">Hi ${esc(p.travelerName)},</p>
    <p style="color:#4A4F73;margin:0 0 16px;line-height:1.6">Good news: <strong>${esc(p.listingTitle)}</strong> has confirmed your request directly with us. You are booked. Nothing was charged through VakayGo${p.businessPhone ? " — any payment is settled with the business on the day" : ""}.</p>
    <div style="background:#F5EDD8;border-radius:12px;padding:16px;margin-bottom:16px">
      <table style="width:100%;font-size:14px;color:#4A4F73">
        ${row("Reference", esc(p.bookingNumber))}
        ${row("When", esc(p.whenText))}
        ${row("Guests", String(p.guestCount))}
        ${p.businessPhone ? row("Business phone", esc(p.businessPhone)) : ""}
      </table>
    </div>
    ${p.note ? `<p style="color:#4A4F73;margin:0 0 16px;line-height:1.6">${esc(p.note)}</p>` : ""}
    <p style="color:#9A9DB0;font-size:12px;margin:16px 0 0;line-height:1.5">Plans changed? Reply to this email and we will let the business know.</p>`,
      { eyebrow: "Confirmed", title: p.listingTitle, tone: "teal" }
    ),
  });
}

export async function sendRequestDeclined(params: {
  to: string;
  travelerName: string;
  bookingNumber: string;
  listingTitle: string;
  reason: string | null;
  exploreUrl: string;
}) {
  const p = params;
  await sendEmail({
    from: FROM,
    to: p.to,
    replyTo: TEAM_INBOX,
    subject: `We couldn't confirm ${p.listingTitle}`,
    html: shell(
      `
    <p style="color:#1C2333;margin:0 0 16px">Hi ${esc(p.travelerName)},</p>
    <p style="color:#4A4F73;margin:0 0 16px;line-height:1.6">We contacted <strong>${esc(p.listingTitle)}</strong> about request ${esc(p.bookingNumber)} and could not get it confirmed${p.reason ? `: ${esc(p.reason)}` : "."} Nothing was charged.</p>
    <p style="color:#4A4F73;margin:0 0 16px;line-height:1.6">Reply to this email if you would like us to try another date, or browse similar options: ${link(p.exploreUrl, "vakaygo.com/explore")}.</p>`,
      { eyebrow: "Request update", title: p.listingTitle, tone: "gold" }
    ),
  });
}

/** Team inbox: a dispute was filed. Previously this only created in-app
 *  notifications for admins — and there were none. */
export async function sendDisputeToTeam(params: {
  bookingNumber: string;
  reason: string;
  description: string;
  travelerName: string;
  travelerEmail: string;
}) {
  const p = params;
  await sendEmail({
    from: FROM,
    to: TEAM_INBOX,
    replyTo: p.travelerEmail,
    subject: `ACTION: dispute on ${p.bookingNumber} — ${p.reason.replace(/_/g, " ")}`,
    html: shell(
      `
    <div style="background:#F5EDD8;border-radius:12px;padding:16px;margin-bottom:16px">
      <table style="width:100%;font-size:14px;color:#4A4F73">
        ${row("Booking", esc(p.bookingNumber))}
        ${row("Reason", esc(p.reason.replace(/_/g, " ")))}
        ${row("Traveler", `${esc(p.travelerName)} · ${link(`mailto:${p.travelerEmail}`, p.travelerEmail)}`)}
      </table>
    </div>
    <p style="color:#4A4F73;margin:0 0 16px;line-height:1.6;white-space:pre-wrap">${esc(p.description)}</p>
    <p style="color:#9A9DB0;font-size:12px;margin:16px 0 0;line-height:1.5">Reply-to is the traveler. Resolve in ${link("https://vakaygo.com/admin/disputes", "admin → disputes")}.</p>`,
      { eyebrow: "Dispute filed", title: p.bookingNumber, tone: "gold" }
    ),
  });
}

// ─── Operator onboarding reminders ────────────────────────────────

/** Operator: everything left, when all of it is on the setup page (setupPageItems in lib/onboarding-nudges.ts). */
export async function sendSetupPageEmail(params: SetupPageMail & {
  to: string;
  operatorName: string | null;
  listingTitle: string;
  nudgeNumber: number;
  final: boolean;
  actionUrl: string;
  /** The button is a one-time sign-in link (server/operator-setup-link.ts). */
  signsIn: boolean;
  /** Asks for a new sign-in link by email and comes back to the same page. */
  signInUrl: string;
  stopUrl: string;
}) {
  const p = params;
  const title = p.listingTitle.trim();
  const name = greetingName(p.operatorName);
  const text = (html: string) => `<p style="color:#4A4F73;margin:0 0 16px;line-height:1.6">${html}</p>`;
  const news = p.saidLast ? "We told you we wouldn't remind you again, but setup is now much shorter. " : p.hadReminders ? "We've made setup much shorter. " : "";
  const lead = news + (p.items.length === 1 ? "There is one thing left:" : "Everything that's missing is on one page:");
  const signIn = p.signsIn
    ? `<p style="color:#4A4F73;font-size:13px;margin:-8px 0 20px;line-height:1.5;text-align:center">The button signs you in, so you don't need your password. It works once, for 7 days, so please do not forward this email. Coming back later? ${link(p.signInUrl, "Get a new sign-in link")}</p>`
    : "";
  return sendEmail({
    from: FROM,
    to: p.to,
    replyTo: TEAM_INBOX,
    subject: `Finish setting up ${title} on one page`,
    html: shell(
      [
        text(name ? `Hi ${esc(name)},` : "Hello,"),
        text(`Travelers can see <strong>${esc(title)}</strong> on VakayGo, but they can't book it yet. ${lead}`),
        `<ul style="color:#1C2333;font-weight:600;margin:0 0 16px;padding-left:20px;line-height:1.8">${p.items.map(item => `<li>${esc(item.charAt(0).toUpperCase() + item.slice(1))}</li>`).join("")}</ul>`,
        p.otherListingOpen ? text("Your other listing is already open for bookings. Each listing needs its own company and payout details, and you can enter the same ones.") : "",
        p.onFile ? text(`Your price on file is <strong>${esc(p.onFile)}</strong>. If that's wrong, change it on the same page.`) : "",
        `<p style="text-align:center;margin:24px 0"><a href="${esc(p.actionUrl)}" style="display:inline-block;background:#85591E;color:#FFFFFF;text-decoration:none;padding:14px 28px;border-radius:12px;font-weight:600">Finish setting up</a></p>`,
        signIn,
        text(p.payoutReview ? "We usually review payout details within two business days. Check your setup page to see when bookings are open." : "When all checks pass, you can open bookings on the same page."),
        text(p.feePercent ? `Listing is free. We keep ${p.feePercent}% of each booking.` : "Listing is free, and table requests cost nothing: not for travelers, and not for you."),
        text("Stuck? Just reply to this email and we'll help."),
        `<p style="color:#9A9DB0;font-size:12px;margin:16px 0 0;line-height:1.5">${p.final ? "If nothing changes, this is our last reminder." : `Reminder ${p.nudgeNumber} of ${NUDGE_MAX_PER_STAGE}.`} You can ${link(p.stopUrl, "stop setup reminders")} at any time.</p>`,
      ].filter(Boolean).join("\n"),
      { eyebrow: "Finish setting up", title, tone: "gold" }
    ),
  });
}

/** A price review is separate from the three onboarding reminders per step. */
export async function sendPriceConfirmationReminder(params: {
  to: string; operatorName: string | null; listingTitle: string;
  price: string; currency: string; unit: string; initial: boolean;
  actionUrl: string; signsIn: boolean; stopUrl: string;
}, delivery: EmailDeliveryOptions) {
  const p = params;
  const name = greetingName(p.operatorName);
  const title = p.listingTitle.trim();
  const heading = p.initial ? "Confirm your prices" : "Confirm your prices again";
  return sendEmail({
    from: FROM, to: p.to, replyTo: TEAM_INBOX,
    subject: `${heading} for ${title}`,
    html: shell(`
      <p style="color:#4A4F73">${name ? `Hi ${esc(name)},` : "Hello,"}</p>
      <p style="color:#4A4F73;line-height:1.6">New online bookings for <strong>${esc(title)}</strong> are on hold until you confirm your prices. Existing bookings are unchanged.</p>
      <p style="color:#1C2333">Base price on file: <strong>${esc(p.currency)} ${esc(p.price)} per ${esc(p.unit)}</strong>.</p>
      <p style="color:#4A4F73;line-height:1.6">Check the amount, what it covers and any prices for specific dates. Save any changes first, then confirm the prices on your listing. Confirmation lasts 90 days or until you change your prices.</p>
      <p style="text-align:center;margin:24px 0"><a href="${esc(p.actionUrl)}" style="display:inline-block;background:#85591E;color:#FFFFFF;text-decoration:none;padding:14px 28px;border-radius:12px;font-weight:600">Review and confirm prices</a></p>
      ${p.signsIn ? '<p style="color:#4A4F73;font-size:13px">The button signs you in once. It works for 7 days. Please do not forward this email.</p>' : ""}
      <p style="color:#4A4F73">Need help? Reply to this email and our team will help.</p>
      <p style="font-size:13px">${link(p.stopUrl, "Stop setup and price reminders")}</p>`,
      { eyebrow: "Price review", title, tone: "gold" }),
  }, delivery);
}

/** Operator: the one next step to finish onboarding. lib/onboarding-nudges.ts decides which. */
export async function sendOnboardingNudge(params: {
  to: string;
  operatorName: string | null;
  listingTitle: string;
  islandName: string;
  next: NextStepContent;
  checklist: { label: string; done: boolean }[];
  completed: number;
  total: number;
  nudgeNumber: number;
  final: boolean;
  actionUrl: string;
  /** The button is a one-time sign-in link (server/operator-setup-link.ts). */
  signsIn?: boolean;
  stopUrl: string;
}) {
  const p = params;
  const signInNote = p.signsIn
    ? `<p style="color:#9A9DB0;font-size:12px;margin:-12px 0 20px;line-height:1.5;text-align:center">The button signs you in and works once, for 7 days. Please do not forward this email.</p>`
    : "";
  const name = p.operatorName?.trim();
  const greeting = name ? `Hi ${esc(name)},` : "Hello,";
  const steps = p.checklist
    .map(step => `<li style="margin:0 0 6px;color:${step.done ? "#1A6B6A" : "#4A4F73"}">${step.done ? "&#10003;" : "&#9675;"} ${esc(step.label)}</li>`)
    .join("");
  const closing = p.final
    ? "This is our last reminder about this step; we will not email you about it again."
    : "If this step is still open in a week, we will check in once more.";
  return sendEmail({
    from: FROM,
    to: p.to,
    replyTo: TEAM_INBOX,
    subject: `${p.next.title} — ${p.listingTitle}`,
    html: shell(
      `
    <p style="color:#4A4F73;margin:0 0 16px;line-height:1.6">${greeting}</p>
    <p style="color:#4A4F73;margin:0 0 16px;line-height:1.6">You claimed <strong>${esc(p.listingTitle)}</strong> in ${esc(p.islandName)} on VakayGo. ${esc(p.next.detail)}</p>
    <p style="text-align:center;margin:24px 0"><a href="${esc(p.actionUrl)}" style="display:inline-block;background:#C8912E;color:#FFFFFF;text-decoration:none;padding:14px 28px;border-radius:12px;font-weight:600">${esc(p.next.actionLabel)}</a></p>${signInNote}
    <p style="color:#1C2333;font-weight:600;margin:0 0 8px">${p.completed} of ${p.total} steps done</p>
    <ul style="list-style:none;padding:0;margin:0 0 16px;font-size:14px;line-height:1.5">${steps}</ul>
    <p style="color:#4A4F73;margin:0 0 16px;line-height:1.6">Stuck or unsure? Reply to this email and a person on our team will help.</p>
    <p style="color:#9A9DB0;font-size:12px;margin:16px 0 0;line-height:1.5">Reminder ${p.nudgeNumber} of ${NUDGE_MAX_PER_STAGE}. ${esc(closing)} Finishing setup ends these reminders, or you can ${link(p.stopUrl, "stop setup reminders")}.</p>`,
      { eyebrow: "Finish setting up", title: p.next.title, tone: "gold" }
    ),
  });
}

/** Team inbox: payout profiles and listings that have waited on VakayGo's own review. */
export async function sendOnboardingReviewReminderToTeam(params: {
  items: { kind: "payout_profile" | "listing"; title: string; islandName: string; waitingSince: string; detail: string | null }[];
  payoutUrl: string;
  listingsUrl: string;
}) {
  const p = params;
  const now = Date.now();
  const rows = p.items.map(item => {
    const days = Math.max(0, Math.floor((now - new Date(item.waitingSince).getTime()) / 86_400_000));
    const label = item.kind === "payout_profile" ? "Payout profile" : "Listing";
    return row(`${label}: ${esc(item.title)}`, `${esc(item.islandName)}${item.detail ? ` · ${esc(item.detail)}` : ""} · waiting ${days} day${days === 1 ? "" : "s"}`);
  }).join("");
  const payouts = p.items.filter(item => item.kind === "payout_profile").length;
  const listings = p.items.length - payouts;
  return sendEmail({
    from: FROM,
    to: TEAM_INBOX,
    subject: `ACTION: ${p.items.length} onboarding review${p.items.length === 1 ? "" : "s"} waiting on VakayGo`,
    html: shell(
      `
    <p style="color:#4A4F73;margin:0 0 16px;line-height:1.6">These businesses finished their part. Each item below has waited more than two days for our review, and until it is reviewed the business cannot take bookings.</p>
    <div style="background:#F5EDD8;border-radius:12px;padding:16px;margin-bottom:16px">
      <table style="width:100%;font-size:14px;color:#4A4F73">${rows}</table>
    </div>
    <p style="color:#4A4F73;margin:0 0 16px;line-height:1.6">${payouts ? link(p.payoutUrl, "Review payout profiles") : ""}${payouts && listings ? " · " : ""}${listings ? link(p.listingsUrl, "Review listings") : ""}</p>
    <p style="color:#9A9DB0;font-size:12px;margin:16px 0 0;line-height:1.5">Sent at most once a week per item while it waits.</p>`,
      { eyebrow: "Onboarding review", title: `${p.items.length} waiting on VakayGo`, tone: "gold" }
    ),
  });
}

export async function sendListingInquiryToTeam(params: {
  inquiryId: string;
  listingTitle: string;
  listingUrl: string;
  islandName: string;
  businessPhone: string | null;
  businessWebsite: string | null;
  whenText: string;
  partySize: number;
  message: string;
  travelerEmail: string;
  /** Opens WhatsApp to the business with the request already written (lib/inquiry-relay.ts). */
  whatsappUrl?: string | null;
}) {
  const p = params;
  const whatsappUrl = typeof p.whatsappUrl === "string" && p.whatsappUrl.startsWith("https://wa.me/") ? p.whatsappUrl : null;
  await sendEmail({
    from: FROM,
    to: TEAM_INBOX,
    replyTo: p.travelerEmail,
    subject: `ACTION: availability inquiry — ${p.listingTitle} (${p.islandName})`,
    html: shell(
      `
    <p style="color:#4A4F73;margin:0 0 16px;line-height:1.6">A traveler asked about an <strong>unclaimed</strong> listing. This is not a booking. Try to reach the business, then reply to the traveler. The business has not received the traveler's details. It is sent one automatic notice with the dates, the party size and a private answer link: by email when it has a reviewed address on file, otherwise by text message where that is allowed. If it answers there, the traveler is emailed and you are told. A traveler with no answer after two days gets one follow-up with other options.</p>${whatsappUrl ? `
    <p style="margin:0 0 16px;line-height:1.6"><a href="${esc(whatsappUrl)}" style="display:inline-block;background:#1A6B6A;color:white;padding:10px 16px;border-radius:10px;text-decoration:none;font-weight:600">Message the business on WhatsApp</a><br><span style="color:#9A9DB0;font-size:12px">Opens WhatsApp with the request already written (dates and party size only). You press send.</span></p>` : ""}
    <div style="background:#F5EDD8;border-radius:12px;padding:16px;margin-bottom:16px">
      <table style="width:100%;font-size:14px;color:#4A4F73">
        ${row("Business", link(p.listingUrl, p.listingTitle))}
        ${row("Island", esc(p.islandName))}
        ${row("Business phone", p.businessPhone ? esc(p.businessPhone) : "<em>none on file</em>")}
        ${row("Website", p.businessWebsite ? esc(p.businessWebsite) : "—")}
        ${row("Requested dates", esc(p.whenText))}
        ${row("Party size", String(p.partySize))}
        ${row("Message", p.message ? esc(p.message) : "—")}
      </table>
    </div>
    <div style="background:#EAF4F4;border-radius:12px;padding:16px">
      <table style="width:100%;font-size:14px;color:#4A4F73">
        ${row("Traveler email", link(`mailto:${p.travelerEmail}`, p.travelerEmail))}
        ${row("Inquiry id", esc(p.inquiryId))}
      </table>
    </div>`,
      { eyebrow: "Availability inquiry", title: p.listingTitle, tone: "gold" }
    ),
  });
}

export async function sendListingInquiryReceived(params: {
  to: string;
  listingTitle: string;
  listingUrl: string;
  whenText: string;
  partySize: number;
}) {
  const p = params;
  await sendEmail({
    from: FROM,
    to: p.to,
    replyTo: TEAM_INBOX,
    subject: `Inquiry received — ${p.listingTitle}`,
    html: shell(
      `
    <p style="color:#4A4F73;margin:0 0 16px;line-height:1.6">We received your availability inquiry for <strong>${esc(p.listingTitle)}</strong>. <strong>This is not a booking, nothing is reserved, and no payment was taken.</strong></p>
    <div style="background:#F5EDD8;border-radius:12px;padding:16px;margin-bottom:16px">
      <table style="width:100%;font-size:14px;color:#4A4F73">
        ${row("Requested dates", esc(p.whenText))}
        ${row("Party size", String(p.partySize))}
      </table>
    </div>
    <p style="color:#4A4F73;margin:0 0 16px;line-height:1.6">Our team will try to contact the business and reply by email. We cannot guarantee that the business will respond or that your dates will be available. You can return to ${link(p.listingUrl, "the listing")} or reply to this email if your plans change.</p>`,
      { eyebrow: "Inquiry received — not a booking", title: p.listingTitle, tone: "gold" }
    ),
  });
}

type InquiryAlternativeLink = { title: string; url: string; rating: number | null; reviews: number };

function alternativesBlock(alternatives: InquiryAlternativeLink[], intro: string): string {
  const items = alternatives.filter(item => item.url.startsWith("https://vakaygo.com/")).slice(0, 3);
  if (!items.length) return "";
  return `
    <p style="color:#4A4F73;margin:0 0 8px;line-height:1.6">${esc(intro)}</p>
    <ul style="color:#4A4F73;margin:0 0 16px;padding-left:20px;line-height:1.6">${items.map(item =>
      `<li style="margin:0 0 4px">${link(item.url, item.title)}${item.rating ? ` <span style="color:#9A9DB0">(${esc(item.rating.toFixed(1))} from ${esc(String(item.reviews))} ${item.reviews === 1 ? "review" : "reviews"})</span>` : ""}</li>`).join("")}</ul>`;
}

/** What a business typed on the answer page, shown as plain text: escaped, with line breaks kept. */
function quotedBusinessText(text: string): string {
  return `<div style="border-left:3px solid #C8912E;padding:4px 0 4px 12px;margin:0 0 16px;color:#1C2333;font-size:14px;line-height:1.6;white-space:pre-wrap">${esc(text.slice(0, 600))}</div>`;
}

/**
 * Traveler: the business answered an availability inquiry on its private answer
 * page (lib/inquiry-answer.ts). The words are the business's own and unverified,
 * and an answer is not a booking; the message says both.
 */
export async function sendInquiryAnswerToTraveler(params: {
  to: string; listingTitle: string; listingUrl: string; islandName: string; whenText: string; partySize: number;
  available: boolean; details: string; contact: string; alternatives: InquiryAlternativeLink[];
}, delivery?: EmailDeliveryOptions) {
  const p = params;
  const contactHref = /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(p.contact) ? `mailto:${p.contact}` : null;
  const result = await sendEmail({
    from: FROM,
    to: p.to,
    replyTo: TEAM_INBOX,
    subject: p.available ? `${p.listingTitle} can take you: reply from the business` : `${p.listingTitle} is not available for your dates`,
    html: shell(
      `
    <p style="color:#4A4F73;margin:0 0 16px;line-height:1.6">${p.available
      ? `<strong>${esc(p.listingTitle)}</strong> answered your availability inquiry and says it can take you.`
      : `<strong>${esc(p.listingTitle)}</strong> answered your availability inquiry and says it is not available for this request.`} <strong>This is not a booking, nothing is reserved, and no payment was taken.</strong></p>
    <div style="background:#F5EDD8;border-radius:12px;padding:16px;margin-bottom:16px">
      <table style="width:100%;font-size:14px;color:#4A4F73">
        ${row("Requested dates", esc(p.whenText))}
        ${row("Party size", String(p.partySize))}
      </table>
    </div>${p.details ? `
    <p style="color:#4A4F73;margin:0 0 8px;line-height:1.6">Message from the business:</p>
    ${quotedBusinessText(p.details)}` : ""}${p.available ? (p.contact ? `
    <p style="color:#4A4F73;margin:0 0 16px;line-height:1.6">To arrange it, contact the business directly: <strong>${contactHref ? link(contactHref, p.contact) : esc(p.contact)}</strong></p>` : `
    <p style="color:#4A4F73;margin:0 0 16px;line-height:1.6">The business did not add contact details to its answer. Its public details are on ${link(p.listingUrl, "the listing")}, or reply to this email and our team will help.</p>`) : ""}
    ${alternativesBlock(p.alternatives, `Other options in ${p.islandName} you can ask instead:`)}
    <p style="color:#9A9DB0;font-size:12px;margin:16px 0 0;line-height:1.5">The answer above was written by the business and passed on by VakayGo as received. We have not verified it, and prices and availability can change until you confirm them with the business.</p>`,
      { eyebrow: p.available ? "Reply to your inquiry — not a booking" : "Reply to your inquiry", title: p.listingTitle, tone: p.available ? "teal" : "gold" }
    ),
  }, delivery);
  return result?.data?.id;
}

/** Team inbox: a business answered on its own and the traveler has been told. Nothing to do. */
export async function sendInquiryAnswerToTeam(params: {
  inquiryId: string; travelerEmail: string; listingTitle: string; listingUrl: string; islandName: string;
  whenText: string; partySize: number; available: boolean; details: string; contact: string;
}) {
  const p = params;
  await sendEmail({
    from: FROM,
    to: TEAM_INBOX,
    replyTo: p.travelerEmail,
    subject: `Answered by the business: ${p.listingTitle} (${p.islandName})`,
    html: shell(
      `
    <p style="color:#4A4F73;margin:0 0 16px;line-height:1.6">The business answered this availability inquiry on its private answer page, and the answer was emailed to the traveler. <strong>No action is needed.</strong> The inquiry is closed.</p>
    <div style="background:#F5EDD8;border-radius:12px;padding:16px;margin-bottom:16px">
      <table style="width:100%;font-size:14px;color:#4A4F73">
        ${row("Business", link(p.listingUrl, p.listingTitle))}
        ${row("Answer", p.available ? "Can take them" : "Not available")}
        ${row("Requested dates", esc(p.whenText))}
        ${row("Party size", String(p.partySize))}
        ${row("Contact given", p.contact ? esc(p.contact) : "—")}
      </table>
    </div>${p.details ? quotedBusinessText(p.details) : ""}
    <div style="background:#EAF4F4;border-radius:12px;padding:16px">
      <table style="width:100%;font-size:14px;color:#4A4F73">
        ${row("Traveler email", link(`mailto:${p.travelerEmail}`, p.travelerEmail))}
        ${row("Inquiry id", esc(p.inquiryId))}
      </table>
    </div>`,
      { eyebrow: "Availability inquiry answered", title: p.listingTitle }
    ),
  });
}

/** Traveler: no answer from the business after two days (or with the date close), with other places to ask. */
export async function sendInquiryNoAnswerYet(params: {
  to: string; listingTitle: string; listingUrl: string; islandName: string; whenText: string; partySize: number;
  alternatives: InquiryAlternativeLink[];
  /** True only when a text or email about this inquiry actually reached the business's number or address. */
  businessNotified?: boolean;
}, delivery?: EmailDeliveryOptions) {
  const p = params;
  const result = await sendEmail({
    from: FROM,
    to: p.to,
    replyTo: TEAM_INBOX,
    subject: `No answer yet from ${p.listingTitle}`,
    html: shell(
      `
    <p style="color:#4A4F73;margin:0 0 16px;line-height:1.6">We have not heard back from <strong>${esc(p.listingTitle)}</strong> about your availability inquiry yet. ${p.businessNotified ? "We passed on your dates and party size and will email you if it answers." : "If it answers us, we will email you."} <strong>Nothing is reserved and no payment was taken.</strong></p>
    <div style="background:#F5EDD8;border-radius:12px;padding:16px;margin-bottom:16px">
      <table style="width:100%;font-size:14px;color:#4A4F73">
        ${row("Requested dates", esc(p.whenText))}
        ${row("Party size", String(p.partySize))}
      </table>
    </div>
    ${alternativesBlock(p.alternatives, `So you are not left waiting, here are other options in ${p.islandName} you can ask:`)}
    <p style="color:#4A4F73;margin:0 0 16px;line-height:1.6">You can return to ${link(p.listingUrl, "the listing")} or reply to this email if your plans change. This is the only reminder we send for this inquiry.</p>`,
      { eyebrow: "Your inquiry — no answer yet", title: p.listingTitle, tone: "gold" }
    ),
  }, delivery);
  return result?.data?.id;
}

/** Team inbox: an operator submitted a new listing, which stays hidden until we review it. */
export async function sendListingSubmittedToTeam(params: {
  listingTitle: string; listingType: string; islandName: string | null;
  operatorName: string | null; operatorEmail: string; reviewUrl: string;
}) {
  const p = params;
  return sendEmail({
    from: FROM,
    to: TEAM_INBOX,
    replyTo: p.operatorEmail,
    subject: `ACTION: new listing to review: ${p.listingTitle}`,
    html: shell(
      `
    <p style="color:#4A4F73;margin:0 0 16px;line-height:1.6">A business created a new listing. It is not visible to travelers, and the business cannot continue onboarding, until it is reviewed.</p>
    <div style="background:#F5EDD8;border-radius:12px;padding:16px;margin-bottom:16px">
      <table style="width:100%;font-size:14px;color:#4A4F73">${row("Listing", esc(p.listingTitle))}${row("Type", esc(p.listingType))}${row("Destination", esc(p.islandName || "Not set"))}${row("Submitted by", esc((p.operatorName ? p.operatorName + " · " : "") + p.operatorEmail))}</table>
    </div>
    <p style="color:#4A4F73;margin:0 0 16px;line-height:1.6">${link(p.reviewUrl, "Review listings waiting for approval")}</p>`,
      { eyebrow: "Listing submitted", title: p.listingTitle, tone: "gold" }
    ),
  });
}

/** Team inbox: the claim invitation campaign stopped sending (a hold or an automatic pause). */
export async function sendOutreachHoldAlert(params: { kind: "health_hold" | "auto_pause"; reasons: string[]; adminUrl: string }) {
  const reasons = params.reasons.length ? params.reasons : ["unknown"];
  const list = reasons.map(reason => `<li style="margin:0 0 4px">${esc(reason.replaceAll("_", " "))}</li>`).join("");
  const what = params.kind === "auto_pause"
    ? "The claim invitation campaign paused itself after a provider request it could not confirm. It stays paused until someone reviews it and enables it again."
    : "The claim invitation campaign stopped sending because a sending gate is no longer met. It resumes on its own once the gate clears; holds that need a review stay until one is recorded.";
  return sendEmail({
    from: FROM,
    to: TEAM_INBOX,
    subject: params.kind === "auto_pause" ? "ACTION: claim invitations paused" : "Claim invitations on hold",
    html: shell(
      `
    <p style="color:#4A4F73;margin:0 0 16px;line-height:1.6">${what}</p>
    <ul style="color:#4A4F73;margin:0 0 16px;padding-left:20px;line-height:1.5">${list}</ul>
    <p style="color:#4A4F73;margin:0 0 16px;line-height:1.6">${link(params.adminUrl, "Open the campaign controls")}</p>
    <p style="color:#9A9DB0;font-size:12px;margin:16px 0 0;line-height:1.5">Sent once each time the campaign goes from sending to held.</p>`,
      { eyebrow: "Outreach", title: params.kind === "auto_pause" ? "Invitations paused" : "Invitations on hold", tone: "gold" }
    ),
  });
}
