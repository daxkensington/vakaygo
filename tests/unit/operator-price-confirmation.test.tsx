import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PriceConfirmation } from "@/components/operator/price-confirmation";
import { operatorSignInHref } from "@/lib/operator-session";
import { safeAuthNext } from "@/lib/auth-return";
import ListingsPage from "@/app/operator/listings/page";
import EditListingPage from "@/app/operator/listings/[listingId]/page";
import FinishSetupPage from "@/app/operator/setup/[listingId]/page";

const listingId = vi.hoisted(() => "10000000-0000-4000-8000-000000000001");
vi.mock("next/navigation", () => ({ useParams: () => ({ listingId }) }));
vi.mock("next/link", () => ({ default: ({ children, ...props }: React.ComponentProps<"a">) => React.createElement("a", props, children) }));
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ user: { name: "Operator" } }) }));
vi.mock("@/components/operator/photo-uploader", () => ({ default: () => null }));
vi.mock("@/components/operator/ai-description-button", () => ({ AIDescriptionButton: () => null }));

const endpoint = `/api/operator/listings/${listingId}/price-confirmation`;
const listing = {
  id: listingId, title: "Harbour rides", type: "transfer", priceCurrency: "CAD", priceAmount: "52.75", priceUnit: "trip",
  slug: "harbour-rides", islandSlug: "grenada", islandName: "Grenada", status: "active", maxGuests: 4,
  cancellationPolicy: "moderate", images: [], priceConfirmed: false,
};
const saved = {
  priceCurrency: "CAD", priceAmount: "52.75", priceUnit: "trip", current: false, hasActivePricingRules: false,
  version: "30000000-0000-4000-8000-000000000002", overrides: [] as { date: string; price: string }[],
  confirmedAt: null, expiresAt: null, history: [{ priceAmount: "42.75", priceUnit: "trip", priceCurrency: "CAD", confirmedAt: "2026-09-02T11:30:00Z" }],
};
const confirmed = { ...saved, confirmedAt: "2026-12-27T12:00:00Z", expiresAt: "2027-03-27T12:00:00Z", current: true };
let container: HTMLDivElement, root: Root;
const request = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal("React", React); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", request.mockReset());
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); window.history.replaceState(null, "", "/"); vi.unstubAllGlobals(); });
const render = (page: React.ReactNode) => act(async () => root.render(page));
const button = (label: string) => Array.from(container.querySelectorAll("button")).find(node => node.textContent?.trim() === label);
const click = (label: string) => act(async () => button(label)!.click());
const action = "Confirm prices for 90 days";
const review = <PriceConfirmation listingId={listingId} listingType={listing.type} title={listing.title} />;
const transferCapacity = { maxGuests: 4, days: 1, lowestSpots: 1 };
const capacity = () => container.querySelector('aside[aria-label="Passenger capacity"]');

it("shows the calendar preview before and after confirmation without requiring capacity changes", async () => {
  request.mockResolvedValueOnce(Response.json({ ...saved, transferCapacity }))
    .mockResolvedValueOnce(Response.json({ ok: true }))
    .mockResolvedValueOnce(Response.json({ ...confirmed, transferCapacity: { maxGuests: 7, days: 90, lowestSpots: 2 } }));
  await render(review);
  expect(capacity()?.textContent).toContain("4 passengers per booking");
  expect(capacity()?.textContent).toContain("one unbooked date has only 1 passenger spot for the whole day");
  expect(capacity()?.querySelector("a")?.getAttribute("href")).toBe(`/operator/listings/${listingId}/calendar#passenger-capacity`);
  expect(button(action)?.disabled).toBe(false);
  expect(request).toHaveBeenCalledTimes(1);
  await click(action);
  expect(request.mock.calls.map(([url, init]) => [url, init?.method ?? "GET"])).toEqual([[endpoint, "GET"], [endpoint, "POST"], [endpoint, "GET"]]);
  expect(request.mock.calls[1][1]?.body).toBe(JSON.stringify({ version: saved.version }));
  expect(capacity()?.textContent).toContain("7 passengers per booking");
  expect(capacity()?.textContent).toContain("90 unbooked dates");
  expect(capacity()?.textContent).toContain("2 passenger spots");
  expect(button(action)).toBeUndefined();
});

