/**
 * One automatic text to an unclaimed business when a traveler asks about
 * availability and no email notice went out. Pure policy and copy; the gates
 * that need the database or Twilio are in server/inquiry-sms.ts.
 *
 * The text is a reply to a request a customer made about that business. It
 * carries dates, party size and a private answer link: no claim pitch, nothing
 * about the traveler. It is still unsolicited, so the rules are conservative:
 * an explicit list of destination numbering ranges, local daytime only, one
 * text per number per 30 days, opt-outs kept for good, and a daily ceiling.
 */
import { DESTINATION_TIMEZONES } from "@/lib/outreach-timezone";
import { invitationLanguage, tidyBusinessName, type InvitationLanguage } from "@/lib/outreach-invitation-copy";

/** Kill switch at /admin/feature-flags (seeded by migration 0026). */
export const INQUIRY_SMS_FLAG = "inquiry_sms_enabled";
/** One text per business number in this many days, whatever the inquiry. */
export const INQUIRY_SMS_REPEAT_DAYS = 30;
/** Texts per cron run; the daily ceiling is the usage budget `inquiry_sms`. */
export const INQUIRY_SMS_BATCH = 10;

/**
 * Where an inquiry text may go: the numbering ranges of the destinations whose
 * email invitations are open (lib/outreach-country-policy.ts), and nothing else.
 *
 * Left out on purpose, and not configurable at runtime:
 *  - the United States and Canada, including Puerto Rico and the US Virgin
 *    Islands (TCPA and CASL need prior consent for a text like this). Any +1
 *    number whose area code is not listed here is treated as one of them;
 *  - prior-opt-in countries (Greece, Spain, Italy, Croatia, Costa Rica);
 *  - held countries (Martinique, Guadeloupe, Colombia), even when their email
 *    hold has been released.
 *
 * `prefix` is matched against the number in international form without "+".
 */
export const INQUIRY_SMS_DESTINATIONS: readonly { country: string; name: string; prefixes: readonly string[] }[] = [
  { country: "AG", name: "Antigua and Barbuda", prefixes: ["1268"] },
  { country: "AW", name: "Aruba", prefixes: ["297"] },
  { country: "BS", name: "The Bahamas", prefixes: ["1242"] },
  { country: "BB", name: "Barbados", prefixes: ["1246"] },
  { country: "BZ", name: "Belize", prefixes: ["501"] },
  { country: "BQ", name: "Bonaire", prefixes: ["5997"] },
  { country: "VG", name: "British Virgin Islands", prefixes: ["1284"] },
  { country: "KY", name: "Cayman Islands", prefixes: ["1345"] },
  { country: "CW", name: "Curaçao", prefixes: ["5999"] },
  { country: "DM", name: "Dominica", prefixes: ["1767"] },
  { country: "DO", name: "Dominican Republic", prefixes: ["1809", "1829", "1849"] },
  { country: "GD", name: "Grenada", prefixes: ["1473"] },
  { country: "JM", name: "Jamaica", prefixes: ["1876", "1658"] },
  { country: "MX", name: "Mexico", prefixes: ["52"] },
  { country: "KN", name: "St. Kitts and Nevis", prefixes: ["1869"] },
  { country: "LC", name: "St. Lucia", prefixes: ["1758"] },
  { country: "VC", name: "St. Vincent and the Grenadines", prefixes: ["1784"] },
  { country: "TT", name: "Trinidad and Tobago", prefixes: ["1868"] },
  { country: "TC", name: "Turks and Caicos", prefixes: ["1649"] },
];

const PREFIXES = INQUIRY_SMS_DESTINATIONS
  .flatMap(entry => entry.prefixes.map(prefix => ({ prefix, country: entry.country })))
  .sort((a, b) => b.prefix.length - a.prefix.length);

/**
 * The allowed country a number belongs to, or null. Takes digits in
 * international form without "+", as lib/inquiry-relay.ts produces them.
 */
export function inquirySmsCountry(digits: string | null | undefined): string | null {
  if (typeof digits !== "string" || !/^[1-9][0-9]{7,14}$/.test(digits)) return null;
  // +1 numbers are exactly ten digits after the country code.
  if (digits.startsWith("1") && digits.length !== 11) return null;
  return PREFIXES.find(entry => digits.startsWith(entry.prefix))?.country ?? null;
}

/**
 * Local daytime at the destination: Monday to Saturday, 09:00 to 18:00. A text
 * interrupts more than an email does, and many of these businesses are closed on
 * Sunday. An unknown destination is never inside the window.
 */
export function checkInquirySmsWindow(islandSlug: string, now = new Date()): { allowed: boolean; timeZone: string | null } {
  const timeZone = DESTINATION_TIMEZONES[String(islandSlug || "").trim().toLowerCase()];
  if (!timeZone || !Number.isFinite(now.getTime())) return { allowed: false, timeZone: null };
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short", hourCycle: "h23", hour: "2-digit", minute: "2-digit" }).formatToParts(now);
    const get = (name: string) => parts.find(part => part.type === name)?.value || "";
    const minutes = Number(get("hour")) * 60 + Number(get("minute"));
    return { allowed: get("weekday") !== "Sun" && get("weekday") !== "" && minutes >= 540 && minutes < 1080, timeZone };
  } catch { return { allowed: false, timeZone: null }; }
}

// ─── Copy ─────────────────────────────────────────────────────────

/** The GSM 03.38 basic alphabet. Anything else forces a 70-character text at more than twice the price. */
const GSM7 = new Set("@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà");

