import { PRICE_UNITS_BY_TYPE, priceUnitsForType, type BookablePriceUnit } from "@/lib/listing-price-units";

export type ServiceFields = { priceAmount?: number; priceUnit?: string; maxGuests?: number };

const units: Record<string, BookablePriceUnit> = {
  night: "night", noche: "night", nuit: "night",
  person: "person", guest: "person", passenger: "person", pax: "person", persona: "person", pasajero: "person", personne: "person", passager: "person",
  trip: "trip", viaje: "trip", trayecto: "trip", trajet: "trip",
  vehicle: "vehicle", car: "vehicle", van: "vehicle", vehiculo: "vehicle", vehicule: "vehicle",
  group: "group", grupo: "group", groupe: "group",
  hour: "hour", hora: "hour", heure: "hour", day: "day", dia: "day", jour: "day",
  session: "session", sesion: "session", seance: "session",
  meal: "meal", comida: "meal", repas: "meal", event: "event", evento: "event", evenement: "event",
  ticket: "ticket", boleto: "ticket", billet: "ticket",
};
const transfer = /^(?:(?:airport )?transfer|traslado|transfert)$/;
const symbols: Record<string, string> = { usd: "$", eur: "€", gbp: "£" };
const calendar = [
  /\b(?:sun|mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?)(?:day)?s?\b/,
  /\b(?:calendar|schedule|hours?|days?|daily|open|closed?|closures?|availability|available|unavailable|week\w*|dates?|holidays?|blackouts?)\b/,
  /\b(?:lunes|martes|miercoles|jueves|viernes|sabados?|domingos?|cerrad\w*|abiert\w*|dias?|horas?|disponib\w*)\b/,
  /\b(?:lundis?|mardis?|mercredis?|jeudis?|vendredis?|samedis?|dimanches?|ferme\w*|ouvert\w*|jours?|heures?)\b/,
  /\b(?:january|february|march|april|june|july|august|september|october|november|december)\b|\bmay \d/,
  /\d{1,2}(?::\d\d|\s*(?:am|pm)\b|[-/]\d{1,2}\b)/,
];
const conditional = /\b(?:from|starting|as low as|under|over|less|above|below|between|starts|about|around|approximately|approx|usually|normally|was|previously|instead|depending|depends|varies|variable|varying|season\w*|if|unless|or|only|min(?:imum)?|at least|more than|less than|not|never|cannot|can'?t|no|sin|desde|aproximadamente|menos de|mas de|moins de|plus de|entre|hasta un minimo|minimo|aprox\w*|selon|partir|environ|ou|pas)\b|[~+%<>?±≈]/;
const daily = /\b(?:daily|weekly|hourly|nightly|each day|(?:per|por|par|a) (?:day|hour|week|dia|hora|jour|heure)|diari\w*|quotidien\w*)\b/;
const words = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const count = `(?:[1-9][0-9]{0,4}|${words.join("|")})`;
const people = "(?:passengers?|guests?|people|persons?|seats?|pax|pasajeros?|personas?|huespedes?|passagers?|personnes?|voyageurs?)";
const limit = "(?:up to|maximum of|max(?:imum)?|carry|carries|accommodate|fit|hasta|maximo de|jusqu'a|au maximum)";
const label = "(?:max(?:imum)? guests|max(?:imum)? passengers|capacity|group size limit|sleeps|seats|capacidad|capacite)";
const group = new RegExp(
  `\\b(?:${limit}:? (${count}) ${people}|${label}(?: of| de)? *[:=]? *(${count})(?: ${people})?|(${count}) ${people} max(?:imum|imo)?)\\b`, "g",
);

function groupSize(text: string, type: string) {
  const matches = [...text.matchAll(group)];
  if (matches.length !== 1) return;
  const [match] = matches;
  const value = match[1] ?? match[2] ?? match[3];
  const size = Number(value) || words.indexOf(value) + 1;
  const before = text.slice(0, match.index);
  const after = text.slice(match.index + match[0].length);
  if (size > (type === "transfer" ? 7 : 10_000)) return;
  const clause = (before.split(/[.,;!]/).at(-1) ?? "") + match[0] + after.split(/[.,;!]/)[0];
  if (daily.test(clause) || conditional.test(clause) || /^\s*[,;]\s*(?:per day|per hour|daily)\b/.test(after)) return;
  if (/(?:\d[.,/]|(?:don'?t|doesn'?t|per group of|[-–—])\s*)$/.test(before)) return;
  if (!/^(?:$|[!;,.](?!\d)| (?:and|et|y|per booking|per trip|per group|por reserva|par groupe)\b)/.test(after)) return;
  const remainder = before.trimEnd() + ", " + after;
  if (new RegExp(`\\b${count} ${people}\\b`).test(remainder)) return;
  return { size, remainder };
}

// A second number can mean another price, a date restriction or an extra fee.
// After removing a separately grounded group size, require one literal amount.
function rate(text: string, currency: string, type: string): ServiceFields {
  if (!/^[a-z]{3}$/.test(currency) || conditional.test(text) ||
      /\b(?:deposit|fees?|extra|discount|surcharge|additional|child\w*|adults?|starting|up to|hasta|supplement|descuento|acompte)\b/.test(text)) return {};
  const [number, other] = text.matchAll(/\d+(?:[.,]\d+)*/g);
  if (!number || other || !/^[1-9]\d{0,7}(?:[.,]\d{1,2})?$/.test(number[0])) return {};
  const priceAmount = Number(number[0].replace(",", "."));
  if (priceAmount > 99_999_999) return {};

  const rawBefore = text.slice(0, number.index);
  const before = rawBefore.trimEnd();
  const after = text.slice(number.index + number[0].length).trimStart();
  const prefix = /(?:^|[\s:,(])([a-z]{3}|\p{Sc})$/u.exec(before)?.[1];
  const suffix = /^([a-z]{3}\b|\p{Sc})/u.exec(after)?.[1];
  const matches = (token?: string) => token !== undefined && (token === currency || token === symbols[currency]);
  if (matches(prefix) === matches(suffix)) return {};
  const left = matches(prefix) ? before.slice(0, -prefix!.length).trimEnd() : before;
  const right = matches(suffix) ? after.slice(suffix!.length).trimStart() : after;
  if (/[-–—/−]$/.test(left) || !matches(prefix) && /[.,]$/.test(rawBefore)) return {};
  if (/\b(?:don'?t|doesn'?t|won'?t|isn'?t|wasn'?t)\b/.test(left)) return {};
  // A dollar sign is accepted for USD only. Reject other currency labels left in the text.
  if (/\p{Sc}|\b(?:usd|cad|eur|gbp|aud|nzd|xcd|bbd|jmd|ttd|dop|mxn|cop|crc|bzd|bsd|kyd|ang|awg|thb|vnd|idr|sgd|hkd|fjd|ec|ca|us|rd|bz|bds|cdn|nz|au|jam|j|australian|canadian|jamaican|barbadian|caribbean|dollars?|euros?|pesos?)\b/u.test(left + " " + right)) return {};
  // A day-specific quote is not a year-round base rate. Keep independent closure notices.
  for (const clause of (left + ", " + right).split(/[.,;!]/)) {
    if (calendar.some(cue => cue.test(clause)) &&
        !/\b(?:closed?|open|operate|available|unavailable|cerrad\w*|abiert\w*|ferme\w*|ouvert\w*)\b/.test(clause) &&
        !/^\s*(?:per|por|par|\/)\s*(?:day|hour|dia|hora|jour|heure)\s*$/.test(clause)) return {};
  }

  const basis = /^(?:\/\s*|(?:per|par|por) )(airport transfer|[a-z]+)\b/.exec(right);
  const tail = right.slice(basis?.[0].length ?? 0);
  if (!/^(?:$|[.!;,]| (?:and|et|y)\b)/.test(tail) || /\/|\b(?:per|por|par)\b/.test(left + " " + tail)) return {};
  if (!basis) return { priceAmount };
  const word = basis[1];
  const priceUnit = type === "transfer" && transfer.test(word) ? "trip" : units[word];
  if (!priceUnitsForType(type).includes(priceUnit)) return {};
  return { priceAmount, priceUnit };
}

export function serviceFacts(description: string, currency: string, listingType: string): {
  draft: ServiceFields; calendarMentioned: boolean;
} {
  const text = description.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/’/g, "'").replace(/\s+/g, " ").trim();
  const calendarMentioned = calendar.some(cue => cue.test(text));
  if (!Object.hasOwn(PRICE_UNITS_BY_TYPE, listingType)) return { draft: {}, calendarMentioned };
  const capacity = groupSize(text, listingType);
  const draft = rate(capacity?.remainder ?? text, currency.trim().toLowerCase(), listingType);
  if (capacity) draft.maxGuests = capacity.size;
  return { draft, calendarMentioned };
}
