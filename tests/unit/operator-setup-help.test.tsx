import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const stats = vi.hoisted(() => vi.fn());
vi.mock("@/lib/operator-session", () => ({ operatorFetch: stats }));
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user: { businessName: "Private operator name" } }),
}));
vi.mock("@/components/operator/ai-insights", () => ({ AiInsights: () => null }));
vi.mock("next/link", () => ({
  default: (props: React.ComponentProps<"a">) => <a {...props} />,
}));

import OperatorDashboard from "@/app/operator/page";

const referral = "https://www.vakaygo.com/for-businesses?via=referral";
const copy = vi.fn();
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn());
  vi.stubGlobal("navigator", { clipboard: { writeText: copy } });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

async function dashboard(needsSetup: boolean) {
  stats.mockResolvedValue(new Response(JSON.stringify({
    totalRevenue: 12345, totalBookings: 0, activeListings: 1,
    monthlyRevenue: [], recentBookings: [],
    onboarding: needsSetup ? [{
      listingId: "private-id", title: "Private listing", completed: 2, total: 3,
      next: null, waiting: "Under review",
    }] : [],
  })));
  await act(async () => root.render(<OperatorDashboard />));
  expect(container.querySelectorAll("aside")).toHaveLength(1);
  return container.querySelector("aside")!;
}

it("offers a generic, operator-initiated draft by the setup steps without sending anything", async () => {
  const help = await dashboard(true);
  expect(help.previousElementSibling?.querySelector("#finish-setup-heading")).toBeTruthy();
  const draft = new URL(help.querySelector("a")!.href);
  expect(draft.protocol).toBe("mailto:");
  expect(draft.pathname).toBe("support@vakaygo.com");
  expect([...draft.searchParams.keys()]).toEqual(["subject", "body"]);
  expect(draft.searchParams.get("subject")).toContain("15-minute setup call");
  expect(draft.searchParams.get("body")).toMatch(/time zone.*during the day.*local time/);
  expect(decodeURIComponent(draft.href)).not.toMatch(/private|12345|bank|payout/i);
  expect(copy).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  expect(stats).toHaveBeenCalledTimes(1);
  expect(stats).toHaveBeenCalledWith("/api/operator/stats", expect.anything());
});

it("lets an established operator copy only the public referral URL", async () => {
  const help = await dashboard(false);
  expect(copy).not.toHaveBeenCalled();
  await act(async () => help.querySelector("button")!.click());
  expect(copy).toHaveBeenCalledTimes(1);
  expect(copy).toHaveBeenCalledWith(referral);
  expect(help.textContent).toContain("Link copied");
  expect(fetch).not.toHaveBeenCalled();
});

it("offers a selectable link when clipboard access is denied", async () => {
  copy.mockRejectedValueOnce(new Error("Clipboard unavailable"));
  const help = await dashboard(true);
  await act(async () => help.querySelector("button")!.click());
  expect(help.textContent).not.toContain("Link copied");
  const field = help.querySelector("input")!;
  expect(field.readOnly).toBe(true);
  expect(field.value).toBe(referral);
  field.focus();
  expect(field.selectionStart).toBe(0);
  expect(field.selectionEnd).toBe(referral.length);
  expect(fetch).not.toHaveBeenCalled();
});
