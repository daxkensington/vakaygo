import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import AdminOnboardingPage from "@/app/admin/onboarding/page";

vi.mock("next/link", () => ({ default: ({ children, href }: React.ComponentProps<"a">) => React.createElement("a", { href }, children) }));

const request = vi.fn<typeof fetch>();
const dashboard = {
  asOf: "2026-12-27T12:15:00.000Z", bookingsEnabled: true, verifiedListings: 2, verifiedOperators: 1,
  invites30d: { sent: 0, delivered: 0, attributedClaims: 0 }, paid30d: [], bookablePaid: 0, bookableDining: 0, incomplete: 2,
  followUps: ["Confirm prices", "Finish company details"].map((nextAction, i) => ({
    listingId: String(i), title: "Tour " + i, island: "Grenada", type: "tour", nextAction, nextParty: "operator",
    missing: ["Current price confirmation"], inquiries30d: 0, interests30d: 0, reminders: 0, reminderLimit: 1,
    reminderStatus: "Paused",
  })),
};
let container: HTMLDivElement, root: Root;
const click = (label: string) => act(async () => [...container.querySelectorAll("button")].find(button => button.textContent === label)!.click());

beforeEach(async () => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", request.mockReset().mockResolvedValueOnce(Response.json(dashboard)));
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root.render(<AdminOnboardingPage />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it("offers exactly twelve future runs including weekends, refreshes only on demand and clears stale counts", async () => {
  const select = container.querySelector("select")!;
  expect(select.options.length).toBe(12);
  expect(select.value).toBe("2026-12-27T16:15:00.000Z");
  expect(select.options[11].value).toBe("2026-12-29T12:15:00.000Z");
  const at = "2026-12-28T16:15:00.000Z";
  await act(async () => {
    select.value = at;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(request).toHaveBeenCalledTimes(1);
  request.mockResolvedValueOnce(Response.json({ at, enabled: true, eligible: 2, held: 4,
    byStage: [{ label: "Price confirmation", eligible: 2, held: 4 }], skipped: [{ label: "Waiting period", count: 3 }],
  }));
  await click("Preview reminders");
  expect(request).toHaveBeenCalledTimes(2);
  expect(request.mock.calls[1]).toEqual([
    "/api/admin/onboarding/reminder-preview?at=" + encodeURIComponent(at), expect.objectContaining({ cache: "no-store" }),
  ]);
  expect(container.textContent).toContain("2 eligible · 4 outside local hours or on a rest day · 3 skipped");
  expect(container.textContent).toContain("Waiting period");
  expect(container.textContent).toContain("don’t add the counts");
  await act(async () => {
    select.value = select.options[0].value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(container.textContent).not.toContain("2 eligible");
  expect(request).toHaveBeenCalledTimes(2);
  request.mockResolvedValueOnce(Response.json({ at: select.value, enabled: false }));
  await click("Preview reminders");
  expect(container.textContent).toContain("Owner reminders are paused");
});

it("filters only listings with price review as their next step, without calling the preview", async () => {
  await click("Price reviews");
  expect(container.textContent).toContain("1 of 2 listings");
  expect(container.textContent).toContain("Tour 0");
  expect(container.textContent).not.toContain("Tour 1");
  expect(request).toHaveBeenCalledTimes(1);
});

it("explains a slot that has passed without silently running a different preview", async () => {
  request.mockResolvedValueOnce(Response.json({ error: "sensitive" }, { status: 400 }));
  await click("Preview reminders");
  expect(request).toHaveBeenCalledTimes(2);
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("Choose a later run");
  expect(container.textContent).not.toContain("sensitive");
});
