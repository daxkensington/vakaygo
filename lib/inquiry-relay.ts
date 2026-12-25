/**
 * Getting a traveler's availability inquiry to an unclaimed business.
 *
 * Three routes exist, and none shares the traveler's address or free text:
 *  1. Email, automatically, through the claim-invitation campaign and all of
 *     its gates (reviewed permission, suppression, country policy, local hours,
 *     one message per address). Only about one inquired business in five has an
 *     address on file.
 *  2. Text message, automatically, when no email went out and the number is in
 *     an allowed range (lib/inquiry-sms.ts, server/inquiry-sms.ts).
 *  3. WhatsApp by hand. The team alert carries a one-tap link with the request
 *     already written, for the businesses neither of the above reached.
 *
 * Every message carries the business's private answer page when one could be
 * issued (lib/inquiry-answer.ts): the business answers there and the traveler
 * is emailed, with nobody in between.
 */
import { DESTINATION_COUNTRY_CODES } from "@/lib/outreach-country-policy";
import { invitationLanguage, inquiryWhenText, tidyBusinessName, type InvitationInquiry } from "@/lib/outreach-invitation-copy";

/** How long an inquiry keeps a listing at the front of the invitation queue. */
export const OPEN_INQUIRY_DAYS = 30;

/**
 * SQL predicate for "this inquiry is still worth telling the business about":
 * recent, and not for a date that has already passed. `alias` is the
 * listing_inquiries alias; it is a fixed identifier, never user input.
 */
export function openInquirySql(alias: "q"): string {
  return `${alias}.created_at>now()-interval '${OPEN_INQUIRY_DAYS} days' AND ${alias}.status<>'closed' AND (${alias}.start_date IS NULL OR ${alias}.start_date>=current_date)`;
}

/** Destinations on the North American Numbering Plan: a 10-digit local number takes country code 1. */
const NANP = new Set(["US", "CA", "PR", "VI", "BS", "BB", "AG", "AI", "VG", "KY", "DM", "DO", "GD", "JM", "MS", "KN", "LC", "VC", "TT", "TC", "SX", "BM"]);

/**
 * Local formats that belong to one destination only, so its country code is
 * certain: the exact length and first digits of that national plan. Curaçao and
 * Bonaire numbers already start with the 9 or 7 that tells them apart in +599.
 */
const LOCAL_FORMATS: Record<string, { pattern: RegExp; toInternational: (digits: string) => string }> = {
  AW: { pattern: /^[2-9][0-9]{6}$/, toInternational: digits => `297${digits}` },
  BZ: { pattern: /^[2-8][0-9]{6}$/, toInternational: digits => `501${digits}` },
  BQ: { pattern: /^7[0-9]{6}$/, toInternational: digits => `599${digits}` },
  CW: { pattern: /^9[0-9]{7}$/, toInternational: digits => `599${digits}` },
  MQ: { pattern: /^0(?:596|696|697)[0-9]{6}$/, toInternational: digits => `596${digits.slice(1)}` },
  GP: { pattern: /^0(?:590|690|691)[0-9]{6}$/, toInternational: digits => `590${digits.slice(1)}` },
};

/**
 * Digits in international form (no "+"), or null when the country code cannot
 * be known. A guessed prefix would message a stranger, so anything ambiguous
 * returns null and the alert shows the number as written instead.
 */
export function internationalPhoneDigits(phone: string | null | undefined, islandSlug: string | null | undefined): string | null {
  const raw = String(phone ?? "").trim();
  if (!raw || raw.length > 40) return null;
  const digits = raw.replace(/\D/g, "");
  if (raw.startsWith("+")) return digits.length >= 8 && digits.length <= 15 ? digits : null;
  if (raw.startsWith("00")) return digits.length >= 10 && digits.length <= 17 ? digits.slice(2) : null;
  const country = DESTINATION_COUNTRY_CODES[String(islandSlug ?? "").trim().toLowerCase()];
  if (!country) return null;
  const local = LOCAL_FORMATS[country];
  if (local) return local.pattern.test(digits) ? local.toInternational(digits) : null;
  if (!NANP.has(country)) return null;
  if (digits.length === 10 && /^[2-9]/.test(digits)) return `1${digits}`;
  if (digits.length === 11 && digits.startsWith("1") && /^[2-9]/.test(digits.slice(1))) return digits;
  return null;
}

