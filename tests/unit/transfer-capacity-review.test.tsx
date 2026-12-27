import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const params = vi.hoisted(() => ({ listingId: "one" }));
vi.mock("next/navigation", () => ({ useParams: () => params }));
vi.mock("next/link", () => ({ default: ({ children, ...props }: React.ComponentProps<"a">) => React.createElement("a", props, children) }));
import OperatorCalendarPage from "@/app/operator/listings/[listingId]/calendar/page";

const endpoint = "/api/operator/listings/one/calendar-capacity";
const dates = [{ date: "2027-01-22", spots: 1 }, { date: "2027-02-03", spots: 2 }];
const saved = { listingId: "one", maxGuests: 4, days: dates };
const api = vi.fn<typeof fetch>();
const capacity = vi.fn<typeof fetch>();
let root: Root, container: HTMLDivElement;
let visibleSpots: number;
let listing = { id: "one", title: "Airport transfer", type: "transfer", priceAmount: "50", priceUnit: "trip", maxGuests: 4 };
const render = () => act(async () => root.render(<OperatorCalendarPage />));
const panel = () => container.querySelector<HTMLElement>("#passenger-capacity");
const boxes = () => Array.from(container.querySelectorAll<HTMLInputElement>('#passenger-capacity input[type="checkbox"]'));
const button = (text: string) => Array.from(container.querySelectorAll("button")).find(item => item.textContent?.trim().startsWith(text))!;
const click = (element: HTMLElement) => act(async () => element.click());
const press = (name: string) => click(button(name));
const cell = () => Array.from(container.querySelectorAll<HTMLElement>(".aspect-square")).find(item => item.querySelector("span")?.textContent === "22")!;
const selectDay = () => act(async () => {
  cell().dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  window.dispatchEvent(new MouseEvent("mouseup"));
});
const writes = () => api.mock.calls.filter(([, init]) => init?.method && init.method !== "GET");
const monthReads = () => api.mock.calls.filter(([url]) => String(url).startsWith("/api/availability?"));

beforeEach(() => {
  params.listingId = "one";
  listing = { ...listing, type: "transfer", maxGuests: 4 };
  visibleSpots = 1;
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2027, 0, 10, 12) });
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  capacity.mockReset().mockImplementation(async () => Response.json(saved));
  api.mockReset().mockImplementation(async (url, init) => {
    if (url === "/api/listings/my") return Response.json({ listings: [listing, { ...listing, id: "two", title: "Second transfer" }] });
    if (url === endpoint) return capacity(url, init);
    if (url === "/api/operator/listings/two/calendar-capacity") return Response.json({}, { status: 404 });
    if (url === "/api/availability" && init?.method === "POST") return Response.json({ updated: 1 });
    if (String(url).startsWith("/api/availability?")) return Response.json({
      month: "2027-01", bookings: {}, availability: [
        { date: dates[0].date, spots: visibleSpots, spotsRemaining: visibleSpots, priceOverride: "99.50", isBlocked: false },
        { date: "2027-01-23", spots: 1, spotsRemaining: 1, priceOverride: null, isBlocked: true },
      ],
    });
    throw new Error("Unexpected request");
  });
  vi.stubGlobal("fetch", api);
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove(); window.history.replaceState(null, "", "/"); vi.unstubAllGlobals(); vi.useRealTimers();
});

it("focuses the linked review and sends only the selected original capacities across months", async () => {
  window.history.replaceState(null, "", "/operator/listings/one/calendar#passenger-capacity");
  capacity.mockResolvedValueOnce(Response.json(saved)).mockImplementationOnce(async () => {
    visibleSpots = 4;
    return Response.json({ ...saved, days: [dates[1]], updated: 1 });
  });
  await render();
  expect(document.activeElement).toBe(panel());
  expect(capacity).toHaveBeenCalledWith(endpoint, expect.objectContaining({ cache: "no-store" }));
  expect(panel()?.textContent).toContain("2 dates");
  expect(panel()?.textContent).toContain("one passenger");
  expect(panel()?.textContent).toContain("multiple parties");
  expect(panel()?.textContent).toContain("Prices stay the same");
  expect(boxes()).toHaveLength(0);
  await press("Review passenger limits");
  expect(boxes().map(input => input.checked)).toEqual([false, false]);
  expect(button("Set 4 passengers").disabled).toBe(true);
  expect(Array.from(panel()!.querySelectorAll("time"), node => node.dateTime)).toEqual(dates.map(day => day.date));
  await press("Select all dates");
  expect(boxes().every(input => input.checked)).toBe(true);
  await click(boxes()[1]);
  expect(writes()).toEqual([]);
  await press("Set 4 passengers per day on 1 date");
  expect(writes()).toEqual([[endpoint, expect.objectContaining({
    method: "PATCH", body: JSON.stringify({ maxGuests: 4, days: [dates[0]] }),
  })]]);
  expect(monthReads()).toHaveLength(2);
  expect(cell().textContent).toContain("4 left");
  expect(panel()?.textContent).toContain("Updated 1 date");
  await press("Review passenger limits");
  expect(boxes().map(input => input.checked)).toEqual([false]);
  expect(panel()?.querySelector("time")?.dateTime).toBe(dates[1].date);
});

