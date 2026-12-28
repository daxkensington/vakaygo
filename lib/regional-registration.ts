// Private setup requests only. Each market has exactly one local contact window.
// Keep the original destination identifiers stable for old consent and referral links.
export const regionalSlugs = [
  "brunei", "cambodia", "bali", "indonesia-west", "indonesia-central", "indonesia-east",
  "laos", "malaysia", "myanmar", "philippines", "singapore", "bangkok", "koh-samui",
  "krabi", "thailand", "timor-leste", "da-nang", "vietnam",
] as const;
export type RegionalMarket = typeof regionalSlugs[number];
export type RegionalLanguage = "en" | "th" | "id" | "vi";
export type RegionalSource = "direct" | "partner" | "referral";
export const regionalMarkets = {
  "brunei": { country: "Brunei", name: "Brunei", localName: "Brunei", currency: "BND", timeZone: "Asia/Brunei", language: "en" },
  "cambodia": { country: "Cambodia", name: "Cambodia", localName: "Cambodia", currency: "KHR", timeZone: "Asia/Phnom_Penh", language: "en" },
  "bali": { country: "Indonesia", name: "Bali", localName: "Bali", currency: "IDR", timeZone: "Asia/Makassar", language: "id" },
  "indonesia-west": { country: "Indonesia", name: "Western Indonesia (WIB)", localName: "Indonesia Barat (WIB)", currency: "IDR", timeZone: "Asia/Jakarta", language: "id" },
  "indonesia-central": { country: "Indonesia", name: "Central Indonesia (WITA)", localName: "Indonesia Tengah (WITA)", currency: "IDR", timeZone: "Asia/Makassar", language: "id" },
  "indonesia-east": { country: "Indonesia", name: "Eastern Indonesia (WIT)", localName: "Indonesia Timur (WIT)", currency: "IDR", timeZone: "Asia/Jayapura", language: "id" },
  "laos": { country: "Laos", name: "Laos", localName: "Laos", currency: "LAK", timeZone: "Asia/Vientiane", language: "en" },
  "malaysia": { country: "Malaysia", name: "Malaysia", localName: "Malaysia", currency: "MYR", timeZone: "Asia/Kuala_Lumpur", language: "en" },
  "myanmar": { country: "Myanmar", name: "Myanmar", localName: "Myanmar", currency: "MMK", timeZone: "Asia/Yangon", language: "en" },
  "philippines": { country: "Philippines", name: "Philippines", localName: "Philippines", currency: "PHP", timeZone: "Asia/Manila", language: "en" },
  "singapore": { country: "Singapore", name: "Singapore", localName: "Singapore", currency: "SGD", timeZone: "Asia/Singapore", language: "en" },
  "bangkok": { country: "Thailand", name: "Bangkok", localName: "กรุงเทพฯ", currency: "THB", timeZone: "Asia/Bangkok", language: "th" },
  "koh-samui": { country: "Thailand", name: "Koh Samui", localName: "เกาะสมุย", currency: "THB", timeZone: "Asia/Bangkok", language: "th" },
  "krabi": { country: "Thailand", name: "Krabi", localName: "กระบี่", currency: "THB", timeZone: "Asia/Bangkok", language: "th" },
  "thailand": { country: "Thailand", name: "Thailand", localName: "ประเทศไทย", currency: "THB", timeZone: "Asia/Bangkok", language: "th" },
  "timor-leste": { country: "Timor-Leste", name: "Timor-Leste", localName: "Timor-Leste", currency: "USD", timeZone: "Asia/Dili", language: "en" },
  "da-nang": { country: "Vietnam", name: "Da Nang", localName: "Đà Nẵng", currency: "VND", timeZone: "Asia/Ho_Chi_Minh", language: "vi" },
  "vietnam": { country: "Vietnam", name: "Vietnam", localName: "Việt Nam", currency: "VND", timeZone: "Asia/Ho_Chi_Minh", language: "vi" },
} as const satisfies Record<RegionalMarket, {
  country: string; name: string; localName: string; currency: string; timeZone: string; language: RegionalLanguage;
}>;

export const regionalCountries = [...new Set(regionalSlugs.map(slug => regionalMarkets[slug].country))];

export function isRegionalMarket(slug: unknown): slug is RegionalMarket {
  return typeof slug === "string" && Object.hasOwn(regionalMarkets, slug);
}

export function regionalPickerLink(source: RegionalSource) {
  return "/for-businesses/southeast-asia" + (source === "direct" ? "" : "?via=" + source);
}

export function registrationLink(market: RegionalMarket, language: RegionalLanguage, source: RegionalSource) {
  const params = new URLSearchParams({ market, lang: language });
  if (source !== "direct") params.set("via", source);
  return "/for-businesses/southeast-asia?" + params;
}
