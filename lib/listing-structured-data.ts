import { isPublicAttraction } from "@/lib/listing-display";

const BASE = "https://vakaygo.com";
export function safeWebUrl(value: unknown, allowRelative = false): string | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  try { const url = new URL(value, allowRelative ? BASE : undefined); return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password ? url.href : undefined; } catch { return undefined; }
}
/** A generated illustration rather than a photo of the business (see scripts/repair/05-generated-images.mjs). */
export function isGeneratedImage(url: unknown): boolean {
  return typeof url === "string" && /(^|\/)images\/generated\//.test(url);
}
export function serializeJsonLd(value: unknown): string { return JSON.stringify(value).replace(/</g, "\\u003c"); }
export type StructuredListing = {
  title: string; slug: string; type: string; description: string | null;
  address: string | null; parish: string | null; islandSlug: string; islandName: string; islandCountry: string;
  latitude: string | null; longitude: string | null; typeData: Record<string, unknown> | null;
  images: { url: string; type?: string | null }[];
};
export function listingStructuredData(listing: StructuredListing) {
  const td = listing.typeData || {};
  const url = BASE + "/" + listing.islandSlug + "/" + listing.slug;
  const publicAttraction = isPublicAttraction(td);
  const entityId = url + (publicAttraction ? "#place" : "#business");
  // An event without a verified schedule is not an Event rich result;
  // imported ratings and unverified offers are omitted.
  const types: Record<string, string> = { stay: "LodgingBusiness", dining: "Restaurant", spa: "HealthAndBeautyBusiness" };
  const entity: Record<string, unknown> = {
    "@type": publicAttraction ? "TouristAttraction" : types[listing.type] || "LocalBusiness", "@id": entityId,
    name: listing.title, url, description: listing.description || undefined,
    address: { "@type": "PostalAddress", streetAddress: listing.address || undefined,
      addressLocality: listing.parish || listing.islandName, addressCountry: listing.islandCountry },
    // Generated illustrations (/images/generated/) do not depict the business, so they never reach Google.
    image: listing.images.filter(img => img.type !== "video" && !isGeneratedImage(img.url)).map(img => safeWebUrl(img.url, true)).filter(Boolean),
  };
  const lat = listing.latitude === null ? NaN : Number(listing.latitude);
  const lng = listing.longitude === null ? NaN : Number(listing.longitude);
  if (Number.isFinite(lat) && Math.abs(lat) <= 90 && Number.isFinite(lng) && Math.abs(lng) <= 180) {
    entity.geo = { "@type": "GeoCoordinates", latitude: lat, longitude: lng };
  }
  if (listing.type === "dining" && typeof td.cuisineType === "string") entity.servesCuisine = td.cuisineType;
  return { "@context": "https://schema.org", "@graph": [entity, {
    "@type": "WebPage", "@id": url + "#webpage", url, name: listing.title + " in " + listing.islandName,
    mainEntity: { "@id": entityId }, isPartOf: { "@id": BASE + "/#website" },
  }] };
}
