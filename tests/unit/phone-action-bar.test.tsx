import { readFileSync } from "node:fs";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PhoneActionBar } from "@/components/listings/phone-action-bar";

let root: Root;
let container: HTMLDivElement;
let report: (entries: { isIntersecting: boolean }[]) => void;

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback: typeof report) { report = callback; }
    observe() {}
    disconnect() {}
  });
  document.body.innerHTML = '<div id="app"></div><section id="booking"></section>';
  container = document.getElementById("app") as HTMLDivElement;
  root = createRoot(container);
});
afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ""; });

const bar = () => container.querySelector('[data-testid="phone-action-bar"]');

it("links to the form and steps aside while the form is on screen", async () => {
  await act(async () => root.render(<PhoneActionBar targetId="booking" label="Check dates" note="From $80 / person" listingId="l1" />));
  expect(bar()?.querySelector("a")?.getAttribute("href")).toBe("#booking");
  expect(bar()?.textContent).toContain("From $80 / person");
  await act(async () => report([{ isIntersecting: true }]));
  expect(bar()).toBeNull();
  await act(async () => report([{ isIntersecting: false }]));
  expect(bar()).not.toBeNull();
  await act(async () => root.unmount());
});

it("takes the planner announcement's place on phones, only while it is on the page", async () => {
  await act(async () => root.render(<PhoneActionBar targetId="booking" label="Check dates" note="" listingId="l1" />));
  expect(document.documentElement.dataset.phoneAction).toBe("1");
  await act(async () => root.unmount());
  expect(document.documentElement.dataset.phoneAction).toBeUndefined();
  expect(readFileSync("app/globals.css", "utf8")).toContain("html[data-phone-action] .planner-promo");
  expect(readFileSync("components/layout/promo-banner.tsx", "utf8")).toContain("planner-promo");
});

it("points only at sections the listing page has", () => {
  const page = readFileSync("app/(platform)/[island]/[slug]/listing-detail-client.tsx", "utf8");
  const targets = [...page.matchAll(/targetId: "([^"]+)"/g)].map((match) => match[1]);
  expect(targets).toEqual(["booking", "listing-inquiry-mobile", "contact-operator"]);
  for (const target of targets) expect(page).toMatch(new RegExp(`(id|sectionId)="${target}"`));
});