/** Rewrites text into the single-segment alphabet: accents it lacks are dropped, other characters removed. */
export function toGsm7(text: string): string {
  let out = "";
  for (const char of String(text).replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-")) {
    if (GSM7.has(char)) { out += char; continue; }
    const plain = char.normalize("NFD").replace(/\p{M}/gu, "");
    for (const piece of plain) if (GSM7.has(piece)) out += piece;
  }
  return out.replace(/[\r\n]+/g, " ").replace(/ {2,}/g, " ").trim();
}

const MONTHS: Record<InvitationLanguage, readonly string[]> = {
  en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
  es: ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"],
  fr: ["janv", "fevr", "mars", "avr", "mai", "juin", "juil", "aout", "sept", "oct", "nov", "dec"],
};
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** "Dec 17", "Dec 17-23", "Dec 25-Jan 1", with the year when it is not this year. Null without a usable start date. */
export function compactInquiryDates(startDate: string | null, endDate: string | null, language: InvitationLanguage, now = new Date()): string | null {
  const start = typeof startDate === "string" ? ISO_DATE.exec(startDate) : null;
  if (!start) return null;
  const end = typeof endDate === "string" && endDate > (startDate as string) ? ISO_DATE.exec(endDate) : null;
  const months = MONTHS[language];
  const month = (match: RegExpExecArray) => months[Number(match[2]) - 1];
  if (!month(start) || (end && !month(end))) return null;
  const day = (match: RegExpExecArray) => String(Number(match[3]));
  const one = (match: RegExpExecArray) => language === "en" ? `${month(match)} ${day(match)}` : `${day(match)} ${month(match)}`;
  let text: string;
  if (!end) text = one(start);
  else if (end[1] === start[1] && end[2] === start[2]) text = language === "en" ? `${month(start)} ${day(start)}-${day(end)}` : `${day(start)}-${day(end)} ${month(start)}`;
  else text = `${one(start)}-${one(end)}`;
  const year = (end ?? start)[1];
  return year === String(now.getUTCFullYear()) ? text : `${text} ${year}`;
}

const SMS_COPY: Record<InvitationLanguage, {
  generic: string;
  people: (size: number) => string;
  withDates: (name: string, people: string, dates: string, url: string) => string;
  noDates: (name: string, people: string, url: string) => string;
}> = {
  en: {
    generic: "your business",
    people: size => size === 1 ? "1 person" : `${size} people`,
    withDates: (name, people, dates, url) => `VakayGo: a traveler asks if ${name} can take ${people} on ${dates}. Answer: ${url} Reply STOP to opt out`,
    noDates: (name, people, url) => `VakayGo: a traveler asks if ${name} can take ${people}. Answer: ${url} Reply STOP to opt out`,
  },
  es: {
    generic: "su negocio",
    people: size => size === 1 ? "1 persona" : `${size} personas`,
    withDates: (name, people, dates, url) => `VakayGo: un viajero pregunta si ${name} atiende a ${people} el ${dates}. Responda: ${url} Envie STOP para baja`,
    noDates: (name, people, url) => `VakayGo: un viajero pregunta si ${name} atiende a ${people}. Responda: ${url} Envie STOP para baja`,
  },
  fr: {
    generic: "votre entreprise",
    people: size => size === 1 ? "1 personne" : `${size} personnes`,
    withDates: (name, people, dates, url) => `VakayGo: un voyageur demande si ${name} peut recevoir ${people} le ${dates}. Repondre: ${url} STOP pour ne plus recevoir`,
    noDates: (name, people, url) => `VakayGo: un voyageur demande si ${name} peut recevoir ${people}. Repondre: ${url} STOP pour ne plus recevoir`,
  },
};

export const SMS_SEGMENT_LENGTH = 160;

export type InquirySmsInput = {
  islandSlug: string; listingTitle: string; startDate: string | null; endDate: string | null;
  partySize: number | null; answerUrl: string; now?: Date;
};

/**
 * The text itself: always one 160-character segment in the basic alphabet.
 * The business name is shortened at a word boundary to fit, and replaced by
 * "your business" when too little of it would be left to be recognisable.
 * Returns null when the fixed parts alone do not fit (a link far longer than
 * the real one), so nothing is ever sent as two segments.
 */
export function buildInquirySms(input: InquirySmsInput): string | null {
  const language = invitationLanguage(input.islandSlug);
  const copy = SMS_COPY[language];
  const size = Number.isInteger(input.partySize) && (input.partySize as number) >= 1 && (input.partySize as number) <= 100 ? input.partySize as number : 1;
  const people = copy.people(size);
  const dates = compactInquiryDates(input.startDate, input.endDate, language, input.now);
  const build = (name: string) => toGsm7(dates ? copy.withDates(name, people, dates, input.answerUrl) : copy.noDates(name, people, input.answerUrl));
  const full = toGsm7(tidyBusinessName(input.listingTitle));
  // Measured with a one-character name: an empty one would let the two spaces around it collapse.
  const room = SMS_SEGMENT_LENGTH - (build("X").length - 1);
  let name = full;
  if (name.length > room) {
    const cut = name.slice(0, Math.max(room, 0));
    const atWord = cut.slice(0, cut.lastIndexOf(" ") > 0 ? cut.lastIndexOf(" ") : cut.length).replace(/[\s,.&\-(|/]+$/, "");
    name = atWord.length >= 10 ? atWord : "";
  }
  if (!name) name = copy.generic;
  const text = build(name);
  return text.length <= SMS_SEGMENT_LENGTH && text.includes(input.answerUrl) ? text : null;
}
