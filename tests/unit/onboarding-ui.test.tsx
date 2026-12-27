import React, { act, Suspense } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("next/link", () => ({ default: ({ children, ...props }: React.ComponentProps<"a">) => React.createElement("a", props, children) }));
import BusinessOnboardingPage from "@/app/operator/onboarding/[listingId]/page";
import OperatorTermsPage from "@/app/operator/onboarding/terms/page";
import { OPERATOR_TERMS_VERSION, PREVIOUS_OPERATOR_TERMS_PATH } from "@/lib/operator-terms";

const listingId = "20000000-0000-4000-8000-000000000001";
const status = {
  listingId, canManage: true, eligible: false, priceCurrent: true, bookingsEnabled: false, state: "onboarding_pending", reason: "payments_unavailable",
  listing: { title: "Verified company listing", slug: "verified-company", islandSlug: "grenada" },
  requirements: { claim: true, business: true, representative: true, terms: true, listing: true, payments: false, activation: false },
  business: { legalName: "Example Company", country: "GD", address: "Example business address", representativeName: "Example Representative" },
  allowedPaymentCountries: [], stripe: { connected: true }, termsVersion: OPERATOR_TERMS_VERSION, activatedAt: null,
};
let container: HTMLDivElement; let root: Root; let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.stubGlobal("React", React); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fetchMock = vi.fn(async () => new Response(JSON.stringify(status), { headers: { "Content-Type": "application/json" } }));
  vi.stubGlobal("fetch", fetchMock); container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
async function renderPage() { const params = Promise.resolve({ listingId }); await act(async () => root.render(<Suspense fallback="Loading"><BusinessOnboardingPage params={params} /></Suspense>)); }
function button(label: string) { return Array.from(container.querySelectorAll("button")).find(item => item.textContent === label)!; }

it("rechecks provider state after onboarding return without automatically activating or creating payments", async () => {
  await renderPage();
  expect(fetchMock).toHaveBeenCalledWith(`/api/operator/onboarding/${listingId}?refresh=1`, expect.objectContaining({ cache: "no-store" }));
  expect(fetchMock.mock.calls.every(call => !call[1]?.method || call[1].method === "GET")).toBe(true);
  expect(container.textContent).toContain("Online bookings and payments are currently disabled");
  expect(container.textContent).not.toContain("This listing is eligible for online bookings");
  const finalize = Array.from(container.querySelectorAll("button")).find(button => button.textContent === "Check and finalize setup");
  expect(finalize?.disabled).toBe(true);
  expect(container.querySelector('a[href="/operator/onboarding/terms"]')?.textContent).toBe("operator terms");
});

it.each([false, true])("distinguishes current listing eligibility %s from an enabled platform launch", async eligible => {
  const current = {
    ...status, bookingsEnabled: true, eligible,
    state: eligible ? "ready" : "onboarding_pending",
    reason: eligible ? "ready" : "payments_unavailable",
    requirements: { ...status.requirements, payments: eligible, activation: eligible },
  };
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(current)));
  await renderPage();
  const listingSection = Array.from(container.querySelectorAll("section"))
    .find(section => section.querySelector("h2")?.textContent === status.listing.title)!;
  expect(listingSection.textContent).not.toContain("Online bookings and payments are currently disabled");
  if (eligible) {
    expect(listingSection.textContent).toContain("This listing is eligible for online bookings");
    expect(button("Check and finalize setup").disabled).toBe(false);
  } else {
    expect(listingSection.textContent).toContain("until every required check is complete");
    expect(listingSection.textContent).not.toContain("This listing is eligible for online bookings");
    expect(button("Check and finalize setup").disabled).toBe(true);
  }
  expect(fetchMock.mock.calls.every(call => !call[1]?.method || call[1].method === "GET")).toBe(true);
});

it.each([false, true])("requires current prices before reporting completion, activated=%s", async activation => {
  const expired = {
    ...status, bookingsEnabled: true, reason: "price_unconfirmed", priceCurrent: false,
    requirements: { ...status.requirements, payments: true, activation },
  };
  fetchMock.mockResolvedValueOnce(Response.json(expired));
  await renderPage();
  const next = container.querySelector('[data-testid="next-step"]')!;
  expect(next.textContent).toContain("Confirm your prices");
  expect(next.querySelector("a")?.getAttribute("href")).toBe(`/operator/listings/${listingId}#confirm-prices`);
  expect(container.textContent).not.toContain("Setup complete.");
  expect(button("Check and finalize setup").disabled).toBe(true);
  fetchMock.mockResolvedValueOnce(Response.json({ ...expired, reason: activation ? "ready" : "activation_required", priceCurrent: true, eligible: activation }));
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  expect(button("Check and finalize setup").disabled).toBe(false);
  expect(container.textContent?.includes("Setup complete.")).toBe(activation);
  expect(fetchMock.mock.calls.every(call => !call[1]?.method || call[1].method === "GET")).toBe(true);
});

