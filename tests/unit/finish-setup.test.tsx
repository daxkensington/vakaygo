import React, { act, Suspense } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("next/link", () => ({ default: ({ children, ...props }: React.ComponentProps<"a">) => React.createElement("a", props, children) }));
const auth = vi.hoisted(() => ({ user: { email: "someone@example.invalid" } as { email: string } | null, signOut: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth-context", () => ({ useAuth: () => auth }));
import FinishSetupPage from "@/app/operator/setup/[listingId]/page";
import OperatorTermsPage from "@/app/operator/onboarding/terms/page";
import { ALLOWED_PAYOUT_CURRENCIES, validatePayoutProfileInput } from "@/server/payout-profiles";
import { PAYOUT_CURRENCY_OPTIONS } from "@/lib/payout-options";
import { OPERATOR_TERMS_VERSION } from "@/lib/operator-terms";

const listingId = "20000000-0000-4000-8000-000000000001";
const noGaps = { price: false, capacity: false, policy: false, openDates: false, unit: false };
const base = {
  listingId, canManage: true, eligible: false, bookingsEnabled: true, reason: "onboarding_incomplete",
  listing: { title: "Synthetic Tours", slug: "synthetic-tours", islandSlug: "grenada", status: "active" },
  requirements: { claim: true, business: false, representative: false, terms: false, listing: false, payments: false, activation: false },
  business: { legalName: "", country: "", address: "", representativeName: "" }, termsVersion: OPERATOR_TERMS_VERSION, acceptedTermsVersion: null,
  allowedPaymentCountries: ["CA"], stripe: { connected: false }, listingGaps: { ...noGaps, price: true, unit: true },
};
const company = { legalName: "Synthetic Tours Ltd", country: "GD", address: "1 Example Road", representativeName: "Sam Example" };
const companyDone = { business: true, representative: true, terms: true };
const editable = { type: "tour", priceAmount: null, priceUnit: null, maxGuests: 8, cancellationPolicy: "moderate" };
type State = typeof base & { payoutProfile?: { status: string; revoked: boolean; taxDetailsComplete: boolean; note?: string | null } };
let status: State; let listing: typeof editable | Record<string, unknown>;
let onWrite: (url: string, body: Record<string, unknown>) => Response | void;
let writes: { url: string; method: string; body: Record<string, unknown> }[];
let container: HTMLDivElement; let root: Root;
beforeEach(() => {
  vi.stubGlobal("React", React); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  status = structuredClone(base); listing = { ...editable }; writes = []; onWrite = () => undefined;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method && init.method !== "GET") {
      const body = JSON.parse(String(init.body)); writes.push({ url, method: init.method, body });
      return onWrite(url, body) || Response.json({ success: true });
    }
    return Response.json(url.includes("/onboarding/") ? status : { listing });
  }));
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });
const render = async () => { const params = Promise.resolve({ listingId }); await act(async () => root.render(<Suspense fallback=""><FinishSetupPage params={params} /></Suspense>)); };
const part = (name: string) => container.querySelector<HTMLElement>(`section[aria-label="${name}"]`);
const control = (scope: Element, text: string) => Array.from(scope.querySelectorAll("label")).find(item => item.textContent?.startsWith(text))!.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>("input,select,textarea")!;
const type = async (element: HTMLElement, value: string) => act(async () => {
  const proto = element instanceof HTMLSelectElement ? HTMLSelectElement : element instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
  Object.getOwnPropertyDescriptor(proto.prototype, "value")!.set!.call(element, value);
  element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
});
const click = async (element: HTMLElement) => act(async () => element.click());
const submit = async (scope: Element) => act(async () => { scope.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
const labels = (scope: Element) => Array.from(scope.querySelectorAll("label")).map(item => item.textContent);

it("asks for the missing price with the group size on file beside it, then shows what travelers will book", async () => {
  status.requirements = { ...status.requirements, ...companyDone }; status.business = company;
  await render();
  expect(container.textContent).toContain("Two things left");
  const price = part("Your price")!;
  expect(Array.from(price.querySelectorAll("label")).map(item => item.childNodes[0].textContent)).toEqual(["Price in US dollars", "Per", "Most guests per booking"]);
  expect(control(price, "Most guests").value).toBe("8");
  expect(price.textContent).toContain("You can set a different daily limit in your calendar.");
  expect(part("Your company")).toBeNull();
  expect(price.textContent).toContain("VakayGo keeps 15% of each booking. Listing is free.");
  await type(control(price, "Price in US dollars"), "80");
  expect(control(price, "Per").value).toBe("");
  expect(price.textContent).not.toContain("estimated earnings");
  await submit(price);
  expect(writes).toEqual([]);
  await type(control(price, "Per"), "person");
  // The same commission the terms and the listing page state.
  expect(price.textContent).toContain("Before promotions, your estimated earnings are $68.00 per person.");
  onWrite = () => { status.requirements.listing = true; status.listingGaps = noGaps; listing = { ...editable, priceAmount: "80.00", priceUnit: "person" }; };
  await submit(price);
  // The policy is already set, so it is never sent back.
  expect(writes).toEqual([{ url: `/api/listings/${listingId}/update`, method: "PATCH", body: { expectedPrice: { amount: null, currency: null, unit: null }, expectedMaxGuests: 8, priceAmount: 80, priceUnit: "person", maxGuests: 8 } }]);
  expect(part("Your price")).toBeNull(); expect(container.textContent).toContain("One thing left");
  const onFile = part("What travelers can book")!;
  expect(onFile.textContent).toContain("$80.00 per person · Estimated earnings of $68.00 before promotions"); expect(onFile.textContent).toContain("Up to 8 guests per booking. Your calendar sets the daily limit.");
  expect(onFile.textContent).toContain("The next 90 days are open unless you block them");
  // The whole refund rule, not only its first line.
  expect(onFile.textContent).toContain("50% refund from 5 days to more than 24 hours before start.");
  expect(onFile.textContent).not.toContain("Different groups"); // a price per person
  expect(onFile.querySelector("a")?.getAttribute("href")).toBe(`/operator/listings/${listingId}/calendar`);
});

it("previews service details, fills only selected fields and requires a separate save with the displayed original values", async () => {
  listing = { ...editable, type: "transfer", priceCurrency: "USD" };
  await render();
  const price = part("Your price")!;
  const button = (text: string) => Array.from(price.querySelectorAll("button")).find(b => b.textContent === text)!;
  await click(button("Describe your service"));
  const description = "USD 80 per trip, up to 4 passengers, closed Sundays";
  await type(control(price, "Public service details"), description);
  onWrite = () => Response.json({ listingId, currency: "USD", engine: "ai", calendarMentioned: true,
    draft: { priceAmount: 80, priceUnit: "trip", maxGuests: 4 } });
  await click(button("Preview fields"));
  expect(control(price, "Price in US dollars").value).toBe("");
  const replace = control(price, "Maximum passengers") as HTMLInputElement;
  expect(replace.checked).toBe(false);
  for (const box of price.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')) if (!box.checked) await click(box);
  await click(button("Fill selected fields"));
  expect(control(price, "Price in US dollars").value).toBe("80");
  expect(control(price, "Per").value).toBe("trip");
  expect(control(price, "Most passengers").value).toBe("4");
  expect(price.textContent).toContain("change the daily limit to 4");
  expect(writes).toEqual([{ url: `/api/operator/listings/${listingId}/service-draft`, method: "POST", body: { description } }]);
  onWrite = () => undefined;
  await submit(price);
  expect(writes).toHaveLength(2);
  expect(writes[1]).toEqual({ url: `/api/listings/${listingId}/update`, method: "PATCH", body: {
    expectedMaxGuests: 8, expectedPrice: { amount: null, currency: "USD", unit: null },
    priceAmount: 80, priceUnit: "trip", maxGuests: 4,
  } });
});

it("lets the owner correct a price that came with the listing", async () => {
  status.requirements = { ...status.requirements, ...companyDone, listing: true }; Object.assign(status, { business: company, listingGaps: noGaps });
  listing = { ...editable, priceAmount: "350.00", priceUnit: "trip", maxGuests: 10 };
  await render();
  await click(Array.from(part("What travelers can book")!.querySelectorAll("button")).find(button => button.textContent === "Change price or guests")!);
  const form = part("What travelers can book")!;
  expect(control(form, "Price").value).toBe("350"); expect(control(form, "Per").value).toBe("trip"); expect(control(form, "Cancellation policy").value).toBe("moderate");
  expect(form.textContent).toContain("50% refund from 5 days to more than 24 hours before start. No refund at 24 hours or less before start.");
  await type(control(form, "Price"), "420"); await type(control(form, "Most guests"), "6");
  onWrite = () => { listing = { ...editable, priceAmount: "420.00", priceUnit: "trip", maxGuests: 6 }; };
  await submit(form);
  expect(writes[0].body).toEqual({ expectedPrice: { amount: 350, currency: null, unit: "trip" }, expectedMaxGuests: 10, priceAmount: 420, priceUnit: "trip", maxGuests: 6, cancellationPolicy: "moderate" });
  expect(part("What travelers can book")!.querySelector("form")).toBeNull(); expect(part("What travelers can book")!.textContent).toContain("$420.00 per trip");
});

it("says that a price for the whole trip does not keep other groups off that day", async () => {
  status.requirements = { ...status.requirements, ...companyDone, listing: true }; Object.assign(status, { business: company, listingGaps: noGaps });
  listing = { ...editable, type: "excursion", priceAmount: "350.00", priceUnit: "trip", maxGuests: 10, openDays: 12 };
  await render();
  const onFile = part("What travelers can book")!;
  expect(onFile.textContent).toContain("Up to 10 guests per booking. Your calendar sets the daily limit. Different groups can share the day’s spots.");
  expect(onFile.textContent).toContain("12 of the next 90 days are open");
  await click(onFile.querySelector("button")!);
  expect(part("What travelers can book")!.textContent).toContain("If you take only one group a day, block the day once it is booked.");
  await type(control(part("What travelers can book")!, "Per"), "person"); expect(part("What travelers can book")!.textContent).not.toContain("only one group a day");
});

it("goes on with the saved price when the page cannot be read again, so the old one is never written back", async () => {
  status.requirements = { ...status.requirements, ...companyDone, listing: true }; Object.assign(status, { business: company, listingGaps: noGaps });
  listing = { ...editable, priceAmount: "350.00", priceUnit: "group", maxGuests: 10 };
  await render();
  const change = () => click(Array.from(part("What travelers can book")!.querySelectorAll("button")).find(button => button.textContent === "Change price or guests")!);
  await change(); await type(control(part("What travelers can book")!, "Price"), "420");
  onWrite = () => { const save = vi.mocked(fetch).getMockImplementation()!; vi.mocked(fetch).mockImplementation(async (url, init) => { if (!init?.method) throw new TypeError("Failed to fetch"); return save(url, init); }); };
  await submit(part("What travelers can book")!);
  expect(container.querySelector('[role="alert"]')?.textContent).toBe("Failed to fetch"); expect(part("What travelers can book")!.textContent).toContain("$420.00 per group");
  await change(); await type(control(part("What travelers can book")!, "Most guests"), "6"); await submit(part("What travelers can book")!);
  expect(writes.map(write => write.body)).toEqual([expect.objectContaining({ priceAmount: 420, maxGuests: 10 }), expect.objectContaining({ priceAmount: 420, maxGuests: 6 })]);
});

it.each([false, true])("preserves a typed price during a payout refresh and guards concurrent changes (%s)", async changed => {
  status.requirements = { ...status.requirements, ...companyDone }; Object.assign(status, { business: company, listingGaps: { ...noGaps, price: true, unit: true, openDates: true } });
  await render();
  await type(control(part("Your price")!, "Price in US dollars"), "80");
  const pay = part("How you get paid")!;
  await type(control(pay, "Wise email"), "pay@example.invalid"); await type(control(pay, "Tax number"), "TIN-1");
  await click(pay.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[1]);
  onWrite = () => {
    if (changed) listing = { ...editable, maxGuests: 6 };
    status.payoutProfile = { status: "pending_review", revoked: false, taxDetailsComplete: true };
    status.listingGaps = { ...noGaps, price: true, unit: true };
  };
  await submit(pay);
  expect(writes).toHaveLength(1);
  expect(part("How you get paid")).toBeNull();
  expect(control(part("Your price")!, "Price in US dollars").value).toBe("80");
  expect(part("Your price")!.textContent?.includes("The saved details have changed")).toBe(changed);
  await type(control(part("Your price")!, "Per"), "person");
  await submit(part("Your price")!);
  expect(writes).toHaveLength(changed ? 1 : 2);
});

it("shows the other cars and the round trip beside a transfer price that is already on file, per passenger when it is", async () => {
  status.requirements = { ...status.requirements, ...companyDone, listing: true }; Object.assign(status, { business: company, listingGaps: noGaps });
  listing = { ...editable, type: "transfer", priceAmount: "50.00", priceUnit: "trip", maxGuests: 4 };
  await render();
  expect(part("What travelers can book")!.textContent).toContain("This is your price for a sedan, one way. Travelers can also choose an SUV ($70.00), a minivan ($85.00) or a luxury car ($110.00). A round trip costs 1.8 times as much.");
  await act(async () => root.unmount()); root = createRoot(container);
  listing = { ...listing, priceUnit: "person" };
  await render();
  expect(part("What travelers can book")!.textContent).toContain("This is your price for each passenger in a sedan, one way. Travelers can also choose an SUV ($70.00), a minivan ($85.00) or a luxury car ($110.00), also for each passenger.");
  await act(async () => root.unmount()); root = createRoot(container);
  listing = { ...listing, type: "transport", priceUnit: "day" };
  await render(); expect(part("What travelers can book")!.textContent).toContain("Travelers can only book one day at a time for now.");
});

it("promises a restaurant table requests, not paid bookings", async () => {
  listing = { ...editable, type: "dining", priceUnit: "meal", maxGuests: 40 };
  await render();
  const price = part("Your price")!; await type(control(price, "Price"), "25");
  expect(price.textContent).toContain("They send you a table request, which costs nothing: not for them, and not for you.");
  expect(price.textContent).not.toMatch(/keeps|receive|the day is full/); expect(labels(price).at(-1)).toBe("Largest group you can seat");
  onWrite = () => { status.requirements.listing = true; status.listingGaps = noGaps; listing = { ...listing, priceAmount: "25.00" }; };
  await submit(price);
  const onFile = part("What travelers can book")!;
  expect(onFile.textContent).toContain("This is what travelers will see. Is it right?"); expect(onFile.textContent).toContain("$25.00 per meal as your usual price");
  expect(onFile.textContent).toContain("Travelers send you a table request, for up to 40 guests."); expect(onFile.textContent).not.toMatch(/receive|refund/i);
});

it("tells a transfer business what its one price turns into", async () => {
  listing = { ...editable, type: "transfer", maxGuests: 4 };
  await render();
  const price = part("Your price")!;
  expect(price.textContent).not.toContain("1.4 times that");
  await type(control(price, "Per"), "trip");
  expect(price.textContent).toContain("1.4 times that"); await type(control(price, "Price"), "45");
  expect(price.textContent).toContain("your price for a sedan, one way. Travelers can also choose an SUV ($63.00), a minivan ($76.50) or a luxury car ($99.00). A round trip costs 1.8 times as much.");
  expect(labels(price).at(-1)).toBe("Most passengers per booking");
  expect(price.textContent).toContain("This is also the default number of spots per day");
});

it("counts guests a night, not a day, for a place to stay", async () => {
  status.listingGaps = { ...noGaps, capacity: true }; listing = { ...editable, type: "stay", priceAmount: "200", priceUnit: "night", maxGuests: null };
  await render();
  expect(labels(part("Your group size")!).at(-1)).toBe("Most guests who can stay"); expect(container.textContent).not.toContain("the day is full");
});

it("asks for the group size with the saved price filled in, so the owner sees both", async () => {
  status.listingGaps = { ...noGaps, capacity: true }; listing = { ...editable, priceAmount: "85.00", priceUnit: "person", maxGuests: null };
  await render();
  const size = part("Your group size")!;
  expect(size.textContent).toContain("The price below is the one we have for you. Change it if it isn't right.");
  expect(control(size, "Price").value).toBe("85"); expect(control(size, "Most guests").value).toBe("");
  await type(control(size, "Most guests"), "12"); await submit(size);
  expect(writes[0].body).toEqual({ expectedPrice: { amount: 85, currency: null, unit: "person" }, expectedMaxGuests: null, priceAmount: 85, priceUnit: "person", maxGuests: 12 });
});

it("starts with company details and keeps the guide on the same form without discarding edits", async () => {
  await render();
  const form = part("Your company")!;
  expect(container.querySelector("section")).toBe(form);
  expect(container.querySelector("#company-details")?.contains(form)).toBe(true);
  await type(control(form, "Legal company"), "My draft name");
  const choose = (label: string) => click(Array.from(container.querySelectorAll("button")).find(button => button.textContent === label)!);
  await choose("Ask the AI setup guide");
  await choose("Business details");
  expect(container.querySelector('a[href="#company-details"]')?.textContent).toBe("Business details");
  expect(control(form, "Legal company").value).toBe("My draft name");
  expect(writes).toEqual([]);
});

it("keeps an unsaved price when the owner completes the first company step", async () => {
  status.business = company;
  await render();
  await type(control(part("Your price")!, "Price in US dollars"), "95");
  const form = part("Your company")!;
  for (const box of form.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')) await click(box);
  onWrite = () => { Object.assign(status.requirements, companyDone); };
  await submit(form);
  expect(part("Your company")).toBeNull();
  expect(container.querySelectorAll("#company-details")).toHaveLength(1);
  expect(control(part("Your price")!, "Price in US dollars").value).toBe("95");
  expect(writes.map(item => item.url)).toEqual([`/api/operator/onboarding/${listingId}`]);
});

it("fills only empty company fields on request and requires fresh review without saving anything", async () => {
  const baseFetch = vi.mocked(fetch).getMockImplementation()!;
  const url = `/api/operator/onboarding/${listingId}/company-details`;
  let resolveDetails!: (response: Response) => void;
  const pending = new Promise<Response>(resolve => { resolveDetails = resolve; });
  vi.mocked(fetch).mockImplementation(async (path, init) => {
    if (path === url) return Response.json({ sources: [{ id: "first", title: "City tour" }, { id: "second", title: "Harbour tour" }] });
    if (path === url + "?source=second") return pending;
    return baseFetch(path, init);
  });
  status.business.country = "BB";
  await render();
  const form = part("Your company")!;
  const button = form.querySelector("button")!;
  expect(button.textContent).toBe("Fill empty company fields");
  expect(button.disabled).toBe(true);
  await type(control(form, "Reuse company"), "second");
  expect(control(form, "Legal company").value).toBe("");
  expect(fetch).not.toHaveBeenCalledWith(url + "?source=second", expect.anything());
  const boxes = form.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
  await click(boxes[0]); await click(boxes[1]);
  await click(button);
  expect(fetch).toHaveBeenCalledWith(url + "?source=second", expect.objectContaining({ cache: "no-store" }));
  await type(control(form, "Legal company"), "Keep this name");
  await act(async () => resolveDetails(Response.json({ business: company })));
  expect(control(form, "Legal company").value).toBe("Keep this name");
  expect(control(form, "Country or territory").value).toBe("BB");
  expect(control(form, "Registered business").value).toBe(company.address);
  expect(control(form, "Your full name").value).toBe(company.representativeName);
  expect(Array.from(boxes, box => box.checked)).toEqual([false, false]);
  expect(form.textContent).toContain("Review the company details");
  expect(writes).toEqual([]);
  await click(boxes[0]); await click(boxes[1]); await submit(form);
  expect(writes).toEqual([{ url: `/api/operator/onboarding/${listingId}`, method: "PATCH", body: {
    business: { ...company, legalName: "Keep this name", country: "BB" },
    expectedBusiness: { ...base.business, country: "BB" },
    authorityAccepted: true, termsAccepted: true, termsVersion: OPERATOR_TERMS_VERSION,
  } }]);
});

it("keeps manual company entry available if a previously verified source is unavailable", async () => {
  const baseFetch = vi.mocked(fetch).getMockImplementation()!;
  vi.mocked(fetch).mockImplementation(async (path, init) => {
    if (String(path).endsWith("/company-details")) return Response.json({ sources: [{ id: "first", title: "City tour" }] });
    if (String(path).endsWith("?source=first")) return Response.json({}, { status: 404 });
    return baseFetch(path, init);
  });
  await render();
  const form = part("Your company")!;
  expect(form.textContent).toContain("Same company as City tour?");
  await click(form.querySelector("button")!);
  expect(form.querySelector('[role="alert"]')?.textContent).toContain("enter them below");
  expect(control(form, "Legal company").value).toBe("");
  await type(control(form, "Legal company"), "My company");
  expect(control(form, "Legal company").value).toBe("My company");
  expect(writes).toEqual([]);
});

it("asks a business that accepted earlier terms only to accept the new version", async () => {
  status.requirements = { ...status.requirements, business: true, representative: true, listing: true }; status.business = company;
  Object.assign(status, { acceptedTermsVersion: "2026-09-06", listingGaps: noGaps });
  await render();
  const terms = part("The operator terms")!;
  expect(terms.textContent).toContain("updated after you accepted them"); expect(labels(terms)).toHaveLength(2);
  expect(terms.textContent).toContain("1 Example Road, Grenada");
  const standalone = document.createElement("div");
  standalone.innerHTML = renderToStaticMarkup(<OperatorTermsPage />);
  standalone.querySelector("a")!.remove();
  standalone.querySelector("h1")!.remove();
  const details = terms.querySelector("details")!;
  await click(details.querySelector("summary")!);
  expect(details.open).toBe(true);
  expect(details.querySelector("div")?.textContent).toEqual(standalone.textContent);
  expect(terms.querySelector('a[href="/operator/onboarding/terms"]')?.getAttribute("target")).toBe("_blank");
  const boxes = terms.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
  expect([boxes[0].checked, boxes[1].checked]).toEqual([true, false]);
  await click(boxes[1]); await submit(terms);
  expect(writes[0]).toEqual({ url: `/api/operator/onboarding/${listingId}`, method: "PATCH", body: { business: company, expectedBusiness: company, authorityAccepted: true, termsAccepted: true, termsVersion: OPERATOR_TERMS_VERSION } });
});

it("clears the acceptance when the terms changed while the page was open", async () => {
  status.requirements = { ...status.requirements, business: true, representative: true }; status.business = company;
  await render();
  await click(part("The operator terms")!.querySelectorAll("input")[1]);
  onWrite = () => { status.termsVersion = "2027-02-01"; return Response.json({ error: "Confirm your authority and accept the current operator terms" }, { status: 400 }); };
  await submit(part("The operator terms")!);
  const terms = part("The operator terms")!;
  expect(terms.querySelector('[role="alert"]')?.textContent).toContain("accept the current operator terms");
  expect(terms.textContent).toContain("version 2027-02-01"); expect(terms.querySelectorAll("input")[1].checked).toBe(false);
  expect(terms.querySelector("details")).toBeNull();
  expect(terms.querySelectorAll("input")[1].disabled).toBe(true);
  await submit(terms);
  expect(writes).toHaveLength(1);
});

it("reloads changed company details after a conflict and requires fresh confirmations", async () => {
  status.requirements = { ...status.requirements, business: true, representative: true }; status.business = company;
  await render();
  const terms = part("The operator terms")!;
  await click(terms.querySelectorAll("input")[1]);
  onWrite = () => {
    status.business = { ...company, country: "BB", address: "2 New Road" };
    return Response.json({ error: "Company details changed" }, { status: 409 });
  };
  await submit(terms);
  expect(terms.textContent).toContain("2 New Road, Barbados");
  expect(terms.textContent).toContain("Check both boxes again");
  const boxes = terms.querySelectorAll("input");
  expect(Array.from(boxes, box => box.checked)).toEqual([false, false]);
  onWrite = () => undefined;
  await click(boxes[1]); await submit(terms);
  expect(writes).toHaveLength(1);
  await click(boxes[0]); await submit(terms);
  expect(writes[1].body).toMatchObject({ business: status.business, expectedBusiness: status.business });
});

it("blocks another attempt when a conflict cannot be refreshed", async () => {
  status.requirements = { ...status.requirements, business: true, representative: true }; status.business = company;
  await render();
  const terms = part("The operator terms")!;
  await click(terms.querySelectorAll("input")[1]);
  onWrite = () => {
    vi.mocked(fetch).mockRejectedValueOnce(new Error("offline"));
    return Response.json({}, { status: 409 });
  };
  await submit(terms);
  expect(terms.textContent).toContain("Reload setup");
  expect(Array.from(terms.querySelectorAll("input")).every(box => box.disabled && !box.checked)).toBe(true);
  await submit(terms);
  expect(writes).toHaveLength(1);
});

it("sends payout details the server accepts, with the company's name and country filled in", async () => {
  status.requirements = { ...status.requirements, ...companyDone, listing: true }; Object.assign(status, { business: company, listingGaps: noGaps });
  await render();
  const pay = part("How you get paid")!;
  expect(control(pay, "Name on the account").value).toBe("Synthetic Tours Ltd"); expect(control(pay, "Country where").value).toBe("GD");
  await type(control(pay, "Wise email"), "pay@example.invalid"); await type(control(pay, "Tax number"), "TIN-1");
  await click(pay.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[1]);
  onWrite = () => { status.payoutProfile = { status: "pending_review", revoked: false, taxDetailsComplete: true }; };
  await submit(pay);
  expect(writes[0]).toMatchObject({ url: "/api/operator/payout-profile", method: "PUT" });
  expect(validatePayoutProfileInput(writes[0].body)).toMatchObject({ payoutMethod: "wise", wiseRecipientEmail: "pay@example.invalid", bankAccountHolder: "Synthetic Tours Ltd", taxCountry: "GD", taxId: "TIN-1" });
  expect(container.textContent).toContain("That is everything we need from you.");
  expect(container.textContent).toContain("Once approved, check here to see if bookings are open.");
});

it("sends bank details and 'no tax number' in the shape the server accepts", async () => {
  status.requirements = { ...status.requirements, ...companyDone, listing: true }; Object.assign(status, { business: company, listingGaps: noGaps });
  await render();
  const pay = part("How you get paid")!;
  await click(pay.querySelector<HTMLInputElement>('input[value="bank_wire"]')!);
  await type(control(pay, "Bank name"), "Example Bank"); await type(control(pay, "SWIFT"), "rbttgdgd"); await type(control(pay, "Account number"), "0001 2345");
  const boxes = pay.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'); await click(boxes[0]); await click(boxes[1]);
  await submit(pay);
  expect(validatePayoutProfileInput(writes[0].body)).toMatchObject({ payoutMethod: "bank_wire", bankCountry: "GD", bankSwiftBic: "RBTTGDGD", bankAccountNumber: "00012345", taxId: null });
});

it("takes a payout-only owner to the choices and keeps each provider's email separate", async () => {
  status.requirements = { ...status.requirements, ...companyDone, listing: true };
  Object.assign(status, { business: company, listingGaps: noGaps });
  await render();
  const pay = part("How you get paid")!;
  expect(container.querySelector('a[href="#payout-details"]')).not.toBeNull();
  expect(pay.querySelector("#payout-details")).not.toBeNull();
  expect(pay.textContent).toContain("weekly payout review. Transfers are sent separately.");
  expect(pay.textContent).not.toContain("We pay out weekly");
  expect(pay.querySelectorAll('input[type="radio"]')).toHaveLength(3);
  await type(control(pay, "Wise email"), "wise@example.invalid");
  await type(control(pay, "Tax number"), "TIN-1");
  const confirm = pay.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[1];
  await click(confirm);
  const choose = (method: string) => click(pay.querySelector<HTMLInputElement>(`input[value="${method}"]`)!);
  await choose("paypal");
  expect(control(pay, "PayPal email").value).toBe("");
  expect(confirm.checked).toBe(false);
  await submit(pay);
  expect(writes).toEqual([]);
  await type(control(pay, "PayPal email"), "paypal@example.invalid");
  await choose("wise");
  expect(control(pay, "Wise email").value).toBe("wise@example.invalid");
  await choose("paypal");
  expect(control(pay, "PayPal email").value).toBe("paypal@example.invalid");
  expect(decodeURIComponent(pay.querySelector("a")!.getAttribute("href")!)).toBe(`mailto:support@vakaygo.com?subject=Payout setup help for listing ${listingId}`);
  await click(confirm); await submit(pay);
  expect(validatePayoutProfileInput(writes[0].body)).toMatchObject({ payoutMethod: "paypal", paypalEmail: "paypal@example.invalid", wiseRecipientEmail: null });
});

it.each([[false, true], [true, false]])("keeps activation closed if launch (%s) or payment readiness (%s) is missing", async (launch, payments) => {
  status.requirements = { ...status.requirements, ...companyDone, listing: true, payments };
  Object.assign(status, { bookingsEnabled: launch, business: company, listingGaps: noGaps,
    payoutProfile: { status: "verified", revoked: false, taxDetailsComplete: true } });
  await render();
  expect(container.textContent).toContain("Bookings are still closed");
  expect(part("Open for bookings")).toBeNull();
  expect(container.querySelector('a[href="#payout-details"]')).toBeNull();
  expect(writes).toEqual([]);
});

it("says at the company's country already that payouts to US taxpayers are not possible yet", async () => {
  await render();
  const form = part("Your company")!; expect(form.textContent).not.toContain("United States yet");
  await type(control(form, "Country or territory"), "US");
  expect(form.querySelector('[role="alert"]')?.textContent).toContain("cannot pay out to businesses that pay tax in the United States yet"); expect(form.querySelector("button")!.disabled).toBe(false);
  await type(control(form, "Country or territory"), "GD"); expect(form.querySelector('[role="alert"]')).toBeNull();
});

it("tells a US taxpayer up front instead of letting the form fail", async () => {
  status.requirements = { ...status.requirements, ...companyDone, listing: true }; Object.assign(status, { business: { ...company, country: "US" }, listingGaps: noGaps });
  await render();
  const pay = part("How you get paid")!;
  expect(pay.textContent).toContain("cannot pay out to businesses that pay tax in the United States yet");
  expect(pay.querySelector("button")!.disabled).toBe(true); await submit(pay); expect(writes).toEqual([]);
});

it("keeps what was typed in one part when another part is saved", async () => {
  await render();
  await type(control(part("How you get paid")!, "Wise email"), "pay@example.invalid");
  await type(control(part("Your price")!, "Price in US dollars"), "80");
  await type(control(part("Your price")!, "Per"), "person");
  onWrite = () => { status.requirements.listing = true; status.listingGaps = noGaps; };
  await submit(part("Your price")!);
  expect(control(part("How you get paid")!, "Wise email").value).toBe("pay@example.invalid");
});

it("asks for the current payment provider state, so a finished Stripe business is not shown as unfinished", async () => {
  status.requirements = { ...status.requirements, ...companyDone, listing: true, payments: true }; Object.assign(status, { business: { ...company, country: "CA" }, stripe: { connected: true }, listingGaps: noGaps });
  await render();
  expect(vi.mocked(fetch)).toHaveBeenCalledWith(`/api/operator/onboarding/${listingId}?refresh=1`, expect.objectContaining({ cache: "no-store" }));
  expect(part("How you get paid")).toBeNull(); expect(part("Open for bookings")).not.toBeNull();
});

it("sends rejected payouts and Stripe countries to the pages that handle them", async () => {
  status.payoutProfile = { status: "rejected", revoked: false, taxDetailsComplete: true, note: "The account name is not the company's." };
  await render(); expect(part("How you get paid")!.textContent).toContain("Our team wrote: The account name is not the company's."); expect(part("How you get paid")!.querySelector("a")?.getAttribute("href")).toBe(`/operator/payouts?listingId=${listingId}`);
  await act(async () => root.unmount()); root = createRoot(container);
  delete status.payoutProfile; status.business = { ...company, country: "CA" };
  await render(); expect(part("How you get paid")!.querySelector("a")?.getAttribute("href")).toBe(`/operator/onboarding/${listingId}#payments`);
});

it("opens the listing only when the business presses the button, and never claims it is live while it is not", async () => {
  status.requirements = { ...status.requirements, ...companyDone, listing: true, payments: true }; Object.assign(status, { business: company, listingGaps: noGaps });
  await render(); expect(writes).toEqual([]); expect(container.textContent).not.toContain("is live");
  onWrite = () => { status.requirements.activation = true; status.eligible = true; };
  await submit(part("Open for bookings")!);
  expect(writes).toEqual([{ url: `/api/operator/onboarding/${listingId}`, method: "POST", body: { action: "activate" } }]);
  expect(container.textContent).toContain("Your listing is live"); expect(container.querySelector('a[href="/grenada/synthetic-tours"]')).not.toBeNull();
});

it("shows no forms for an unclaimed, paused or refused listing", async () => {
  status.requirements.claim = false;
  await render(); expect(container.querySelector("form")).toBeNull(); expect(container.querySelector(`a[href="/operator/claim/${listingId}"]`)).not.toBeNull();
  await act(async () => root.unmount()); root = createRoot(container);
  status.requirements.claim = true; status.reason = "suspended";
  await render(); expect(container.querySelector("form")).toBeNull(); expect(container.textContent).toContain("on hold");
  await act(async () => root.unmount()); root = createRoot(container);
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "Business onboarding is temporarily unavailable" }, { status: 503 })));
  await render(); expect(container.querySelector("form")).toBeNull(); expect(container.textContent).toContain("temporarily unavailable");
});