const RELAY_COPY = {
  en: {
    hello: (title: string) => `Hello ${title}, this is the VakayGo team.`,
    asked: "A traveler asked about your availability through our site.",
    dates: (when: string) => `Dates: ${when}.`,
    party: (size: number) => `Party of ${size}.`,
    canYou: "Can you take them? Reply here and we will pass your answer on.",
    answer: (url: string) => `Or answer in one tap, and the traveler is emailed your reply: ${url}`,
    listing: (url: string) => `Your free listing: ${url}`,
    claim: (url: string) => `To receive requests like this directly, claim it here (free): ${url}`,
  },
  es: {
    hello: (title: string) => `Hola ${title}, les escribe el equipo de VakayGo.`,
    asked: "Un viajero preguntó por su disponibilidad a través de nuestro sitio.",
    dates: (when: string) => `Fechas: ${when}.`,
    party: (size: number) => `Grupo de ${size}.`,
    canYou: "¿Pueden atenderlo? Respondan aquí y le pasamos su respuesta.",
    answer: (url: string) => `O respondan con un toque, y el viajero recibe su respuesta por correo: ${url}`,
    listing: (url: string) => `Su ficha gratuita: ${url}`,
    claim: (url: string) => `Para recibir solicitudes como esta directamente, reclámenla aquí (gratis): ${url}`,
  },
  fr: {
    hello: (title: string) => `Bonjour ${title}, ici l’équipe VakayGo.`,
    asked: "Un voyageur a demandé vos disponibilités via notre site.",
    dates: (when: string) => `Dates : ${when}.`,
    party: (size: number) => `Groupe de ${size}.`,
    canYou: "Pouvez-vous le recevoir ? Répondez ici et nous transmettrons votre réponse.",
    answer: (url: string) => `Ou répondez en un geste, et le voyageur reçoit votre réponse par e-mail : ${url}`,
    listing: (url: string) => `Votre fiche gratuite : ${url}`,
    claim: (url: string) => `Pour recevoir ces demandes directement, revendiquez-la ici (gratuit) : ${url}`,
  },
} as const;

export type InquiryRelayInput = InvitationInquiry & {
  listingId: string; listingTitle: string; listingUrl: string; islandSlug: string; businessPhone: string | null;
};

/** Only the site's own private answer page (lib/inquiry-answer.ts) is ever put in a message. */
export function isInquiryAnswerUrl(url: unknown): url is string {
  return typeof url === "string" && /^https:\/\/vakaygo\.com\/answer\/[A-Za-z0-9_-]{16}$/.test(url);
}

/** The message a team member sends the business. Dates and party size only. */
export function inquiryRelayMessage(input: InquiryRelayInput): string {
  const c = RELAY_COPY[invitationLanguage(input.islandSlug)];
  const title = tidyBusinessName(input.listingTitle).slice(0, 120);
  const when = inquiryWhenText(input);
  const party = Number.isInteger(input.partySize) && (input.partySize as number) >= 1 && (input.partySize as number) <= 100 ? input.partySize as number : null;
  return [
    c.hello(title),
    [c.asked, ...(when ? [c.dates(when)] : []), ...(party ? [c.party(party)] : [])].join(" "),
    c.canYou,
    ...(isInquiryAnswerUrl(input.answerUrl) ? [c.answer(input.answerUrl)] : []),
    c.listing(input.listingUrl),
    c.claim(`https://vakaygo.com/operator/claim/${input.listingId}`),
  ].join("\n\n");
}

/** `https://wa.me/<digits>?text=…`, or null when the number has no knowable country code. */
export function inquiryWhatsAppUrl(input: InquiryRelayInput): string | null {
  const digits = internationalPhoneDigits(input.businessPhone, input.islandSlug);
  if (!digits || !/^[0-9a-f-]{36}$/i.test(input.listingId)) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(inquiryRelayMessage(input))}`;
}
