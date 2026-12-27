import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { GET } from "@/app/api/operator/stats/route";
import OperatorDashboard from "@/app/operator/page";

const { query, status } = vi.hoisted(() => ({ query: vi.fn(), status: vi.fn() }));
vi.mock("@/server/admin-auth", () => ({ requireOperator: async () => ({ ok: true, userId: "owner" }) }));
vi.mock("@/server/business-onboarding", () => ({ getOnboardingStatus: status }));
vi.mock("@neondatabase/serverless", () => ({ neon: () => ({ query }) }));
vi.mock("drizzle-orm/neon-http", () => ({
  drizzle: () => {
    const chain = {
      select: () => chain, from: () => chain, innerJoin: () => chain,
      where: () => Object.assign([{ total: "0", avg: "0", count: 1 }], {
        orderBy: () => ({ limit: () => [] }), groupBy: () => ({ orderBy: () => [] }),
      }),
    };
    return chain;
  },
}));
vi.mock("next/link", () => ({ default: ({ children, ...props }: React.ComponentProps<"a">) => React.createElement("a", props, children) }));
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ user: { name: "Owner" } }) }));
vi.mock("@/components/operator/ai-insights", () => ({ AiInsights: () => null }));

const ready = {
  requirements: { claim: true, business: true, representative: true, terms: true, listing: true, payments: true, activation: true },
  stripe: { connected: false }, priceCurrent: false, reason: "price_unconfirmed",
};
const row = { id: "tour", title: "Sample tour", island_slug: "grenada", status: "active" };

it("shows an activated listing with expired or missing prices on the dashboard and removes the task after confirmation", async () => {
  query.mockResolvedValue([row]);
  status.mockResolvedValueOnce(ready).mockResolvedValueOnce({ ...ready, priceCurrent: true, reason: "ready" });
  const response = await GET();
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  expect(query).toHaveBeenCalledWith(expect.stringContaining("NOT vakaygo_listing_price_current(l.id)"), ["owner"]);
  const data = await response.json();
  expect(data.onboarding).toEqual([expect.objectContaining({ completed: 6, total: 7, next: expect.objectContaining({ href: "/operator/listings/tour#confirm-prices" }) })]);

  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(data)));
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => root.render(<OperatorDashboard />));
    expect(container.querySelector('a[href="/operator/listings/tour#confirm-prices"]')?.textContent).toContain("Review prices");
    expect(container.textContent).toContain("Online bookings are closed");
    expect(container.textContent).toContain("Published listings");
    expect(container.textContent).not.toContain("Published & live");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
  expect((await (await GET()).json()).onboarding).toEqual([]);
});

it("preserves earlier setup steps and never presents price review as a way around suspension", async () => {
  query.mockResolvedValue([row, { ...row, id: "blocked" }, { ...row, id: "starting" }]);
  status.mockResolvedValueOnce({ ...ready, requirements: { ...ready.requirements, activation: false, payments: false }, payoutProfile: { status: "pending_review" } })
    .mockResolvedValueOnce({ ...ready, reason: "suspended" })
    .mockResolvedValueOnce({ ...ready, requirements: { ...ready.requirements, activation: false, business: false } });
  const { onboarding } = await (await GET()).json();
  expect(onboarding).toHaveLength(2);
  expect(onboarding[0].next.title).toBe("Confirm your prices");
  expect(onboarding[0].waiting).toContain("reviewing your payout");
  expect(onboarding[1].next.href).toBe("/operator/setup/starting");
});
