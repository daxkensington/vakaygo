import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import AdminOnboardingPage from "@/app/admin/onboarding/page";
import type { OnboardingDashboard, OnboardingFollowUp } from "@/lib/admin-onboarding";

vi.mock("next/link", () => ({
  default: ({ href, children }: React.ComponentProps<"a">) => React.createElement("a", { href }, children),
}));

const pending: OnboardingFollowUp = {
  listingId: "one", title: "Sea & Sky", island: "Grenada", type: "tour", publicPath: "/grenada/sea-and-sky",
  nextParty: "team", nextAction: "Review payout profile", reviewPath: "/admin/payout-profiles", ownerPriceReview: false,
  missing: ["Payout approval"], inquiries30d: 3, interests30d: 2, lastReminderAt: "2026-12-03T16:00:00Z",
  reminders: 0, reminderLimit: 3, reminderStatus: "Waiting for review",
};
const dashboard: OnboardingDashboard = {
  asOf: "2026-12-26T13:12:00Z", bookingsEnabled: true, verifiedListings: 9, verifiedOperators: 6,
  bookablePaid: 5, bookableDining: 2, incomplete: 2,
  invites30d: { sent: 1263, delivered: 950, attributedClaims: 14 },
  paid30d: [
    { currency: "USD", bookings: 3, grossCents: 123456, platformCents: 14023 },
    { currency: "EUR", bookings: 1, grossCents: 7500, platformCents: null },
  ],
  followUps: [pending, {
    ...pending, listingId: "two", title: "Rum & Lime", type: "dining", publicPath: null, nextParty: "operator",
    nextAction: "Complete business details", reviewPath: null, missing: ["Address"], inquiries30d: 0,
    interests30d: 0, reminders: 3, reminderStatus: "Reminder limit reached",
  }],
};

let root: Root, container: HTMLDivElement;
const request = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  request.mockReset().mockImplementation(async () => Response.json(dashboard));
  vi.stubGlobal("fetch", request);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const render = () => act(async () => root.render(<AdminOnboardingPage />));
const click = (name: string) => act(async () => [...container.querySelectorAll("button")].find(b => b.textContent === name)!.click());
const rows = () => [...container.querySelectorAll("li h3")].map(node => node.textContent);

it("distinguishes current readiness, attributed claims and paid results in each currency", async () => {
  await render();
  const metrics = [...container.querySelectorAll("dl > div")].map(item => item.textContent);
  expect(metrics).toEqual(["Ready for paid bookings5", "Free table requests2", "Need follow-up2", "Accepted1,263", "Delivered950", "Verified claims14"]);
  expect(container.textContent).toContain("9 verified listings");
  expect(container.textContent).toContain("6 business accounts");
  expect(container.textContent).toContain("next 30 days");
  expect(container.textContent).toContain("Paid in the last 30 days");
  expect(container.textContent).toContain("4 paid bookings");
  const amounts = [...container.querySelectorAll("tbody tr")].map(tr => [...tr.children].map(cell => cell.textContent));
  expect(amounts).toEqual([["USD", "3", "1,234.56", "140.23"], ["EUR", "1", "75.00", "Unknown"]]);
  expect(container.querySelector("time")?.dateTime).toBe(dashboard.asOf);
  expect(container.textContent).toContain("13:12 UTC");
});

it("keeps server priority, offers review and listing links, and filters locally without writes", async () => {
  await render();
  expect(rows()).toEqual(["Sea & Sky", "Rum & Lime"]);
  expect(container.querySelector('li a[href="/admin/payout-profiles"]')).not.toBeNull();
  expect(container.querySelector('li a[href="/grenada/sea-and-sky"]')).not.toBeNull();
  expect(container.querySelector('li a[href="/admin/listings?q=Rum%20%26%20Lime"]')).not.toBeNull();
  expect(container.textContent).toContain("Reminder limit reached");
  await click("Recent interest");
  expect(rows()).toEqual(["Sea & Sky"]);
  await click("Business owner");
  expect(rows()).toEqual(["Rum & Lime"]);
  await act(async () => container.querySelector<HTMLInputElement>('[type="checkbox"]')!.click());
  expect(rows()).toEqual([]);
  await click("Clear filters");
  expect(rows()).toHaveLength(2);
  await act(async () => {
    const field = container.querySelector<HTMLInputElement>('[type="search"]')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "  ADDRESS ");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(rows()).toEqual(["Rum & Lime"]);
  expect(request).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenCalledWith("/api/admin/onboarding", expect.objectContaining({ cache: "no-store" }));
  expect(request.mock.calls[0][1]?.method ?? "GET").toBe("GET");
});

it("shows concurrent price reviews without changing the team task or losing the exact payout profile", async () => {
  const listingId = "10000000-0000-4000-8000-000000000009";
  request.mockResolvedValueOnce(Response.json({
    ...dashboard,
    followUps: [
      { ...pending, listingId, ownerPriceReview: true, missing: ["Current price confirmation", "Payout review"] },
      { ...pending, listingId: "another#fragment", title: "Other profile", missing: ["Current price confirmation"] },
      { ...pending, listingId: "prices", title: "Owner task", nextParty: "operator", nextAction: "Confirm prices",
        ownerPriceReview: true, reviewPath: null, missing: ["Current price confirmation"] },
    ],
  }));
  await render();
  expect(container.querySelector(`li a[href="/admin/payout-profiles#listing-${listingId}"]`)?.textContent).toContain("Review payouts");
  expect(container.querySelectorAll('li a[href="/admin/payout-profiles"]')).toHaveLength(1);
  expect(container.innerHTML).not.toContain("another#fragment");
  await click("Price reviews");
  expect(rows()).toEqual(["Sea & Sky", "Owner task"]);
  expect(container.textContent).toContain("2 of 3 listings");
  expect(container.textContent).toContain("The owner can confirm prices while you review payout details.");
  expect(container.textContent).toContain("Review payout profile");
  await click("VakayGo team");
  expect(rows()).toEqual(["Sea & Sky", "Other profile"]);
  expect(request).toHaveBeenCalledTimes(1);
});

it("separates loading, failures and a successful empty report on retry", async () => {
  let finish!: (value: Response) => void;
  request.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await render();
  expect(container.querySelector('[role="status"]')?.textContent).toContain("Loading");
  await act(async () => finish(Response.json({ error: "internal detail" }, { status: 503 })));
  expect(container.querySelector('[role="alert"]')).not.toBeNull();
  expect(container.textContent).not.toContain("internal detail");
  expect(container.textContent).not.toContain("No qualifying payments");
  request.mockResolvedValueOnce(Response.json({
    ...dashboard, bookingsEnabled: false, verifiedListings: 0, verifiedOperators: 0,
    bookablePaid: 0, bookableDining: 0, incomplete: 0, followUps: [], paid30d: [],
  }));
  await click("Try again");
  expect(container.querySelector('[role="alert"]')).toBeNull();
  expect(container.textContent).toContain("No qualifying payments");
  expect(container.textContent).toContain("Online bookings are closed");
  expect(container.textContent).toContain("No verified listings need follow-up.");
  await click("Refresh");
  expect(rows()).toHaveLength(2);
});
