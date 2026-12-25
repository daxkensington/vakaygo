import { recordValue, textList, textValue } from "@/lib/value-guards";

/**
 * Turns one Google Places result into a directory listing. Every sentence comes
 * from what Google returned: no invented price, offer, amenity or praise, and
 * the page says plainly that the business has not joined VakayGo.
 */

export type ImportType = "stay" | "tour" | "dining" | "excursion" | "spa" | "transport" | "transfer";
const IMPORT_TYPES: readonly string[] = ["stay", "tour", "dining", "excursion", "spa", "transport", "transfer"];
export const isImportType = (value: string): value is ImportType => IMPORT_TYPES.includes(value);

/** Fields asked for in one lookup. Contact and rating fields use the smaller 1,000 a month allowance. */
export const IMPORT_FIELDS = "name,formatted_address,address_component,geometry/location,business_status,url,type,photo,website,formatted_phone_number,international_phone_number,opening_hours,editorial_summary,rating,user_ratings_total";

export type ImportedListing = {
  title: string; slug: string; headline: string; description: string; address: string | null;
  latitude: string; longitude: string; parish: string | null; avgRating: string; reviewCount: number;
  photoReference: string; typeData: Record<string, unknown>;
};
export type SkipReason = "not_open" | "no_photo" | "no_contact" | "incomplete";

/**
 * Some businesses write their Google name in decorative letters (bold, script, wide).
 * They read as text but cannot be searched, and they vanish from the page address.
 */
export function plainLetters(name: string): string {
  return name.replace(/[\u{1D400}-\u{1D7FF}\uFF01-\uFF5E\u24B6-\u24E9\u2102\u210A-\u2113\u2115\u2119-\u211D\u2124\u2128\u212C\u212D\u212F-\u2131\u2133\u2134]+/gu, (run) => run.normalize("NFKC"));
}

export function importSlug(name: string): string {
  return name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 120).replace(/-+$/, "");
}

export function businessKind(type: ImportType, name: string, googleTypes: readonly string[]): string {
  const has = (value: string) => googleTypes.includes(value);
  const n = name.toLowerCase();
  if (type === "dining") return has("restaurant") ? "restaurant" : has("bakery") ? "bakery" : has("cafe") ? "café" : has("bar") ? "bar" : "place to eat";
  if (type === "stay") return /villa|apartment|condo/.test(n) ? "holiday rental" : "place to stay";
  if (type === "spa") return "spa and massage business";
  if (type === "transport") return "vehicle rental business";
  if (type === "transfer") return "taxi and transfer business";
  if (has("museum")) return "museum";
  if (has("art_gallery")) return "art gallery";
  if (type === "tour") return has("park") ? "park or outdoor attraction" : has("travel_agency") ? "tour operator" : "visitor attraction";
  if (/\bdiv(e|er|ers|ing)\b|plong|duik|scuba|buceo/.test(n)) return "diving operator";
  if (/horse|stable|pon(y|ies)\b|ranch|equest|caballo|riding/.test(n)) return "horse riding operator";
  if (/fish|pesca/.test(n)) return "fishing charter operator";
  if (/boat|yacht|sail|charter|cruise|catamar|kayak|jet ?ski|water ?sport/.test(n)) return "boat and water activity operator";
  return "activity operator";
}

function component(result: Record<string, unknown>, ...types: string[]): string | null {
  const parts = Array.isArray(result.address_components) ? result.address_components.map(recordValue) : [];
  for (const type of types) {
    const name = textValue(parts.find((part) => textList(part.types)?.includes(type))?.long_name);
    if (name) return name;
  }
  return null;
}

/** Google sometimes returns a road ("rd"), a stray word or a local-script name as the town. Better no town than a wrong one. */
export function usableTown(town: string | null): string | null {
  return town && /^\p{Lu}[\p{Script=Latin}\p{M}\s'’./-]{2,39}$/u.test(town) && !/ (rd|street|st|avenue|ave|highway|hwy)\.?$/i.test(town) ? town : null;
}

export function buildImportedListing(input: { type: ImportType; placeId: string; island: string; result: unknown; now: Date }): { listing: ImportedListing } | { skip: SkipReason } {
  const result = recordValue(input.result);
  if (textValue(result.business_status) !== "OPERATIONAL") return { skip: "not_open" };
  const title = plainLetters(textValue(result.name) ?? "").trim().slice(0, 250);
  const slug = importSlug(title);
  const location = recordValue(recordValue(result.geometry).location);
  // One character means the rest of the name was in another script: no usable page address.
  if (slug.length < 2 || typeof location.lat !== "number" || typeof location.lng !== "number") return { skip: "incomplete" };
  const website = textValue(result.website);
  const phone = textValue(result.international_phone_number) ?? textValue(result.formatted_phone_number);
  if (!website && !phone) return { skip: "no_contact" };
  const photo = (Array.isArray(result.photos) ? result.photos.map(recordValue) : [])
    .find((p) => textValue(p.photo_reference) && typeof p.width === "number" && p.width >= 700);
  if (!photo) return { skip: "no_photo" };

  const googleTypes = textList(result.types) ?? [];
  const kind = businessKind(input.type, title, googleTypes);
  const town = usableTown(component(result, "locality", "postal_town", "sublocality", "administrative_area_level_3"));
  const where = town && !input.island.toLowerCase().includes(town.toLowerCase()) ? `${town}, ${input.island}` : input.island;
  const address = textValue(result.formatted_address) ?? null;
  const summary = textValue(recordValue(result.editorial_summary).overview)?.trim();
  const description = [
    `${title} is ${/^[aeiou]/i.test(kind) ? "an" : "a"} ${kind} in ${where}.`,
    summary && summary.replace(/([^.!?])$/, "$1."),
    address && `You will find it at ${address.replace(/\.$/, "")}.`,
    "This business has not joined VakayGo yet, so please check opening hours, prices and availability with it directly before you go.",
  ].filter(Boolean).join(" ");
  const checkedAt = input.now.toISOString();

  return { listing: {
    title, slug, description, address,
    headline: `${kind[0].toUpperCase()}${kind.slice(1)} in ${where}`.slice(0, 500),
    latitude: String(location.lat), longitude: String(location.lng),
    parish: town?.slice(0, 128) ?? null,
    avgRating: (typeof result.rating === "number" ? result.rating : 0).toFixed(2),
    reviewCount: typeof result.user_ratings_total === "number" ? result.user_ratings_total : 0,
    photoReference: String(photo.photo_reference),
    typeData: {
      source: "google-places", unclaimed: true, googlePlaceId: input.placeId, googleTypes,
      googleMapsUrl: textValue(result.url), phone, website, hours: textList(recordValue(result.opening_hours).weekday_text),
      businessStatus: "OPERATIONAL", businessStatusCheckedAt: checkedAt, importBatch: "daily",
    },
  } };
}

/**
 * The limit is Google's 1,000 free contact lookups and 1,000 free photos a
 * month for the whole billing account. The weekly enrichment job uses about 250
 * of the first, so 700 leaves both free. One lookup and one photo per business.
 */
export const IMPORTS_PER_MONTH = 700;
export const IMPORTS_PER_RUN = 24;
