import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ServiceDraft } from "@/components/operator/service-draft";
import { PRICE_UNITS_BY_TYPE } from "@/lib/listing-price-units";
import { serviceFacts } from "@/lib/service-draft";

const request = vi.fn<typeof fetch>();
const apply = vi.fn();
const submit = vi.fn();
const props = {
  listingId: "test/transfer", listingType: "transfer", currency: "CAD",
  price: "", unit: "", guests: "", disabled: false, onApply: apply,
};
const description = "Airport ride, CAD 52.75 per trip, up to 4 passengers";
const preview = {
  listingId: props.listingId, currency: props.currency, engine: "ai", calendarMentioned: false,
  draft: { priceAmount: 52.75, priceUnit: "trip", maxGuests: 4 },
};
let root: Root, container: HTMLDivElement;
const render = (changes: Partial<typeof props> = {}) => act(async () => {
  root.render(<form onSubmit={event => { event.preventDefault(); submit(); }}><ServiceDraft {...props} {...changes} /></form>);
});
const button = (text: string) => Array.from(container.querySelectorAll("button")).find(item => item.textContent === text)!;
const click = (node: HTMLElement) => act(async () => node.click());
const press = (text: string) => click(button(text));
const boxes = () => Array.from(container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'));
const type = (text: string) => act(async () => {
  const area = container.querySelector("textarea")!;
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, text);
  area.dispatchEvent(new Event("input", { bubbles: true }));
});
async function open(text = description) {
  await press("Describe your service");
  await type(text);
  await press("Preview fields");
}

beforeEach(() => {
  vi.stubGlobal("React", React); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  apply.mockReset(); submit.mockReset();
  request.mockReset().mockImplementation(async () => Response.json(preview));
  vi.stubGlobal("fetch", request);
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount()); container.remove();
  vi.useRealTimers(); vi.unstubAllGlobals();
});

it("previews public details on demand and fills only selected empty fields without saving", async () => {
  await render();
  expect(container.querySelector("label")).toBeNull();
  expect(button("Describe your service").getAttribute("aria-expanded")).toBe("false");
  expect(request).not.toHaveBeenCalled();
  await open();
  expect(container.querySelectorAll("form")).toHaveLength(1);
  expect(container.querySelectorAll('button:not([type="button"])')).toHaveLength(0);
  expect(container.querySelector("textarea")?.maxLength).toBe(600);
  expect(container.querySelector("textarea")?.placeholder).toContain("CAD 45 per trip");
  expect(request).toHaveBeenCalledExactlyOnceWith("/api/operator/listings/test%2Ftransfer/service-draft", expect.objectContaining({
    method: "POST", body: JSON.stringify({ description }),
  }));
  expect(container.textContent).toContain("AI preview");
  expect(boxes().map(box => box.checked)).toEqual([true, true, true]);
  expect(apply).not.toHaveBeenCalled();
  await click(boxes()[2]); await press("Fill selected fields");
  expect(apply).toHaveBeenCalledExactlyOnceWith({ price: "52.75", unit: "trip" });
  expect(container.textContent).toContain("Review the form below");
  expect(submit).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalledTimes(1);
});

it("requires opt-in to replace each existing value and never reapplies a matching value", async () => {
  await render({ price: "65.00", unit: "vehicle", guests: "4" });
  await open();
  expect(container.textContent).toContain("Current CAD 65.00 · Suggested CAD 52.75");
  expect(container.textContent).toContain("Current per vehicle · Suggested per trip");
  expect(boxes().map(box => box.checked)).toEqual([false, false, false]);
  expect(boxes()[2].disabled).toBe(true);
  expect(button("Fill selected fields").disabled).toBe(true);
  await click(boxes()[1]); await press("Fill selected fields");
  expect(apply).toHaveBeenCalledExactlyOnceWith({ unit: "trip" });
});

it.each(Object.keys(PRICE_UNITS_BY_TYPE))("uses a supported %s example the fallback guide can read", async listingType => {
  await render({ listingType, currency: "USD" });
  await press("Describe your service");
  const example = container.querySelector("textarea")!.placeholder;
  expect(serviceFacts(example, "USD", listingType).draft).toEqual({
    priceAmount: 45, priceUnit: PRICE_UNITS_BY_TYPE[listingType][0], maxGuests: 4,
  });
});

