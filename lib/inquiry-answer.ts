/**
 * The private page where an unclaimed business answers a traveler inquiry.
 *
 * The business gets a link (by text, WhatsApp or email) that shows the listing
 * name, the requested dates and the party size, and nothing about the traveler.
 * It answers "we can take them" or "not available"; VakayGo emails that answer
 * to the traveler. The business only shares the contact details it types in.
 *
 * Pure copy, validation and markup. Token handling and the database are in
 * server/inquiry-answer.ts; the route is app/answer/[token]/route.ts.
 */
import { claimListingPath, claimStartHref, signInHref } from "@/lib/claim-return";
import { invitationLanguage, inquiryWhenText, tidyBusinessName, type InvitationLanguage } from "@/lib/outreach-invitation-copy";

/** 96 bits of an HMAC in URL-safe base64: short enough for one text message, far too long to guess. */
export const ANSWER_TOKEN_PATTERN = /^[A-Za-z0-9_-]{16}$/;
export const ANSWER_DETAILS_MAX = 600;
export const ANSWER_CONTACT_MAX = 120;

export function inquiryAnswerUrl(token: string): string {
  return `https://vakaygo.com/answer/${token}`;
}

export type BusinessAnswer = { answer: "available" | "unavailable"; details: string; contact: string };

export type AnswerParseResult =
  | { ok: true; value: BusinessAnswer }
  | { ok: false; error: "answer" | "details" | "contact" | "spam" };

const EMAIL = /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/;
const PHONE = /^\+?[0-9][0-9 ().\-/]{5,38}$/;

/** Control characters out, runs of blank lines collapsed. The text is escaped again wherever it is shown. */
function tidyText(value: unknown): string {
  return typeof value === "string"
    ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim()
    : "";
}

/**
 * Validates a submitted answer. `contact` is what the business wants passed to
 * the traveler and must look like one phone number or one email address, so the
 * field cannot be used to send a link.
 */
export function parseBusinessAnswer(form: Record<string, unknown>): AnswerParseResult {
  if (typeof form.website === "string" && form.website.trim()) return { ok: false, error: "spam" };
  const answer = form.answer === "available" || form.answer === "unavailable" ? form.answer : null;
  if (!answer) return { ok: false, error: "answer" };
  if (typeof form.details === "string" && form.details.length > ANSWER_DETAILS_MAX * 2) return { ok: false, error: "details" };
  const details = tidyText(form.details);
  if (details.length > ANSWER_DETAILS_MAX) return { ok: false, error: "details" };
  const contact = tidyText(form.contact).replace(/\s+/g, " ");
  if (contact.length > ANSWER_CONTACT_MAX || (contact && !EMAIL.test(contact) && !PHONE.test(contact))) return { ok: false, error: "contact" };
  return { ok: true, value: { answer, details, contact } };
}

type PageCopy = {
  eyebrow: string;
  heading: (title: string) => string;
  asked: (title: string) => string;
  dates: string; flexible: string; party: string;
  privacy: string;
  yes: string; no: string;
  detailsLabel: string; detailsHint: string;
  contactLabel: string; contactHint: string;
  submit: string;
  notReservation: string;
  errors: Record<"answer" | "details" | "contact", string>;
  thanksHeading: string;
  savedHeading: string;
  thanksAvailable: string; thanksUnavailable: string;
  recorded: string; recordedYes: string; recordedNo: string;
  replyScope: string; claimHeading: string; claim: string;
  createAccount: string; signIn: string; signedIn: string;
  expiredHeading: string; expired: string; findBusiness: string;
  busyHeading: string; busy: string;
};

