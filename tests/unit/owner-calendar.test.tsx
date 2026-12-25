import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const listingId = vi.hoisted(() => "20000000-0000-4000-8000-000000000001");
vi.mock("next/navigation", () => ({ useParams: () => ({ listingId }) }));
vi.mock("next/link", () => ({ default: ({ children, ...props }: React.ComponentProps<"a">) => React.createElement("a", props, children) }));
import OperatorCalendarPage from "@/app/operator/listings/[listingId]/calendar/page";

type Day = { date: string; spots: number | null; spotsRemaining: number | null; priceOverride: string | null; isBlocked: boolean };
let days: Record<string, Day>; let booked: Record<string, number>;
let listing: Record<string, unknown>; let saved: Omit<Day, "spotsRemaining">[][];
let intercept: (month: string) => Response | Promise<Response> | undefined;
let container: HTMLDivElement; let root: Root;
const month = (value: string) => Response.json({ month: value, bookings: booked, availability: Object.values(days).filter(day => day.date.startsWith(value)) });
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2027, 0, 10, 12) });
  vi.stubGlobal("React", React); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); vi.spyOn(console, "error").mockImplementation(() => undefined);
  days = {}; booked = {}; saved = []; intercept = () => undefined;
  for (const [name, last] of [["2027-01", 31], ["2027-02", 28]] as const) for (let n = 1; n <= last; n++) {
    const date = `${name}-${String(n).padStart(2, "0")}`; days[date] = { date, spots: 8, spotsRemaining: 8, priceOverride: null, isBlocked: false };
  }
  listing = { id: listingId, title: "Synthetic Tours", type: "tour", priceAmount: "85.00", priceUnit: "person", maxGuests: 8 };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/listings/my") return Response.json({ listings: [listing] });
    if (init?.method === "POST") {
      const { dates } = JSON.parse(String(init.body)); saved.push(dates);
      for (const day of dates) days[day.date] = { ...day, spotsRemaining: day.spots };
      return Response.json({ updated: dates.length });
    }
    const query = new URL(url, "https://vakaygo.com").searchParams;
    // What the route answers for a listing that is not live, unless its owner asks for the owner's view.
    if (query.get("mode") !== "manage") return Response.json({ availability: [], bookings: {} }, { status: 409 });
    return await intercept(query.get("month")!) ?? month(query.get("month")!);
  }));
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const render = () => act(async () => root.render(<OperatorCalendarPage />));
const cell = (n: number) => Array.from(container.querySelectorAll<HTMLElement>(".aspect-square")).find(item => item.querySelector("span")?.textContent === String(n))!;
const isBlocked = (n: number) => cell(n).querySelector("span")!.className.includes("line-through");
const select = (n: number, shiftKey = false) => act(async () => { cell(n).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, shiftKey })); window.dispatchEvent(new MouseEvent("mouseup")); });
const button = (text: string) => Array.from(container.querySelectorAll("button")).find(item => item.textContent?.trim().startsWith(text))!;
const press = (text: string) => act(async () => button(text).click());
const enter = (index: number, value: string) => act(async () => {
  const input = container.querySelectorAll<HTMLInputElement>('input[type="number"]')[index];
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true }));
});

it("shows blocked days before the listing is live, and a price set across them does not open them", async () => {
  days["2027-01-12"].isBlocked = true;
  await render(); expect(isBlocked(12)).toBe(true); expect(isBlocked(11)).toBe(false);
  await select(11); await select(13, true); await enter(0, "120"); await press("Save 3 Dates");
  expect(saved).toEqual([[
    { date: "2027-01-11", spots: 8, priceOverride: "120", isBlocked: false },
    { date: "2027-01-12", spots: 8, priceOverride: "120", isBlocked: true },
    { date: "2027-01-13", spots: 8, priceOverride: "120", isBlocked: false },
  ]]);
  expect(isBlocked(12)).toBe(true); expect(cell(11).textContent).toContain("$120");
});

