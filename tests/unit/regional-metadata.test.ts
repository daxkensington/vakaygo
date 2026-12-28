import { expect, it, vi } from "vitest";
import { metadata as phuket } from "@/app/(marketing)/for-businesses/phuket/page";
import { generateMetadata } from "@/app/(marketing)/for-businesses/southeast-asia/page";
import { regionalMarkets, regionalSlugs } from "@/lib/regional-registration";

vi.mock("@/components/layout/header", () => ({ Header: () => null }));
vi.mock("@/components/layout/footer", () => ({ Footer: () => null }));
vi.mock("@/app/(marketing)/for-businesses/phuket/phuket-pilot", () => ({ PhuketPilot: () => null }));
vi.mock("@/app/(marketing)/for-businesses/southeast-asia/registration", () => ({ Registration: () => null }));
vi.mock("@/app/(marketing)/for-businesses/southeast-asia/regional-guide", () => ({ RegionalGuide: () => null }));

const canonical = "https://vakaygo.com/for-businesses/southeast-asia";
it.each([
  ["bali", "id", "Bali", "id_ID"], ["bangkok", "th", "กรุงเทพฯ", "th_TH"],
  ["koh-samui", "th", "เกาะสมุย", "th_TH"], ["da-nang", "vi", "Đà Nẵng", "vi_VN"],
  ["krabi", "en", "Krabi", "en_US"], ["krabi", "th", "กระบี่", "th_TH"],
  ["thailand", "th", "ประเทศไทย", "th_TH"], ["vietnam", "vi", "Việt Nam", "vi_VN"],
  ["indonesia-west", "id", "Indonesia Barat (WIB)", "id_ID"],
  ["indonesia-central", "id", "Indonesia Tengah (WITA)", "id_ID"],
  ["indonesia-east", "id", "Indonesia Timur (WIT)", "id_ID"],
  ["brunei", "en", "Brunei", "en_US"], ["cambodia", "en", "Cambodia", "en_US"],
  ["laos", "en", "Laos", "en_US"], ["malaysia", "en", "Malaysia", "en_US"],
  ["myanmar", "en", "Myanmar", "en_US"], ["philippines", "en", "Philippines", "en_US"],
  ["singapore", "en", "Singapore", "en_US"], ["timor-leste", "en", "Timor-Leste", "en_US"],
])("gives %s a localized private registration preview", async (market, lang, place, locale) => {
  const meta = await generateMetadata({ searchParams: Promise.resolve({
    market, lang, via: "partner", email: "sensitive", service: "private-content",
  }) });
  const url = canonical + "?market=" + market + "&lang=" + lang;
  expect(meta.alternates?.canonical).toBe(canonical);
  expect(meta.openGraph).toMatchObject({ title: expect.stringContaining(place), locale, url });
  expect(meta.twitter).toMatchObject({ title: meta.openGraph?.title, description: meta.description, card: "summary" });
  expect(JSON.stringify(meta)).not.toMatch(/partner|sensitive|private-content|Caribbean/);
});

it.each(regionalSlugs)("defaults %s to English, including when another market's language was requested", async market => {
  const { name, language } = regionalMarkets[market];
  for (const lang of [undefined, language === "th" ? "id" : "th"]) {
    const meta = await generateMetadata({ searchParams: Promise.resolve({ market, lang, via: "referral" }) });
    expect(meta.openGraph).toMatchObject({
      url: `${canonical}?market=${market}&lang=en`, locale: "en_US", title: expect.stringContaining(name),
    });
    expect(meta.alternates?.canonical).toBe(canonical);
    expect(JSON.stringify(meta)).not.toContain("referral");
  }
});

it.each([undefined, "", "private", "phuket", "indonesia", "constructor"])("uses the regional picker preview for market %s", async market => {
  const meta = await generateMetadata({ searchParams: Promise.resolve({ market, lang: "th", via: "partner" }) });
  expect(meta.openGraph).toMatchObject({ url: canonical, locale: "en_US", title: expect.stringContaining("Southeast Asia") });
  expect(meta.alternates?.canonical).toBe(canonical);
  expect(JSON.stringify(meta)).not.toMatch(/\?market=|\?lang=|partner|Krabi|Caribbean/);
});

it("keeps the separate Phuket pilot preview", () => {
  expect(phuket.openGraph?.url).toBe("https://vakaygo.com/for-businesses/phuket");
  expect(phuket.twitter?.title).toBe(phuket.openGraph?.title);
  expect(phuket.description).toContain("before launch");
});