it("shows a price task during payout review instead of saying there is nothing to do", async () => {
  fetchMock.mockResolvedValueOnce(Response.json({
    ...status, priceCurrent: false, stripe: { connected: false },
    payoutProfile: { status: "pending_review", revoked: false, taxDetailsComplete: true },
  }));
  await renderPage();
  expect(container.querySelector('[data-testid="next-step"]')?.textContent).toContain("Review prices");
  expect(container.textContent).not.toContain("Nothing is needed from you right now.");
  expect(button("Check and finalize setup").disabled).toBe(true);
});

it("does not expose business setup forms when the API rejects ownership", async () => {
  fetchMock.mockImplementation(async () => new Response(JSON.stringify({ error: "Only the current owner can manage onboarding" }), { status: 403 }));
  await renderPage();
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("current owner");
  expect(container.querySelector("form")).toBeNull();
  expect(container.textContent).not.toContain("Start secure payment setup");
});

it("accepts worldwide registration countries without implying payment availability", async () => {
  await renderPage();
  const select = container.querySelector("select")!;
  expect(select.options.length).toBe(250);
  for (const [code, name] of [["AU", "Australia"], ["DE", "Germany"], ["JP", "Japan"], ["KE", "Kenya"], ["GP", "Guadeloupe"], ["PR", "Puerto Rico"]]) {
    expect(select.querySelector(`option[value="${code}"]`)?.textContent).toBe(name);
  }
  expect(container.textContent).toContain("Choose where your company is legally registered");
  // A country Stripe does not support is not a dead end: direct payouts are the path, and nothing says "not available".
  expect(container.textContent).not.toContain("not available for companies registered");
  expect(container.textContent).toContain("Companies registered in Grenada are paid directly by VakayGo");
  const payoutLinks = Array.from(container.querySelectorAll(`a[href="/operator/payouts?listingId=${listingId}"]`)).map(item => item.textContent);
  expect(payoutLinks).toContain("Set up payouts (Wise, PayPal or bank transfer)");
  expect(payoutLinks).toContain("Payments and payouts verified");
  expect(container.textContent).toContain("Next: add your payout details");
  expect(button("Save company details").disabled).toBe(false);
  // An already-connected Stripe account stays visible but cannot continue for an unsupported country.
  expect(button("Continue secure payment setup").disabled).toBe(true);
  expect(button("Refresh verification status").disabled).toBe(false);
});

it("hides Stripe entirely for an unsupported country without a connected account and names the next step", async () => {
  fetchMock.mockImplementation(async () => new Response(JSON.stringify({ ...status, stripe: { connected: false } })));
  await renderPage();
  expect(Array.from(container.querySelectorAll("button")).some(item => /secure payment setup/.test(item.textContent || ""))).toBe(false);
  const next = container.querySelector('[data-testid="next-step"]')!;
  expect(next.textContent).toContain("Next step");
  expect(next.textContent).toContain("Tell us how you want to be paid");
  expect(next.querySelector("a")?.getAttribute("href")).toBe(`/operator/payouts?listingId=${listingId}`);
  expect(container.querySelector('a[href="/operator/payouts?listingId=' + listingId + '"]')).not.toBeNull();
});

it("shows the waiting state while a payout profile is under review", async () => {
  const pending = { ...status, stripe: { connected: false }, payoutProfile: { method: "bank_wire", currency: "USD", status: "pending_review", taxDetailsComplete: true, revoked: false } };
  fetchMock.mockImplementation(async () => new Response(JSON.stringify(pending)));
  await renderPage();
  const next = container.querySelector('[data-testid="next-step"]')!;
  expect(next.textContent).toContain("Waiting on VakayGo");
  expect(next.textContent).toContain("with our team for verification");
  expect(container.textContent).toContain("Review payout details");
  expect(container.textContent).toContain("Bank transfer · USD");
  expect(container.textContent).not.toContain("Next: add your payout details");
});