it.each(["owner@example.invalid", "https://example.invalid", "Passport: 1234", "18005550000"])("keeps private input local (%s)", async text => {
  await render(); await open(text);
  expect(request).not.toHaveBeenCalled();
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("Use only public service details");
});

it("honors server privacy rejections and never prints server errors", async () => {
  request.mockResolvedValueOnce(Response.json({ error: "Internal error" }, { status: 400 }));
  await render(); await open();
  expect(container.textContent).toContain("Use only public service details");
  expect(container.textContent).not.toContain("Internal error");
});

it.each([
  { listingId: "wrong" }, { currency: "USD" }, { engine: "other" }, { draft: null },
  { draft: { priceUnit: "night" } }, { draft: { priceAmount: "52" } }, { draft: { priceAmount: 2.345 } },
  { draft: { maxGuests: 8 } }, { draft: { maxGuests: 1.5 } }, { draft: { maxGuests: 3, openDates: [] } },
  { calendarMentioned: "false" }, { complexRate: "true" },
])("rejects mismatched or invalid results %o", async changes => {
  request.mockResolvedValueOnce(Response.json({ ...preview, ...changes }));
  await render(); await open();
  expect(container.querySelector('[role="alert"]')).not.toBeNull();
  expect(button("Fill selected fields")).toBeUndefined();
  expect(apply).not.toHaveBeenCalled();
});

it("uses a supported example, identifies guide results, and leaves dates for manual setup", async () => {
  request.mockResolvedValueOnce(Response.json({ ...preview, engine: "guide", calendarMentioned: true, draft: { maxGuests: 12 } }));
  await render({ listingType: "tour" }); await open("Sunset tour, 12 guests, Mondays");
  expect(container.querySelector("textarea")?.placeholder).toContain("CAD 45 per person");
  expect(container.textContent).toContain("Guide preview");
  expect(container.textContent).toContain("Edit dates and calendar rates manually");
  await press("Fill selected fields");
  expect(apply).toHaveBeenCalledExactlyOnceWith({ guests: "12" });
});

it("explains multiple rates without implying a price or calendar change", async () => {
  request.mockResolvedValueOnce(Response.json({ ...preview, draft: {}, calendarMentioned: true, complexRate: true }));
  await render(); await open("CAD 45 on weekdays, CAD 60 on weekends");
  expect(container.textContent).toContain("one regular price");
  expect(container.textContent).toContain("set date exceptions manually");
  expect(button("Fill selected fields")).toBeUndefined();
});

it.each(["description", "price", "unit", "guests", "listing", "disabled"])("retires stale pending suggestions after a change to %s", async field => {
  let finish!: (response: Response) => void;
  request.mockReturnValueOnce(new Promise<Response>(resolve => { finish = resolve; }));
  await render(); await open();
  if (field === "description") await type("New text");
  else if (field === "listing") await render({ listingId: "another" });
  else if (field === "disabled") await render({ disabled: true });
  else await render({ [field]: field === "unit" ? "vehicle" : "5" });
  expect(request.mock.calls[0][1]?.signal?.aborted).toBe(true);
  await act(async () => finish(Response.json(preview)));
  expect(button("Fill selected fields")).toBeUndefined();
  expect(apply).not.toHaveBeenCalled();
});

it("discards already displayed previews when a form field changes", async () => {
  await render(); await open();
  await render({ guests: "2" });
  expect(button("Fill selected fields")).toBeUndefined();
  expect(container.querySelector("textarea")?.value).toBe(description);
  await press("Preview fields");
  expect(boxes()[2].checked).toBe(false);
});

it("leaves the normal form usable on timeout, with no automatic retry", async () => {
  vi.useFakeTimers();
  request.mockReturnValueOnce(new Promise<Response>(() => {}));
  await render(); await open();
  await act(async () => vi.advanceTimersByTimeAsync(15_000));
  expect(button("Preview fields").disabled).toBe(false);
  expect(request.mock.calls[0][1]?.signal?.aborted).toBe(true);
  expect(request).toHaveBeenCalledTimes(1);
  expect(apply).not.toHaveBeenCalled();
});