it("offers the way to the right account when this one does not own the listing", async () => {
  const assign = vi.fn(); vi.spyOn(window, "location", "get").mockReturnValue({ assign } as unknown as Location);
  for (const [status, body] of [[403, { error: "You do not own this listing" }], [403, { error: "Business account required", code: "role_required" }]] as const) {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(body, { status })));
    await render();
    expect(container.querySelector("h1")?.textContent).toBe("This listing is on another account"); expect(container.textContent).toContain("signed in as someone@example.invalid");
    await click(container.querySelector("button")!);
    expect(assign).toHaveBeenLastCalledWith(`/auth/signin?method=email&next=${encodeURIComponent(`/operator/setup/${listingId}`)}`);
    await act(async () => root.unmount()); root = createRoot(container);
  }
  expect(auth.signOut).toHaveBeenCalledTimes(2);
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "Verify your email before managing a business.", code: "email_unverified" }, { status: 403 })));
  await render(); expect(container.textContent).toContain("Verify your email"); expect(container.textContent).not.toContain("another account");
  vi.restoreAllMocks();
});

it("offers exactly the currencies the server accepts", () => {
  expect(PAYOUT_CURRENCY_OPTIONS.map(option => option.code).sort()).toEqual([...ALLOWED_PAYOUT_CURRENCIES].sort());
});