it("tells a business that accepted an earlier agreement to accept the new one, not to redo its company details", async () => {
  const reaccept = { ...status, stripe: { connected: false }, acceptedTermsVersion: "2026-09-06", requirements: { ...status.requirements, terms: false } };
  fetchMock.mockImplementation(async () => new Response(JSON.stringify(reaccept)));
  await renderPage();
  const next = container.querySelector('[data-testid="next-step"]')!;
  expect(next.textContent).toContain("Accept the updated operator agreement");
  expect(next.textContent).not.toContain("Finish your company details");
  expect(next.querySelector("a")?.getAttribute("href")).toBe("#company-details");
  const note = container.querySelector('[data-testid="agreement-only"]')!;
  expect(note.textContent).toContain("has been updated since you accepted it");
  expect(container.textContent).not.toContain("This is the first step and takes about three minutes");
  // The new version is never pre-ticked on the strength of the old acceptance.
  const boxes = Array.from(container.querySelectorAll<HTMLInputElement>('#company-details input[type="checkbox"]'));
  expect(boxes.map(box => box.checked)).toEqual([true, false]);
});

it("tells the owner of a listing they created that it is in review instead of sending them to a claim they cannot make", async () => {
  const created = { ...status, state: "unclaimed", reason: "unclaimed", stripe: { connected: false },
    listing: { ...status.listing, status: "pending_review" },
    requirements: { claim: false, business: false, representative: false, terms: false, listing: true, payments: false, activation: false } };
  fetchMock.mockImplementation(async () => new Response(JSON.stringify(created)));
  await renderPage();
  expect(container.querySelector('[data-testid="listing-in-review"]')?.textContent).toContain("with our team for review");
  expect(container.querySelector(`a[href="/operator/claim/${listingId}"]`)).toBeNull();
  // An imported listing that was never claimed still gets the claim link.
  fetchMock.mockImplementation(async () => new Response(JSON.stringify({ ...created, listing: { ...status.listing, status: "active" } })));
  await act(async () => root.unmount()); root = createRoot(container); await renderPage();
  expect(container.querySelector('[data-testid="listing-in-review"]')).toBeNull();
  expect(Array.from(container.querySelectorAll(`a[href="/operator/claim/${listingId}"]`)).map(item => item.textContent)).toContain("Verify the business claim");
});