const PAGE_COPY: Record<InvitationLanguage, PageCopy> = {
  en: {
    eyebrow: "Availability inquiry",
    heading: title => `A traveler asked about ${title}`,
    asked: title => `A traveler sent an availability inquiry for ${title} through VakayGo.`,
    dates: "Requested dates", flexible: "Flexible / not specified", party: "Party size",
    privacy: "We have not given the traveler your contact details. Your answer is emailed to them by VakayGo; they only see what you write below.",
    yes: "Yes, we can take them", no: "Not available",
    detailsLabel: "Price, times or anything they should know (optional)",
    detailsHint: `Up to ${ANSWER_DETAILS_MAX} characters.`,
    contactLabel: "Phone or email the traveler should use to reach you (optional)",
    contactHint: "One phone number or one email address.",
    submit: "Send my answer",
    notReservation: "An inquiry is not a reservation, and VakayGo takes no payment for this request.",
    errors: {
      answer: "Choose whether you can take them.",
      details: `Keep the details under ${ANSWER_DETAILS_MAX} characters.`,
      contact: "Enter one phone number or one email address, or leave it empty.",
    },
    thanksHeading: "Thank you. Your answer is on its way.",
    savedHeading: "Thank you. Your answer is saved.",
    thanksAvailable: "We are emailing the traveler that you can take them, with the details you gave.",
    thanksUnavailable: "We are letting the traveler know you are not available for this request.",
    recorded: "Your answer", recordedYes: "Yes, we can take them", recordedNo: "Not available",
    replyScope: "Your reply does not confirm a booking or prove ownership. VakayGo took no payment for this request.",
    claimHeading: "Manage your listing",
    claim: "Claiming your listing is free. Verify ownership with your business email if that option is available. Once verified, you choose your prices and available dates.",
    createAccount: "Create a business account",
    signIn: "Have an account? Sign in by email",
    signedIn: "Already signed in? Verify this listing",
    expiredHeading: "This link is no longer active",
    expired: "The request it was for has passed or was closed. Nothing else is needed from you.",
    findBusiness: "Find my business",
    busyHeading: "Please try again in a moment",
    busy: "We could not load this request just now.",
  },
  es: {
    eyebrow: "Consulta de disponibilidad",
    heading: title => `Un viajero preguntó por ${title}`,
    asked: title => `Un viajero envió una consulta de disponibilidad para ${title} a través de VakayGo.`,
    dates: "Fechas solicitadas", flexible: "Flexibles / sin especificar", party: "Número de personas",
    privacy: "No le hemos dado sus datos de contacto al viajero. VakayGo le envía su respuesta por correo; solo verá lo que usted escriba aquí.",
    yes: "Sí, podemos atenderlo", no: "No hay disponibilidad",
    detailsLabel: "Precio, horarios o lo que deba saber (opcional)",
    detailsHint: `Hasta ${ANSWER_DETAILS_MAX} caracteres.`,
    contactLabel: "Teléfono o correo para que el viajero lo contacte (opcional)",
    contactHint: "Un número de teléfono o una dirección de correo.",
    submit: "Enviar mi respuesta",
    notReservation: "Una consulta no es una reserva, y VakayGo no cobra nada por esta solicitud.",
    errors: {
      answer: "Indique si puede atenderlo.",
      details: `Los detalles no pueden superar ${ANSWER_DETAILS_MAX} caracteres.`,
      contact: "Escriba un número de teléfono o un correo, o deje el campo vacío.",
    },
    thanksHeading: "Gracias. Su respuesta está en camino.",
    savedHeading: "Gracias. Su respuesta quedó guardada.",
    thanksAvailable: "Le estamos avisando al viajero que puede atenderlo, con los detalles que indicó.",
    thanksUnavailable: "Le estamos avisando al viajero que no hay disponibilidad para esta solicitud.",
    recorded: "Su respuesta", recordedYes: "Sí, podemos atenderlo", recordedNo: "No hay disponibilidad",
    replyScope: "Su respuesta no confirma una reserva ni acredita la titularidad del negocio. VakayGo no ha cobrado nada por esta solicitud.",
    claimHeading: "Gestione su ficha",
    claim: "Reclamar su ficha es gratis. Si tiene la opción, verifique la titularidad con el correo de su negocio. Una vez verificada, usted elige los precios y las fechas disponibles.",
    createAccount: "Crear una cuenta de empresa",
    signIn: "¿Ya tiene cuenta? Inicie sesión por correo",
    signedIn: "¿Ya inició sesión? Verifique esta ficha",
    expiredHeading: "Este enlace ya no está activo",
    expired: "La solicitud ya pasó o fue cerrada. No hace falta que haga nada más.",
    findBusiness: "Buscar mi negocio",
    busyHeading: "Inténtelo de nuevo en un momento",
    busy: "No pudimos cargar esta solicitud ahora mismo.",
  },
  fr: {
    eyebrow: "Demande de disponibilité",
    heading: title => `Un voyageur s’est renseigné sur ${title}`,
    asked: title => `Un voyageur a envoyé une demande de disponibilité pour ${title} via VakayGo.`,
    dates: "Dates demandées", flexible: "Flexibles / non précisées", party: "Nombre de personnes",
    privacy: "Nous n’avons pas communiqué vos coordonnées au voyageur. VakayGo lui envoie votre réponse par e-mail ; il ne voit que ce que vous écrivez ici.",
    yes: "Oui, nous pouvons le recevoir", no: "Pas de disponibilité",
    detailsLabel: "Tarif, horaires ou toute information utile (facultatif)",
    detailsHint: `${ANSWER_DETAILS_MAX} caractères au maximum.`,
    contactLabel: "Téléphone ou e-mail pour que le voyageur vous joigne (facultatif)",
    contactHint: "Un numéro de téléphone ou une adresse e-mail.",
    submit: "Envoyer ma réponse",
    notReservation: "Une demande n’est pas une réservation, et VakayGo ne prélève aucun paiement pour cette demande.",
    errors: {
      answer: "Indiquez si vous pouvez le recevoir.",
      details: `Les détails ne doivent pas dépasser ${ANSWER_DETAILS_MAX} caractères.`,
      contact: "Saisissez un numéro de téléphone ou une adresse e-mail, ou laissez le champ vide.",
    },
    thanksHeading: "Merci. Votre réponse est en route.",
    savedHeading: "Merci. Votre réponse a été enregistrée.",
    thanksAvailable: "Nous prévenons le voyageur que vous pouvez le recevoir, avec les détails indiqués.",
    thanksUnavailable: "Nous prévenons le voyageur que vous n’avez pas de disponibilité pour cette demande.",
    recorded: "Votre réponse", recordedYes: "Oui, nous pouvons le recevoir", recordedNo: "Pas de disponibilité",
    replyScope: "Votre réponse ne confirme aucune réservation et ne prouve pas que vous êtes propriétaire de l’établissement. VakayGo n’a prélevé aucun paiement pour cette demande.",
    claimHeading: "Gérez votre fiche",
    claim: "Revendiquer votre fiche est gratuit. Si cette option est proposée, utilisez votre adresse e-mail professionnelle pour vérifier que l’établissement vous appartient. Après vérification, vous fixez vos tarifs et vos dates de disponibilité.",
    createAccount: "Créer un compte professionnel",
    signIn: "Déjà un compte ? Se connecter par e-mail",
    signedIn: "Déjà connecté ? Vérifier cette fiche",
    expiredHeading: "Ce lien n’est plus actif",
    expired: "La demande est passée ou a été clôturée. Vous n’avez rien d’autre à faire.",
    findBusiness: "Trouver mon établissement",
    busyHeading: "Réessayez dans un instant",
    busy: "Nous n’avons pas pu charger cette demande pour le moment.",
  },
};