it.each([
  null, { maxGuests: 1 }, { maxGuests: 8 }, { maxGuests: 3.5 }, { days: 0 }, { days: 91 }, { days: "1" },
  { lowestSpots: 0 }, { lowestSpots: 4 }, { lowestSpots: 2.5 },
])("ignores invalid or absent capacity advice without blocking price review %#", async patch => {
  request.mockResolvedValueOnce(Response.json({ ...saved, transferCapacity: patch && { ...transferCapacity, ...patch } }));
  await render(review);
  expect(capacity()).toBeNull();
  expect(button(action)?.disabled).toBe(false);
});

it("hides passenger advice outside transfers, while editing, and after switching listings", async () => {
  request.mockResolvedValueOnce(Response.json({ ...saved, transferCapacity }))
    .mockResolvedValueOnce(Response.json(saved));
  const props = { listingId, listingType: "transfer", title: listing.title };
  await render(<PriceConfirmation {...props} listingType="tour" />);
  expect(capacity()).toBeNull();
  await render(<PriceConfirmation {...props} unsaved />);
  expect(capacity()).toBeNull();
  await render(<PriceConfirmation {...props} capacityChanged />);
  expect(capacity()).toBeNull();
  await render(<PriceConfirmation {...props} outdated />);
  expect(capacity()).toBeNull();
  await render(review);
  expect(capacity()).not.toBeNull();
  await render(<PriceConfirmation {...props} listingId="other" />);
  expect(capacity()).toBeNull();
});

it("loads prices on demand in My Listings and confirms only the reviewed version including date-specific rates", async () => {
  request.mockResolvedValueOnce(Response.json({ listings: [listing, { ...listing, id: "other", title: "Other business" }] }))
    .mockResolvedValueOnce(Response.json({ ...saved, overrides: [{ date: "2027-01-01", price: "99.95" }] }))
    .mockResolvedValueOnce(Response.json({ ok: true }))
    .mockResolvedValueOnce(Response.json(confirmed));
  await render(<ListingsPage />);
  expect(request).toHaveBeenCalledTimes(1);
  expect(container.textContent).toContain("CAD 52.75 per trip");
  await click("Review and confirm");
  expect(request.mock.calls[1]).toEqual([endpoint, expect.objectContaining({ cache: "no-store" })]);
  expect(container.textContent).toContain("Online booking is unavailable");
  expect(container.textContent).toContain("2027-01-01");
  expect(container.textContent).toContain("CAD 99.95 per trip");
  expect(container.textContent).toContain("CAD 42.75 per trip");
  expect(container.textContent).toContain("One way by sedan");
  expect(container.querySelector(`a[href="/operator/listings/${listingId}/calendar"]`)).not.toBeNull();
  expect(container.querySelector(`a[href="/operator/listings/${listingId}#edit-price"]`)).not.toBeNull();
  expect(button(action)?.disabled).toBe(true);
  await act(async () => container.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
  await click(action);
  expect(request.mock.calls[2]).toEqual([endpoint, expect.objectContaining({ method: "POST", body: JSON.stringify({ version: saved.version }) })]);
  expect(request.mock.calls[3][0]).toBe(endpoint);
  expect(container.textContent).toContain("Prices confirmed");
  expect(container.textContent).toContain("Expires");
  expect(container.querySelector(`time[datetime="${confirmed.expiresAt}"]`)).not.toBeNull();
  expect(button(action)).toBeUndefined();
});

it("requires a fresh review on conflict and does not replay a confirmation", async () => {
  request.mockResolvedValueOnce(Response.json({ ...saved, transferCapacity })).mockResolvedValueOnce(Response.json({}, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ ...saved, transferCapacity, version: "next", priceAmount: "78.25", hasActivePricingRules: true }));
  await render(review);
  await click(action);
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("changed");
  expect(capacity()).toBeNull();
  expect(button(action)).toBeUndefined();
  await click("Reload prices");
  expect(container.textContent).toContain("CAD 78.25 per trip");
  expect(container.textContent).toContain("require a booking request");
  expect(capacity()).toBeNull();
  expect(request.mock.calls.filter(([, options]) => options?.method === "POST")).toHaveLength(1);
});

it("offers read retry and refuses a missing price", async () => {
  request.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(Response.json({ ...saved, priceAmount: null }));
  await render(review);
  expect(button(action)).toBeUndefined();
  await click("Reload prices");
  expect(container.textContent).toContain("Save your price and unit");
  expect(button(action)).toBeUndefined();
});