it("reads Stripe again after company details are saved, so the button it points at works", async () => {
  const open = { ...status, eligible: true, requirements: { ...status.requirements, payments: true, activation: true }, business: { ...status.business, country: "CA" }, allowedPaymentCountries: ["CA"] };
  let saved = false;
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (init?.method === "PATCH") {
      saved = true;
      open.business = JSON.parse(String(init.body)).business;
      return Response.json({ ...open, eligible: false, requirements: { ...open.requirements, activation: false } });
    }
    return new Response(JSON.stringify(saved ? { ...open, eligible: false, requirements: { ...open.requirements, activation: false, payments: url.includes("refresh=1") } } : open));
  });
  await renderPage();
  const name = container.querySelector("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, "Updated company");
    name.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { container.querySelector("#company-details form, form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(saved).toBe(true);
  expect(container.textContent).toContain("New bookings are paused until you press");
  expect(button("Check and finalize setup").disabled).toBe(false);
});

it("points a business that never accepted the terms at the company form first", async () => {
  const stalled = { ...status, stripe: { connected: false }, requirements: { ...status.requirements, representative: false, terms: false, listing: false } };
  fetchMock.mockImplementation(async () => new Response(JSON.stringify(stalled)));
  await renderPage();
  const next = container.querySelector('[data-testid="next-step"]')!;
  expect(next.textContent).toContain("Finish your company details");
  expect(next.querySelector("a")?.getAttribute("href")).toBe("#company-details");
  const termsStep = Array.from(container.querySelectorAll("li a")).find(item => item.textContent === "Terms accepted");
  expect(termsStep?.getAttribute("href")).toBe("#company-details");
  const listingStep = Array.from(container.querySelectorAll("li a")).find(item => item.textContent === "Listing information complete");
  expect(listingStep?.getAttribute("href")).toBe(`/operator/listings/${listingId}`);
  expect(container.textContent).toContain("Set price, capacity and open dates");
});

it("points a listing whose only gap is open dates at the calendar", async () => {
  const datesOnly = { ...status, stripe: { connected: false }, requirements: { ...status.requirements, listing: false }, listingGaps: { price: false, capacity: false, policy: false, openDates: true } };
  fetchMock.mockImplementation(async () => new Response(JSON.stringify(datesOnly)));
  await renderPage();
  const next = container.querySelector('[data-testid="next-step"]')!;
  expect(next.textContent).toContain("Open your dates");
  expect(next.querySelector("a")?.getAttribute("href")).toBe(`/operator/listings/${listingId}/calendar`);
  const listingStep = Array.from(container.querySelectorAll("li a")).find(item => item.textContent === "Listing information complete");
  expect(listingStep?.getAttribute("href")).toBe(`/operator/listings/${listingId}/calendar`);
  expect(container.textContent).toContain("Open your dates in the calendar");
  expect(container.textContent).not.toContain("Set price, capacity and open dates");
});

it("offers Stripe first for a supported country while keeping direct payouts one click away", async () => {
  const supported = { ...status, stripe: { connected: false }, business: { ...status.business, country: "CA" }, allowedPaymentCountries: ["CA"] };
  fetchMock.mockImplementation(async () => new Response(JSON.stringify(supported)));
  await renderPage();
  expect(button("Start secure payment setup").disabled).toBe(false);
  expect(container.textContent).not.toContain("paid directly by VakayGo");
  expect(container.querySelector(`a[href="/operator/payouts?listingId=${listingId}"]`)?.textContent).toBe("Prefer Wise, PayPal or bank transfer?");
  expect(container.textContent).toContain("Payment setup is available for your saved country of registration");
});

it("requires saved company details before connecting even when both countries are enabled", async () => {
  const configured = { ...status, business: { ...status.business, country: "CA" }, allowedPaymentCountries: ["CA", "US"] };
  fetchMock.mockImplementation(async () => new Response(JSON.stringify(configured)));
  await renderPage();
  expect(button("Continue secure payment setup").disabled).toBe(false);
  const select = container.querySelector("select")!;
  await act(async () => { select.value = "US"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(button("Continue secure payment setup").disabled).toBe(true);
  expect(container.textContent).toContain("Save your company details before continuing");
  expect(fetchMock.mock.calls.every(call => !call[1]?.method || call[1].method === "GET")).toBe(true);
  await act(async () => { select.value = "CA"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(button("Continue secure payment setup").disabled).toBe(false);
});

it("keeps payment setup closed when country configuration is missing while allowing verification refresh", async () => {
  const unconfigured = { ...status, allowedPaymentCountries: undefined };
  fetchMock.mockImplementation(async () => new Response(JSON.stringify(unconfigured)));
  await renderPage();
  expect(button("Continue secure payment setup").disabled).toBe(true);
  await act(async () => button("Refresh verification status").click());
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(fetchMock).toHaveBeenLastCalledWith(`/api/operator/onboarding/${listingId}?refresh=1`, expect.objectContaining({ cache: "no-store" }));
  expect(container.textContent).toContain("Verification status refreshed");
});

it("renders the exact operator terms revision with its prior draft archive and fee, payout and refund responsibilities", async () => {
  await act(async () => root.render(<OperatorTermsPage />));
  expect(container.textContent).toContain(`Version ${OPERATOR_TERMS_VERSION}`);
  expect(container.querySelector(`a[href="${PREVIOUS_OPERATOR_TERMS_PATH}"]`)).not.toBeNull();
  expect(container.textContent).toContain("A previous acceptance does not count as acceptance of this revision");
  expect(container.textContent).toContain("Operator commission");
  expect(container.textContent).toContain("Payments and payouts");
  expect(container.textContent).toContain("Cancellations and refunds");
});

it("preserves company drafts through a refresh failure and re-enables actions only after recovery", async () => {
  await renderPage(); const legalName = container.querySelector("input")!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(legalName, "Unsaved Company Draft"); legalName.dispatchEvent(new Event("input", { bubbles: true })); });
  fetchMock.mockRejectedValueOnce(new Error("Current status unavailable"));
  await act(async () => window.dispatchEvent(new Event("focus")));
  expect(container.querySelector("input")!.value).toBe("Unsaved Company Draft");
  expect(button("Save company details").disabled).toBe(true);
  expect(container.textContent).not.toContain("This listing is eligible for online bookings");
  await act(async () => button("Try loading status again").click());
  expect(container.querySelector("input")!.value).toBe("Unsaved Company Draft");
  expect(button("Save company details").disabled).toBe(false);
  expect(container.querySelector('[role="alert"]')).toBeNull();
});

it("ignores an older ready refresh after a newer ownership denial", async () => {
  await renderPage(); let resolveOld!: (response: Response) => void;
  fetchMock.mockImplementationOnce(() => new Promise<Response>(resolve => { resolveOld = resolve; })).mockResolvedValueOnce(new Response(JSON.stringify({ error: "Ownership changed" }), { status: 403 }));
  await act(async () => window.dispatchEvent(new Event("focus")));
  await act(async () => window.dispatchEvent(new Event("pageshow")));
  expect(container.querySelector("form")).toBeNull();
  await act(async () => resolveOld(new Response(JSON.stringify({ ...status, eligible: true, requirements: { ...status.requirements, payments: true } }))));
  expect(container.querySelector("form")).toBeNull();
  expect(container.textContent).not.toContain("This listing is eligible for online bookings");
});

it("keeps a draft separate from newer company details and requires review before saving again", async () => {
  await renderPage();
  expect(container.querySelector("details")?.textContent).toContain(`Version ${OPERATOR_TERMS_VERSION}`);
  const latest = { ...status, business: { ...status.business, legalName: "New saved company" } };
  fetchMock.mockResolvedValueOnce(Response.json(latest));
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  expect(container.querySelector("input")!.value).toBe(status.business.legalName);
  expect(button("Save company details").disabled).toBe(true);
  await act(async () => { container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(fetchMock).toHaveBeenCalledTimes(2);
  await act(async () => button("Replace draft with saved details").click());
  expect(container.querySelector("input")!.value).toBe(latest.business.legalName);
  for (const check of container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')) expect(check.checked).toBe(false);
});

it("handles a company conflict at save time without replaying acceptance or overwriting another tab", async () => {
  await renderPage();
  fetchMock.mockResolvedValueOnce(Response.json({ error: "Company details changed" }, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ ...status, business: { ...status.business, country: "CA" } }));
  await act(async () => { container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(fetchMock.mock.calls.filter(([, opts]) => opts?.method === "PATCH")).toHaveLength(1);
  expect(JSON.parse(fetchMock.mock.calls[1][1].body).expectedBusiness).toEqual(status.business);
  expect(button("Save company details").disabled).toBe(true);
  expect(button("Replace draft with saved details")).toBeDefined();
  expect(container.textContent).not.toContain("Business information saved");
});

it("offers recovery when onboarding status cannot load initially", async () => {
  fetchMock.mockRejectedValueOnce(new Error("Status unavailable"));
  await renderPage();
  expect(container.querySelector("form")).toBeNull();
  await act(async () => button("Try loading status again").click());
  expect(container.querySelector("input")!.value).toBe("Example Company");
  expect(button("Save company details").disabled).toBe(false);
});

it("clears consent for a refreshed terms version while preserving the company draft and requiring the new checkbox", async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ ...status, termsVersion: "2026-09-06" }));
  await renderPage();
  const legalName = container.querySelector("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(legalName, "Unsaved Company Draft");
    legalName.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[1].checked).toBe(true);
  fetchMock.mockResolvedValueOnce(Response.json({ ...status, requirements: { ...status.requirements, terms: false } }));
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  expect(container.querySelector("input")!.value).toBe("Unsaved Company Draft");
  expect(container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[1].checked).toBe(false);
  await act(async () => { container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("accept the current operator terms");

  await act(async () => { container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[1].click(); });
  await act(async () => { container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  const saved = fetchMock.mock.calls.find(call => call[1]?.method === "PATCH")!;
  expect(JSON.parse(saved[1].body)).toMatchObject({ termsAccepted: true, termsVersion: OPERATOR_TERMS_VERSION, business: { legalName: "Unsaved Company Draft" } });
});

it("never treats an older pending save as acceptance of a newly refreshed terms version", async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ ...status, termsVersion: "2026-09-06" }));
  await renderPage();
  let resolveSave!: (response: Response) => void;
  fetchMock.mockImplementationOnce(() => new Promise<Response>(resolve => { resolveSave = resolve; }));
  await act(async () => { container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toMatchObject({ termsAccepted: true, termsVersion: "2026-09-06" });
  fetchMock.mockResolvedValueOnce(Response.json({ ...status, requirements: { ...status.requirements, terms: false } }));
  await act(async () => { window.dispatchEvent(new Event("pageshow")); });
  await act(async () => { resolveSave(Response.json({ ...status, termsVersion: "2026-09-06" })); });
  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[1].checked).toBe(false);
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("operator terms changed");
  expect(container.textContent).not.toContain("Business information saved");
});
