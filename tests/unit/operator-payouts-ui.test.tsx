import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({ default: ({ children, ...props }: React.ComponentProps<"a">) => React.createElement("a", props, children) }));
vi.mock("@/lib/operator-session", () => ({ operatorFetch: (...args: unknown[]) => globalThis.fetch(...args as Parameters<typeof fetch>) }));
import OperatorPayoutsPage from "@/app/operator/payouts/page";

let container: HTMLDivElement, root: Root, fetchMock: ReturnType<typeof vi.fn>;
const earning = { bookingNumber: "SYNTHETIC", listingTitle: "Synthetic tour", totalAmount: 10, serviceFee: 0, netAmount: 10, currency: "EUR", completedAt: "2099-01-02T00:00:00Z" };
const data = { totalEarned: 10, pendingAmount: 0, availableBalance: 7.75, summaryCurrency: "EUR", currencyReviewRequired: false, missingEarnings: { completed: 0, confirmed: 0 }, recentEarnings: [earning], listings: [], payouts: [{ id: "payout", amount: 2.25, currency: "EUR", status: "completed", periodStart: "2099-01-01T00:00:00Z", periodEnd: "2099-01-02T00:00:00Z", bookingCount: 1, paidAt: "2099-01-03T00:00:00Z", createdAt: "2099-01-02T00:00:00Z" }] };

