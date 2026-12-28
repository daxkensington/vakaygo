import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import RegionalPage from "@/app/(marketing)/for-businesses/southeast-asia/page";
import { regionalMarkets, regionalSlugs, registrationLink } from "@/lib/regional-registration";

vi.mock("next/link", () => ({
  default: ({ href, children, lang }: React.ComponentProps<"a">) =>
    React.createElement("a", { href, lang }, children),
}));
vi.mock("@/components/layout/header", () => ({ Header: () => null }));
vi.mock("@/components/layout/footer", () => ({ Footer: () => null }));
vi.mock("@/app/(marketing)/for-businesses/southeast-asia/registration", () => ({
  Registration: ({ market, language, source }: Record<string,string>) =>
    React.createElement("form", { "data-market": market, lang: language, "data-source": source }),
}));
vi.mock("@/app/(marketing)/for-businesses/southeast-asia/regional-guide", () => ({ RegionalGuide: () => null }));

beforeEach(() => vi.stubGlobal("React", React));
afterEach(() => vi.unstubAllGlobals());

async function view(params: Record<string,string>) {
  const panel = document.createElement("div");
  panel.innerHTML = renderToStaticMarkup(await RegionalPage({ searchParams: Promise.resolve(params) }));
  return panel;
}

it.each(["direct","partner","referral"] as const)("offers all countries, areas and the separate pilot before %s consent", async via => {
  const panel = await view({ via, email: "ignored@example.invalid" });
  const links = [...panel.querySelectorAll("nav a")].map(link => link.getAttribute("href"));
  expect(links).toHaveLength(19);
  expect(links).toContain("/for-businesses/phuket?lang=en" + (via === "direct" ? "" : "&via=" + via));
  for (const slug of regionalSlugs) {
    expect(links).toContain(registrationLink(slug, "en", via));
    expect(panel.textContent).toContain(regionalMarkets[slug].country);
  }
  expect(panel.querySelector("form")).toBeNull();
  expect(panel.innerHTML).not.toContain("ignored");
});

it.each(["unknown","phuket","constructor","__proto__","indonesia"])("keeps invalid or incomplete %s choices off the consent form", async market => {
  const panel = await view({ market, via: "invalid" });
  expect(panel.querySelector("form")).toBeNull();
  expect(panel.querySelector("a[href*='via=']")).toBeNull();
});

it.each(regionalSlugs)("uses the right language and preserves referral attribution for %s", async market => {
  const { language } = regionalMarkets[market];
  const page = await view({ market, lang: language, via: "referral" });
  const form = page.querySelector("form")!;
  expect(form.dataset.market).toBe(market);
  expect(form.dataset.source).toBe("referral");
  expect(form.lang).toBe(language);
  expect(page.querySelector('a[href="/for-businesses/southeast-asia?via=referral"]')).not.toBeNull();
  const links = Array.from(page.querySelectorAll("nav a")).map(a => a.getAttribute("href"));
  expect(links).toEqual(language === "en" ? [] : [
    registrationLink(market,"en","referral"), registrationLink(market,language,"referral"),
  ]);
  const other = await view({ market, lang: "unknown", via: "other" });
  expect(other.querySelector("form")!.lang).toBe("en");
  expect(other.querySelector("form")!.dataset.source).toBe("direct");
});
