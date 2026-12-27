import { expect, it, vi } from "vitest";
import { metadata as phuket } from "@/app/(marketing)/for-businesses/phuket/page";
import { generateMetadata } from "@/app/(marketing)/for-businesses/southeast-asia/page";

vi.mock("@/components/layout/header", () => ({ Header: () => null }));
vi.mock("@/components/layout/footer", () => ({ Footer: () => null }));
vi.mock("@/app/(marketing)/for-businesses/phuket/phuket-pilot", () => ({ PhuketPilot: () => null }));
vi.mock("@/app/(marketing)/for-businesses/southeast-asia/registration", () => ({ Registration: () => null }));
vi.mock("@/app/(marketing)/for-businesses/southeast-asia/regional-guide", () => ({ RegionalGuide: () => null }));

const canonical = "https://vakaygo.com/for-businesses/southeast-asia";
it.each([
  ["bali", "id", "Bali", "id_ID"], ["bangkok", "th", "กรุงเทพฯ", "th_TH"],
  ["koh-samui", "th", "เกาะสมุย", "th_TH"], ["da-nang", "vi", "Đà Nẵng", "vi_VN"],
  ["krabi", "en", "Krabi", "en_US"],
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

it("discards unknown destinations and never inherits the traveler homepage preview", async () => {
  const meta = await generateMetadata({ searchParams: Promise.resolve({ market: "private", lang: "th" }) });
  expect(meta.openGraph).toMatchObject({ url: canonical, locale: "en_US", title: expect.stringContaining("Southeast Asia") });
  expect(phuket.openGraph?.url).toBe("https://vakaygo.com/for-businesses/phuket");
  expect(phuket.twitter?.title).toBe(phuket.openGraph?.title);
  expect(phuket.description).toContain("before launch");
});