beforeEach(() => {
  vi.stubGlobal("React", React); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock);
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
async function render(body: unknown) {
  fetchMock.mockResolvedValue(new Response(JSON.stringify(body)));
  await act(async () => root.render(<OperatorPayoutsPage />));
}

it("shows recorded earnings and payout currencies without calling the amount withdrawable or the traveler fee an operator commission", async () => {
  await render(data);
  expect(container.textContent).toContain("Unsettled Recorded Earnings");
  expect(container.textContent).toContain("EUR\u00a07.75");
  expect(container.textContent).toContain("EUR\u00a02.25");
  expect(container.textContent).toContain("Traveler Service Fee");
  expect(container.textContent).not.toContain("Platform Fee");
  expect(container.textContent).not.toContain("Available Balance");
  expect(container.textContent).toContain("do not confirm funds are available for withdrawal");
  expect(container.textContent).not.toContain("USD");
});

it("explains missing earnings and leaves the recorded row unknown while preserving a known zero", async () => {
  await render({ ...data, totalEarned: null, availableBalance: null, missingEarnings: { completed: 1, confirmed: 0 }, recentEarnings: [{ ...earning, netAmount: null }, { ...earning, bookingNumber: "ZERO", netAmount: 0 }] });
  expect(container.querySelector('[role="status"]')?.textContent).toContain("1 completed and 0 confirmed bookings");
  expect(container.textContent).toContain("Needs review");
  const rows = container.querySelectorAll("tbody tr");
  expect(rows[0].textContent).toContain("Not recorded");
  expect(rows[1].textContent).toContain("EUR\u00a00.00");
});

it("does not present a combined mixed-currency summary or hide the individual recorded currencies", async () => {
  await render({ ...data, totalEarned: null, availableBalance: null, pendingAmount: null, summaryCurrency: null, currencyReviewRequired: true, recentEarnings: [earning, { ...earning, bookingNumber: "USD-ROW", currency: "USD" }] });
  expect(container.querySelector('[role="status"]')?.textContent).toContain("currencies have not been combined or converted");
  expect(container.querySelectorAll("tbody tr")[0].textContent).toContain("EUR");
  expect(container.querySelectorAll("tbody tr")[1].textContent).toContain("USD");
});

it("exports each recorded currency and marks missing earnings instead of inventing a numeric CSV value", async () => {
  let exported: Blob | undefined;
  vi.spyOn(URL, "createObjectURL").mockImplementation(blob => { exported = blob as Blob; return "blob:synthetic"; });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  await render({ ...data, recentEarnings: [{ ...earning, netAmount: null }, { ...earning, bookingNumber: "ZERO", netAmount: 0, currency: "USD" }] });
  const button = Array.from(container.querySelectorAll("button")).find(item => item.textContent?.includes("Export CSV"))!;
  await act(async () => button.click());
  const csv = await exported!.text();
  expect(csv).toContain("Currency,Traveler Total,Traveler Service Fee,Recorded Operator Earnings");
  expect(csv).toContain('SYNTHETIC,"Synthetic tour",EUR,10.00,0.00,Not recorded');
  expect(csv).toContain('ZERO,"Synthetic tour",USD,10.00,0.00,0.00');
  expect(csv).not.toContain("Gross USD");
});

const profile = { id: "p", payoutMethod: "wise", payoutCurrency: "USD", wiseRecipientEmail: "owner@example.invalid", bankAccountHolder: "Synthetic Ltd", taxCountry: "GD", taxId: "TAX-1", taxDetailsConfirmedAt: "2099-01-01T00:00:00Z" };
const withProfile = (over: Record<string, unknown>) => ({ ...data, listings: [{ listingId: "listing", listingTitle: "Synthetic tour", islandName: "Grenada", businessLegalName: "Synthetic Ltd", businessCountry: "GD", payoutProfile: { ...profile, ...over } }] });

const pending = {
  ...withProfile({ status: "pending_review", revokedAt: null }).listings[0],
  listingStatus: "active", claimVerified: true, priceAction: "review",
};
const priceLink = () => container.querySelector<HTMLAnchorElement>('a[href*="#confirm-prices"],a[href*="#edit-price"]');

it("uses only the selected owner's price action without requesting or submitting another form", async () => {
  await render({ ...data, listings: [
    pending, { ...pending, listingId: "second", listingTitle: "Other tour", priceAction: "edit" },
    { ...pending, listingId: "confirmed", priceAction: undefined },
  ] });
  expect(priceLink()?.getAttribute("href")).toBe("/operator/listings/listing#confirm-prices");
  expect(priceLink()?.textContent).toBe("Review saved prices");
  expect(container.textContent).toContain("Bookings stay closed until all checks pass");
  const picker = container.querySelector("form select") as HTMLSelectElement;
  const select = (value: string) => act(async () => {
    picker.value = value;
    picker.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await select("second");
  expect(priceLink()?.getAttribute("href")).toBe("/operator/listings/second#edit-price");
  expect(priceLink()?.textContent).toBe("Edit price and unit");
  await select("confirmed");
  expect(priceLink()).toBeNull();
  expect(fetchMock).toHaveBeenCalledExactlyOnceWith("/api/operator/payouts", expect.objectContaining({ cache: "no-store" }));
});

it.each([
  { claimVerified: false }, { listingStatus: "paused" }, { priceAction: undefined }, { priceAction: "unknown" },
  { payoutProfile: { ...pending.payoutProfile, revokedAt: "2026-12-01" } },
  { payoutProfile: { ...pending.payoutProfile, status: "verified" } }, { payoutProfile: null },
])("omits a price shortcut without a current pending review and valid action %#", async patch => {
  await render({ ...data, listings: [{ ...pending, ...patch }] });
  expect(priceLink()).toBeNull();
});

it("shows why details were sent back", async () => {
  await render(withProfile({ status: "rejected", adminNotes: "The account name is not the company's." }));
  expect(container.querySelector('form [role="alert"]')?.textContent).toContain("Our team wrote: The account name is not the company's.");
});

it("says before and after saving that a change to approved details pauses new bookings", async () => {
  await render(withProfile({ status: "verified", adminNotes: "internal" }));
  const form = container.querySelector("form")!;
  expect(form.textContent).toContain("Saving a change pauses new bookings until we have checked it"); expect(form.textContent).not.toContain("internal");
  await act(async () => Array.from(form.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')).find(box => box.required)!.click());
  fetchMock.mockImplementation(async () => Response.json({ ...data, listings: [pending] }));
  await act(async () => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(container.textContent).toContain("New bookings are paused until we have checked the change");
  expect(priceLink()?.getAttribute("href")).toBe("/operator/listings/listing#confirm-prices");
  expect(fetchMock.mock.calls.map(([, init]) => init?.method ?? "GET")).toEqual(["GET", "PUT", "GET"]);
});

it("saves Wise details with a tax number and no bank fields", async () => {
  await render({ ...data, listings: [{ listingId: "listing", listingTitle: "Synthetic tour", islandName: "Grenada", businessLegalName: "Synthetic Ltd", businessCountry: "GD", payoutProfile: null }] });
  const form = container.querySelector("form")!;
  expect(form.textContent).not.toContain("SWIFT / BIC");
  expect(form.textContent).not.toMatch(/w-?8/i);
  const type = async (input: HTMLInputElement, value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await type(form.querySelector<HTMLInputElement>('input[type="email"]')!, "owner@example.invalid");
  await type(form.querySelector<HTMLInputElement>('input[placeholder^="TIN"]')!, "TAX-1");
  const confirm = Array.from(form.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')).find(box => box.required)!;
  await act(async () => confirm.click());
  expect(form.checkValidity()).toBe(true);
  fetchMock.mockImplementation(async () => new Response(JSON.stringify(data)));
  await act(async () => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  const put = fetchMock.mock.calls.find(call => call[1]?.method === "PUT")!;
  expect(JSON.parse(put[1].body)).toMatchObject({ payoutMethod: "wise", wiseRecipientEmail: "owner@example.invalid", bankAccountHolder: "Synthetic Ltd", taxCountry: "GD", taxId: "TAX-1", noTaxId: false, taxDetailsConfirmed: true });
});