it("blocks a day, shows it as blocked, and keeps its number for when it is opened again", async () => {
  await render(); await select(14); await press("Blocked"); await press("Save");
  expect(saved[0]).toEqual([{ date: "2027-01-14", spots: 8, priceOverride: null, isBlocked: true }]); expect(isBlocked(14)).toBe(true);
  await press("Available"); await press("Save");
  expect(saved[1]).toEqual([{ date: "2027-01-14", spots: 8, priceOverride: null, isBlocked: false }]); expect(isBlocked(14)).toBe(false);
});

it("does not open a day that was blocked elsewhere after the page was opened", async () => {
  await render(); await select(11); await select(13, true); await enter(0, "120");
  days["2027-01-12"].isBlocked = true; // another tab, or a calendar imported overnight
  await press("Save 3 Dates");
  expect(saved[0].map(day => day.isBlocked)).toEqual([false, true, false]);
});

it("shows no days at all when the calendar cannot be loaded, and can try again", async () => {
  days["2027-01-12"].isBlocked = true; intercept = () => Response.json({ error: "Failed" }, { status: 500 });
  await render();
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("could not be loaded, so no days are shown");
  expect(cell(12).parentElement!.className).toBe("hidden");
  intercept = () => undefined; await press("Try again");
  expect(container.querySelector('[role="alert"]')).toBeNull(); expect(isBlocked(12)).toBe(true); expect(cell(12).parentElement!.className).toContain("grid");
});

it("saves nothing when the current days cannot be read", async () => {
  await render(); await select(11); await press("Blocked");
  intercept = () => Promise.reject(new TypeError("Failed to fetch")); await press("Save");
  expect(saved).toEqual([]); expect(container.textContent).toContain("Availability could not be saved. Check your connection and try again.");
});

it("draws days that are not open yet differently and opens them with the group size", async () => {
  delete days["2027-01-20"]; days["2027-01-21"] = { ...days["2027-01-21"], spots: null, spotsRemaining: null };
  await render();
  expect(cell(20).className).toContain("bg-cream-200"); expect(cell(21).className).toContain("bg-cream-200"); expect(cell(19).className).not.toContain("bg-cream-200");
  await select(20); expect(container.textContent).toContain("This day is not open for bookings yet. Saving opens it.");
  await select(19); expect(container.textContent).toContain("One of these days is not open for bookings yet. Saving opens it.");
  await enter(0, "95"); await press("Save 2 Dates");
  expect(saved[0]).toEqual([
    { date: "2027-01-19", spots: 8, priceOverride: "95", isBlocked: false },
    { date: "2027-01-20", spots: 8, priceOverride: "95", isBlocked: false },
  ]);
  expect(cell(20).className).not.toContain("bg-cream-200");
});

it("asks for the number of guests when neither the day nor the listing has one", async () => {
  listing.maxGuests = null; delete days["2027-01-20"];
  await render(); await select(20); await enter(0, "95"); await press("Save");
  expect(saved).toEqual([]); expect(container.querySelector('[role="alert"]')?.textContent).toContain("Enter how many guests you can take that day.");
  await enter(1, "6"); await press("Save"); expect(saved[0]).toEqual([{ date: "2027-01-20", spots: 6, priceOverride: "95", isBlocked: false }]);
});

it("shows a night of a stay as booked or free, not as places left", async () => {
  Object.assign(listing, { type: "stay", priceUnit: "night", maxGuests: 6 });
  for (const day of Object.values(days)) Object.assign(day, { spots: 6, spotsRemaining: 1 });
  booked = { "2027-01-12": 4 }; days["2027-01-12"].spotsRemaining = 0;
  await render();
  expect(cell(12).textContent).toContain("Booked"); expect(cell(13).textContent).toBe("13");
  await select(12); expect(container.textContent).toContain("4 guests booked"); expect(container.textContent).toContain("A stay takes one booking a night, whatever this number is");
});

it("ignores a late answer for a month the owner has already left", async () => {
  days["2027-02-12"].isBlocked = true; let late!: (value: Response) => void;
  intercept = name => name === "2027-01" ? new Promise<Response>(resolve => { late = resolve; }) : undefined;
  await render(); await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Next month"]')!.click());
  expect(container.textContent).toContain("February 2027"); expect(isBlocked(12)).toBe(true);
  await act(async () => late(month("2027-01"))); expect(isBlocked(12)).toBe(true);
});