it("returns a signed-out reminder visitor to saved prices without confirming on arrival", async () => {
  const destination = `/operator/listings/${listingId}#confirm-prices`;
  window.history.replaceState(null, "", destination);
  const signIn = new URL(operatorSignInHref(window.location.pathname), window.location.origin);
  const next = safeAuthNext(signIn.searchParams.get("next"));
  expect(next).toBe(destination);
  window.history.replaceState(null, "", next);
  request.mockResolvedValueOnce(Response.json({ listing })).mockResolvedValueOnce(Response.json(saved));
  await render(<EditListingPage />);
  expect(document.activeElement?.id).toBe("confirm-prices");
  expect(button(action)?.disabled).toBe(false);
  expect(request.mock.calls.map(([, init]) => init?.method ?? "GET")).toEqual(["GET", "GET"]);
});

it("guides a reminder visitor to save price edits before confirming a fresh snapshot", async () => {
  window.history.replaceState(null, "", `/operator/listings/${listingId}#edit-price`);
  request.mockResolvedValueOnce(Response.json({ listing })).mockResolvedValueOnce(Response.json(saved))
    .mockResolvedValueOnce(Response.json({ ok: true })).mockResolvedValueOnce(Response.json({ ...saved, version: "revised", priceAmount: "88.37" }))
    .mockResolvedValueOnce(Response.json({ ok: true })).mockResolvedValueOnce(Response.json({ ...confirmed, version: "revised", priceAmount: "88.37" }))
    .mockResolvedValueOnce(Response.json({ listingId, priceCurrent: true, canManage: true, eligible: true, bookingsEnabled: true, reason: "ready" }));
  await render(<EditListingPage />);
  expect(button(action)).toBeDefined();
  const price = container.querySelector<HTMLInputElement>("#edit-price")!;
  expect(document.activeElement).toBe(price);
  expect(price.step).toBe("0.01");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(price, "88.37");
    price.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(button(action)).toBeUndefined();
  expect(container.textContent).toContain("Save your changes first");
  // happy-dom reports stepMismatch for valid cents (including 88.37 at
  // step=0.01). Check the submit control, then exercise React's submit event.
  const submit = button("Save changes and review prices")!;
  expect(submit.type).toBe("submit");
  expect(submit.disabled).toBe(false);
  expect(submit.form).toBe(price.form);
  await act(async () => {
    submit.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(request.mock.calls[2][1]?.method).toBe("PATCH");
  expect(JSON.parse(String(request.mock.calls[2][1]?.body))).toMatchObject({
    priceAmount: 88.37, expectedPrice: { amount: 52.75, currency: "CAD", unit: "trip" },
  });
  expect(request.mock.calls[3][0]).toBe(endpoint);
  expect(request).toHaveBeenCalledTimes(4);
  expect(document.activeElement?.id).toBe("confirm-prices");
  expect(container.textContent).toContain("CAD 88.37 per trip");
  expect(button(action)).toBeDefined();
  await click(action);
  expect(request.mock.calls[4]).toEqual([endpoint, expect.objectContaining({ method: "POST", body: JSON.stringify({ version: "revised" }) })]);
  expect(request.mock.calls[6]).toEqual([`/api/operator/onboarding/${listingId}`, expect.objectContaining({ cache: "no-store" })]);
  expect(container.textContent).toContain("Review open dates and capacity");
  expect(button(action)).toBeUndefined();
});

it("prevents overwriting a changed rate after a conflict and requires a new calendar review", async () => {
  const revised = { ...saved, priceAmount: "78.25", version: "new", overrides: [{ date: "2027-01-01", price: "99.95" }] };
  request.mockResolvedValueOnce(Response.json({ listing })).mockResolvedValueOnce(Response.json(saved))
    .mockResolvedValueOnce(Response.json({}, { status: 409 })).mockResolvedValueOnce(Response.json(revised))
    .mockResolvedValueOnce(Response.json(revised));
  await render(<EditListingPage />);
  await click(action);
  await click("Reload prices");
  const price = container.querySelector<HTMLInputElement>("#edit-price")!;
  expect(price.value).toBe("52.75");
  expect(button(action)).toBeUndefined();
  await act(async () => { container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(request).toHaveBeenCalledTimes(4);
  await click("Use the latest saved rate");
  expect(price.value).toBe("78.25");
  expect(button(action)?.disabled).toBe(true);
  expect(request.mock.calls.filter(([, options]) => options?.method === "POST")).toHaveLength(1);
  expect(request.mock.calls.filter(([, options]) => options?.method === "PATCH")).toHaveLength(0);
});

it("links to remaining setup for a confirmed listing whose bookings are disabled", async () => {
  request.mockResolvedValueOnce(Response.json({ listing })).mockResolvedValueOnce(Response.json(confirmed))
    .mockResolvedValueOnce(Response.json({ listingId, priceCurrent: true, canManage: true, eligible: true, bookingsEnabled: false, reason: "ready" }));
  await render(<EditListingPage />);
  expect(container.querySelector(`#confirm-prices a[href="/operator/setup/${listingId}"]`)?.textContent).toContain("Check booking status");
  expect(container.textContent).not.toContain("Review open dates and capacity");
});

function mockSetup({ activated = false, payoutPending = false, listingStatus = "active", terms = true, claim = true } = {}) {
  let current = false;
  request.mockImplementation(async (url, options) => {
    if (url === endpoint) {
      if (options?.method === "POST") current = true;
      return Response.json(current ? confirmed : saved);
    }
    if (String(url).includes("/onboarding/")) return Response.json({
      listingId, listing: { ...listing, status: listingStatus }, canManage: true, bookingsEnabled: true, allowedPaymentCountries: [], stripe: { connected: false },
      business: { country: "GD" }, priceCurrent: current, eligible: activated && current,
      reason: payoutPending ? "payments_unavailable" : !activated ? "onboarding_incomplete" : current ? "ready" : "price_unconfirmed",
      requirements: { listing: true, claim, business: true, representative: true, terms, payments: !payoutPending, activation: activated },
      payoutProfile: payoutPending ? { status: "pending_review", revoked: false, taxDetailsComplete: true } : undefined,
    });
    return Response.json({ listing });
  });
}

const priceShortcut = () => container.querySelector('a[href="#confirm-prices"]');

it("takes an owner directly to price confirmation while payouts are under review and leaves bookings closed", async () => {
  mockSetup({ payoutPending: true });
  await render(<FinishSetupPage params={Promise.resolve({ listingId })} />);
  expect(container.textContent).toContain("You can confirm prices now while we review your payout details. Bookings stay closed during review.");
  expect(priceShortcut()?.textContent).toBe("Review and confirm prices");
  const target = container.querySelector<HTMLElement>("#confirm-prices")!;
  expect(container.querySelectorAll("#confirm-prices")).toHaveLength(1);
  expect(target.getAttribute("tabindex")).toBe("-1");
  expect(target.contains(button(action)!)).toBe(true);
  expect(container.querySelector('a[href="#payout-details"]')).toBeNull();
  expect(request.mock.calls.every(([, init]) => !init?.method)).toBe(true);
  await click(action);
  expect(request.mock.calls.filter(([, init]) => init?.method)).toEqual([
    [endpoint, expect.objectContaining({ method: "POST", body: JSON.stringify({ version: saved.version }) })],
  ]);
  expect(priceShortcut()).toBeNull();
  expect(container.textContent).toContain("Prices confirmed");
  expect(container.textContent).toContain("We are checking your payout details");
  expect(container.textContent).not.toContain("Your listing is live");
  expect(button("Open my listing for bookings")).toBeUndefined();
});

it.each([{}, { listingStatus: "pending_review" }, { terms: false }])("keeps pre-activation price navigation in sync with the available form %o", async options => {
  mockSetup(options);
  await render(<FinishSetupPage params={Promise.resolve({ listingId })} />);
  expect(priceShortcut()).not.toBeNull();
  expect(container.querySelector("#confirm-prices")?.contains(button(action)!)).toBe(true);
  await click("Change price or guests");
  expect(priceShortcut()).toBeNull();
  expect(container.querySelector("#confirm-prices")).toBeNull();
  await click("Keep it as it was");
  expect(priceShortcut()).not.toBeNull();
  expect(container.querySelectorAll("#confirm-prices")).toHaveLength(1);
  expect(request.mock.calls.every(([, init]) => !init?.method)).toBe(true);
});

it("does not offer a price shortcut without a valid claim", async () => {
  mockSetup({ claim: false });
  await render(<FinishSetupPage params={Promise.resolve({ listingId })} />);
  expect(priceShortcut()).toBeNull();
  expect(container.querySelector("#confirm-prices")).toBeNull();
  expect(request.mock.calls.some(([url]) => url === endpoint)).toBe(false);
});

it("lets an already activated listing finish price review on Setup and reloads eligibility", async () => {
  mockSetup({ activated: true });
  await render(<FinishSetupPage params={Promise.resolve({ listingId })} />);
  expect(container.textContent).toContain("Confirm your saved prices");
  expect(priceShortcut()).not.toBeNull();
  expect(container.textContent).not.toContain("Your listing is live");
  await click(action);
  expect(priceShortcut()).toBeNull();
  expect(container.textContent).toContain("Your listing is live");
  expect(container.textContent).toContain("Prices confirmed");
});
