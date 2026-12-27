// Private intake only. These markets do not participate in the listing campaign.
export const regionalSlugs = ["krabi", "koh-samui", "bangkok", "bali", "da-nang"] as const;
export type RegionalMarket = typeof regionalSlugs[number];
export type RegionalLanguage = "en" | "th" | "id" | "vi";
export type RegionalSource = "direct" | "partner" | "referral";
export const regionalMarkets = {
  krabi: { name: "Krabi", currency: "THB", timeZone: "Asia/Bangkok", language: "th" },
  "koh-samui": { name: "Koh Samui", currency: "THB", timeZone: "Asia/Bangkok", language: "th" },
  bangkok: { name: "Bangkok", currency: "THB", timeZone: "Asia/Bangkok", language: "th" },
  bali: { name: "Bali", currency: "IDR", timeZone: "Asia/Makassar", language: "id" },
  "da-nang": { name: "Da Nang", currency: "VND", timeZone: "Asia/Ho_Chi_Minh", language: "vi" },
} as const satisfies Record<RegionalMarket, { name: string; currency: string; timeZone: string; language: RegionalLanguage }>;

export function isRegionalMarket(slug: unknown): slug is RegionalMarket {
  return typeof slug === "string" && Object.hasOwn(regionalMarkets, slug);
}

export function registrationLink(market: RegionalMarket, language: RegionalLanguage, source: RegionalSource) {
  const params = new URLSearchParams({ market, lang: language });
  if (source !== "direct") params.set("via", source);
  return "/for-businesses/southeast-asia?" + params;
}