function esc(value: unknown): string {
  return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function shell(language: InvitationLanguage, title: string, body: string): string {
  return `<!DOCTYPE html>
<html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${esc(title)} | VakayGo</title></head>
<body style="margin:0;padding:32px 16px;background:#FEFCF7;font-family:'Helvetica Neue',Arial,sans-serif;color:#1C2333">
  <div style="max-width:520px;margin:0 auto;background:#FFFFFF;border:1px solid #EDE5D5;border-radius:20px;padding:28px 24px;box-shadow:0 2px 12px rgba(28,35,51,0.06)">
    <div style="font-size:22px;font-weight:bold;margin-bottom:16px">Vakay<span style="color:#C8912E">Go</span></div>
    ${body}
  </div>
</body></html>`;
}

const P = "font-size:15px;line-height:1.6;color:#4A4F73;margin:0 0 16px";
const FIELD = "display:block;width:100%;box-sizing:border-box;border:1px solid #D9D2C3;border-radius:10px;padding:10px 12px;font:inherit;font-size:15px;color:#1C2333;background:#FFFFFF";

export type AnswerPageInquiry = {
  listingId: string; listingTitle: string; islandSlug: string;
  startDate: string | null; endDate: string | null; partySize: number | null;
};

function facts(copy: PageCopy, inquiry: AnswerPageInquiry): string {
  const when = inquiryWhenText(inquiry) ?? copy.flexible;
  const party = Number.isInteger(inquiry.partySize) && (inquiry.partySize as number) >= 1 ? String(inquiry.partySize) : "—";
  return `<table style="width:100%;font-size:15px;color:#4A4F73;background:#F5EDD8;border-radius:12px;padding:12px 14px;margin:0 0 16px">
      <tr><td style="font-weight:600;color:#1C2333;padding:3px 0">${esc(copy.dates)}</td><td style="text-align:right">${esc(when)}</td></tr>
      <tr><td style="font-weight:600;color:#1C2333;padding:3px 0">${esc(copy.party)}</td><td style="text-align:right">${esc(party)}</td></tr>
    </table>`;
}

/** The form. `error` re-renders it with what was typed, so nothing is lost on a validation failure. */
export function renderAnswerForm(input: { token: string; inquiry: AnswerPageInquiry; error?: "answer" | "details" | "contact"; entered?: Partial<Record<"answer" | "details" | "contact", string>> }): string {
  const language = invitationLanguage(input.inquiry.islandSlug);
  const copy = PAGE_COPY[language];
  const title = tidyBusinessName(input.inquiry.listingTitle);
  const entered = input.entered ?? {};
  const radio = (value: "available" | "unavailable", label: string) =>
    `<label style="display:block;border:1px solid #D9D2C3;border-radius:12px;padding:12px 14px;margin:0 0 10px;font-size:16px;font-weight:600;cursor:pointer"><input type="radio" name="answer" value="${value}" required${entered.answer === value ? " checked" : ""} style="margin-right:10px">${esc(label)}</label>`;
  return shell(language, copy.heading(title), `<p style="color:#C8912E;font-size:13px;font-weight:600;margin:0 0 6px;text-transform:uppercase;letter-spacing:.04em">${esc(copy.eyebrow)}</p>
    <h1 style="font-size:21px;line-height:1.3;margin:0 0 12px">${esc(copy.heading(title))}</h1>
    <p style="${P}">${esc(copy.asked(title))}</p>
    ${facts(copy, input.inquiry)}
    <p style="${P}">${esc(copy.privacy)}</p>${input.error ? `
    <p role="alert" style="font-size:15px;line-height:1.5;color:#8A1C1C;background:#FBEAEA;border-radius:10px;padding:10px 12px;margin:0 0 16px">${esc(copy.errors[input.error])}</p>` : ""}
    <form method="post" action="/answer/${esc(input.token)}" style="margin:0">
      ${radio("available", copy.yes)}
      ${radio("unavailable", copy.no)}
      <label style="display:block;font-size:14px;font-weight:600;margin:16px 0 6px" for="details">${esc(copy.detailsLabel)}</label>
      <textarea id="details" name="details" rows="4" maxlength="${ANSWER_DETAILS_MAX}" style="${FIELD}">${esc(entered.details ?? "")}</textarea>
      <p style="font-size:12px;color:#9A9DB0;margin:4px 0 0">${esc(copy.detailsHint)}</p>
      <label style="display:block;font-size:14px;font-weight:600;margin:16px 0 6px" for="contact">${esc(copy.contactLabel)}</label>
      <input id="contact" name="contact" type="text" maxlength="${ANSWER_CONTACT_MAX}" autocomplete="off" value="${esc(entered.contact ?? "")}" style="${FIELD}">
      <p style="font-size:12px;color:#9A9DB0;margin:4px 0 0">${esc(copy.contactHint)}</p>
      <div style="position:absolute;left:-9999px" aria-hidden="true"><label>Website<input type="text" name="website" tabindex="-1" autocomplete="off"></label></div>
      <button type="submit" style="display:block;width:100%;margin:20px 0 0;background:#1A6B6A;color:#FFFFFF;border:0;padding:14px 20px;border-radius:12px;font-size:16px;font-weight:600;cursor:pointer">${esc(copy.submit)}</button>
    </form>
    <p style="font-size:12px;line-height:1.5;color:#9A9DB0;margin:16px 0 0">${esc(copy.notReservation)}</p>`);
}

const PRIMARY_LINK = "display:block;text-align:center;background:#1C2333;color:#FFFFFF;text-decoration:none;padding:12px 16px;border-radius:10px;font-size:15px;font-weight:600;line-height:1.4";
const SECONDARY_LINK = "display:block;text-align:center;color:#1A6B6A;padding:12px 0;font-size:15px;font-weight:600;line-height:1.4";

/** Only the public listing ID continues to account setup. The reply never verifies ownership. */
function claimOptions(copy: PageCopy, listingId: string): string {
  const claimPath = claimListingPath(listingId);
  if (!claimPath) return "";
  return `<section style="border-top:1px solid #EDE5D5;padding-top:16px">
    <h2 style="font-size:18px;margin:0 0 8px">${esc(copy.claimHeading)}</h2>
    <p style="${P}">${esc(copy.claim)}</p>
    <a href="https://vakaygo.com${esc(claimStartHref(listingId, false))}" rel="noreferrer" style="${PRIMARY_LINK}">${esc(copy.createAccount)}</a>
    <a href="https://vakaygo.com${esc(signInHref(listingId, { method: "email" }))}" rel="noreferrer" style="${SECONDARY_LINK}">${esc(copy.signIn)}</a>
    <a href="https://vakaygo.com${esc(claimPath)}" rel="noreferrer" style="${SECONDARY_LINK}">${esc(copy.signedIn)}</a>
  </section>`;
}

/** Shown after the first submit and on every later visit. */
export function renderAnswerRecorded(input: { inquiry: AnswerPageInquiry; answer: BusinessAnswer; deliveryPending?: boolean }): string {
  const language = invitationLanguage(input.inquiry.islandSlug);
  const copy = PAGE_COPY[language];
  const available = input.answer.answer === "available";
  const heading = input.deliveryPending ? copy.savedHeading : copy.thanksHeading;
  return shell(language, heading, `<h1 style="font-size:21px;line-height:1.3;margin:0 0 12px">${esc(heading)}</h1>
    ${input.deliveryPending ? "" : `<p style="${P}">${esc(available ? copy.thanksAvailable : copy.thanksUnavailable)}</p>`}
    ${facts(copy, input.inquiry)}
    <div style="border:1px solid #EDE5D5;border-radius:12px;padding:12px 14px;margin:0 0 16px">
      <p style="font-size:13px;font-weight:600;color:#1C2333;margin:0 0 4px">${esc(copy.recorded)}</p>
      <p style="font-size:15px;line-height:1.5;color:#4A4F73;margin:0;white-space:pre-wrap">${esc(available ? copy.recordedYes : copy.recordedNo)}${input.answer.details ? `\n${esc(input.answer.details)}` : ""}${input.answer.contact ? `\n${esc(input.answer.contact)}` : ""}</p>
    </div>
    <p style="${P};font-size:14px">${esc(copy.replyScope)}</p>
    ${claimOptions(copy, input.inquiry.listingId)}`);
}

/** An unknown, expired or closed link. The same page for all three, so a link cannot be probed. */
export function renderAnswerExpired(language: InvitationLanguage = "en"): string {
  const copy = PAGE_COPY[language];
  return shell(language, copy.expiredHeading, `<h1 style="font-size:21px;line-height:1.3;margin:0 0 12px">${esc(copy.expiredHeading)}</h1>
    <p style="${P}">${esc(copy.expired)}</p>
    <a href="https://vakaygo.com/for-businesses#find-listing" rel="noreferrer" style="${PRIMARY_LINK}">${esc(copy.findBusiness)}</a>`);
}

export function renderAnswerUnavailable(): string {
  const copy = PAGE_COPY.en;
  return shell("en", copy.busyHeading, `<h1 style="font-size:21px;line-height:1.3;margin:0 0 12px">${esc(copy.busyHeading)}</h1>
    <p style="${P}">${esc(copy.busy)}</p>`);
}
