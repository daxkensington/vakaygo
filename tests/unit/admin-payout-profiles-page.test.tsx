import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import AdminPayoutProfilesPage from "@/app/admin/payout-profiles/page";

vi.mock("next/link", () => ({
  default: ({ href, children }: React.ComponentProps<"a">) => React.createElement("a", { href }, children),
}));

const listingId = "20000000-0000-4000-8000-000000000001";
const setup = { suspended: false, listing: true, company: true, terms: true, priceCurrent: false };
const target = {
  listingId, id: "profile-1", listingTitle: "Garden tours", status: "pending_review",
  payoutMethod: "wise", payoutCurrency: "USD", taxDetailsConfirmed: false, setup,
};
const other = {
  ...target, id: "profile-2", listingId: "20000000-0000-4000-8000-000000000002",
  listingTitle: "Island tours", setup: { ...setup, priceCurrent: true },
};
let root: Root;
let node: HTMLElement;
const request = vi.fn();

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", request.mockReset());
  node = document.createElement("div");
  document.body.appendChild(node);
  root = createRoot(node);
});
afterEach(() => {
  act(() => root.unmount());
  node.remove();
  history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
});

async function show(hash: string, profiles: unknown[] = [other, target]) {
  history.replaceState(null, "", "/admin/payout-profiles" + hash);
  request.mockResolvedValue({ ok: true, json: async () => ({ profiles }) });
  await act(async () => root.render(<AdminPayoutProfilesPage />));
}

it("isolates the intended profile without submitting a decision, and supports returning to all profiles", async () => {
  await show("#listing-" + listingId);
  expect(node.textContent).toContain("Garden tours");
  expect(node.textContent).not.toContain("Island tours");
  expect(node.textContent).toContain("owner price confirmation");
  expect(node.textContent).toContain("The owner can confirm prices during payout review");
  expect(node.textContent).toContain("Waiting for the business to confirm its tax details");
  expect(node.querySelector('a[href="#all-profiles"]')).not.toBeNull();
  act(() => {
    history.replaceState(null, "", "#all-profiles");
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
  expect(node.textContent).toContain("Island tours");
  expect(node.textContent).toContain("Company, terms, listing and price checks are complete");
  expect(request).toHaveBeenCalledExactlyOnceWith("/api/admin/payout-profiles", { cache: "no-store" });
});

it("never falls back to another profile when a listing has left the queue", async () => {
  await show("#listing-" + listingId, [other]);
  expect(node.textContent).toContain("No payout profile matches");
  expect(node.querySelector("button")).toBeNull();
  expect(node.textContent).not.toContain("Island tours");
});

it.each([
  [null, "No current ownership verification"],
  [{ ...setup, suspended: true }, "This listing is suspended"],
] as const)("does not suggest price work for a blocked profile", async (context, warning) => {
  await show("", [{ ...target, setup: context }]);
  expect(node.textContent).toContain(warning);
  expect(node.textContent).not.toContain("can confirm prices");
});
