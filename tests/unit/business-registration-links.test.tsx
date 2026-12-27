import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ForBusinessesPage from "@/app/(marketing)/for-businesses/page";

vi.mock("next/link", () => ({
  default: ({ href, lang, hrefLang, children }: React.ComponentProps<"a">) =>
    React.createElement("a", { href, lang, hrefLang }, children),
}));
vi.mock("@/components/layout/header", () => ({ Header: () => null }));
vi.mock("@/components/layout/footer", () => ({ Footer: () => null }));
vi.mock("@/components/business/claim-finder", () => ({ ClaimFinder: () => <div id="find-listing" /> }));
vi.mock("@/components/operator/operator-guide", () => ({ OperatorGuide: () => null }));

beforeEach(() => { vi.stubGlobal("React", React); });
afterEach(() => { vi.unstubAllGlobals(); });

async function page(via?: string | string[]) {
  const searchParams = Promise.resolve({ via, market: "unlisted", lang: "vi", email: "private@example.invalid" });
  const container = document.createElement("div");
  container.innerHTML = renderToStaticMarkup(await ForBusinessesPage({ searchParams }));
  return container;
}

it.each(["partner", "referral"])("keeps %s on both pilots and their separate local-language links only", async source => {
  const container = await page(source);
  const links = [...container.querySelectorAll<HTMLAnchorElement>('a[href^="/for-businesses/"]')];
  expect(links).toHaveLength(8);
  expect(links.filter(link => !link.lang).map(link => link.getAttribute("href"))).toEqual([
    "/for-businesses/phuket?via=" + source, "/for-businesses/southeast-asia?via=" + source,
  ]);
  const localized = links.filter(link => link.lang);
  expect(localized.map(link => link.getAttribute("href"))).toEqual([
    "/for-businesses/phuket?lang=th&via=" + source,
    "/for-businesses/southeast-asia?market=krabi&lang=th&via=" + source,
    "/for-businesses/southeast-asia?market=koh-samui&lang=th&via=" + source,
    "/for-businesses/southeast-asia?market=bangkok&lang=th&via=" + source,
    "/for-businesses/southeast-asia?market=bali&lang=id&via=" + source,
    "/for-businesses/southeast-asia?market=da-nang&lang=vi&via=" + source,
  ]);
  for (const link of localized) {
    expect(link.getAttribute("hreflang")).toBe(link.lang);
    expect(link.lang).toBe(new URL(link.href).searchParams.get("lang"));
    expect(link.textContent?.trim()).toBeTruthy();
    expect(link.parentElement?.closest("a")).toBeNull();
  }
  expect(container.textContent).toContain("Private registration before launch");
  expect(container.querySelector("#find-listing")).not.toBeNull();
  expect(container.querySelector('a[href="#find-listing"]')).not.toBeNull();
  expect(container.querySelector('a[href="/contact"]')).not.toBeNull();
  expect(container.innerHTML).not.toMatch(/unlisted|private@example|email=/);
});

it.each([
  { via: undefined }, { via: "REFERRAL" }, { via: "partner&email=other" }, { via: ["partner", "referral"] },
])("treats missing, unknown and duplicate sources as direct (%j)", async ({ via }) => {
  const container = await page(via);
  expect(container.querySelector('a[href="/for-businesses/phuket"]')).not.toBeNull();
  expect(container.querySelector('a[href="/for-businesses/southeast-asia"]')).not.toBeNull();
  expect(container.querySelector('a[href*="via="]')).toBeNull();
});