it("keeps calendar drafts safe, refreshes after regular edits, and makes cancelling a review a no-op", async () => {
  await render();
  await selectDay();
  expect(button("Review passenger limits").disabled).toBe(true);
  await press("Save");
  expect(capacity).toHaveBeenCalledTimes(2);
  await press("Clear");
  await press("Review passenger limits");
  await press("Select all dates");
  await selectDay();
  expect(container.querySelector('input[type="number"]')).toBeNull();
  expect(cell().closest("[inert]")).not.toBeNull();
  await press("Cancel review");
  expect(cell().closest("[inert]")).toBeNull();
  await press("Review passenger limits");
  expect(boxes().every(input => !input.checked)).toBe(true);
  expect(writes().map(([url]) => url)).toEqual(["/api/availability"]);
});

it("clears choices and refreshes once after a conflict without replaying the write", async () => {
  capacity.mockResolvedValueOnce(Response.json(saved))
    .mockResolvedValueOnce(Response.json({}, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ ...saved, days: [dates[1]], maxGuests: 6 }));
  await render();
  await press("Review passenger limits"); await press("Select all dates"); await press("Set 4 passengers");
  expect(panel()?.textContent).toContain("Availability changed");
  expect(monthReads()).toHaveLength(2);
  expect(capacity).toHaveBeenCalledTimes(3);
  await press("Review passenger limits");
  expect(boxes().map(input => input.checked)).toEqual([false]);
  expect(button("Set 6 passengers").disabled).toBe(true);
  expect(writes()).toHaveLength(1);
});

it("requires a fresh read on a lost response and never claims an unconfirmed save", async () => {
  capacity.mockResolvedValueOnce(Response.json(saved)).mockRejectedValueOnce(new Error("network"));
  await render();
  await press("Review passenger limits"); await press("Select all dates"); await press("Set 4 passengers");
  expect(panel()?.querySelector('[role="alert"]')?.textContent).toContain("couldn’t confirm");
  expect(monthReads()).toHaveLength(2);
  expect(boxes()).toHaveLength(0);
  await press("Reload capacity"); await press("Review passenger limits");
  expect(boxes().map(input => input.checked)).toEqual([false, false]);
  expect(writes()).toHaveLength(1);
});

it.each([
  { updated: 1, days: [] },
  { updated: 2, days: [dates[0]] },
  { updated: 2, days: [], maxGuests: 6 },
  { days: [] },
])("does not report an ambiguous save and blocks editing until a fresh month loads %o", async body => {
  capacity.mockResolvedValueOnce(Response.json(saved)).mockResolvedValueOnce(Response.json({ ...saved, ...body }));
  await render();
  await press("Review passenger limits"); await press("Select all dates");
  let finish!: (response: Response) => void;
  const month = new Promise<Response>(resolve => { finish = resolve; });
  api.mockImplementationOnce((url, init) => capacity(url, init)).mockReturnValueOnce(month);
  await press("Set 4 passengers");
  expect(panel()?.querySelector('[role="alert"]')?.textContent).toContain("couldn’t confirm");
  expect(panel()?.textContent).not.toContain("Updated");
  expect(monthReads()).toHaveLength(2);
  await selectDay();
  expect(container.querySelector('input[type="number"]')).toBeNull();
  await act(async () => finish(Response.json({ month: "2027-01", bookings: {}, availability: [
    { date: dates[0].date, spots: 4, spotsRemaining: 4, priceOverride: null, isBlocked: false },
  ] })));
  await selectDay();
  expect(container.querySelectorAll<HTMLInputElement>('input[type="number"]')[1]?.value).toBe("4");
  expect(writes()).toHaveLength(1);
});

it("ignores a late write after switching listings and prevents duplicate writes", async () => {
  let resolve!: (response: Response) => void;
  capacity.mockResolvedValueOnce(Response.json(saved)).mockReturnValueOnce(new Promise<Response>(done => { resolve = done; }));
  await render();
  await press("Review passenger limits"); await press("Select all dates"); await press("Set 4 passengers");
  await press("Saving");
  expect(writes()).toHaveLength(1);
  params.listingId = "two";
  await render();
  expect(writes()[0][1]?.signal?.aborted).toBe(true);
  await act(async () => resolve(Response.json({ ...saved, days: [], updated: 2 })));
  expect(panel()).toBeNull();
  expect(monthReads()).toHaveLength(2);
  expect(container.textContent).toContain("Second transfer");
});

it.each([404, 200])("hides the review for no eligible dates or an unavailable owner (%s)", async status => {
  capacity.mockResolvedValueOnce(Response.json({ ...saved, days: [] }, { status }));
  await render();
  expect(panel()).toBeNull();
  expect(cell().textContent).toContain("1 left");
});

it.each([{ type: "stay", maxGuests: 4 }, { type: "transfer", maxGuests: 1 }, { type: "transfer", maxGuests: 8 }])("skips ineligible listings %o", async changes => {
  Object.assign(listing, changes);
  await render();
  expect(panel()).toBeNull();
  expect(capacity).not.toHaveBeenCalled();
});
