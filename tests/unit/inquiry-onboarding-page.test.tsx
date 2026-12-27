import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import InquiryOnboardingPage from "@/app/admin/onboarding/inquiries/page";

vi.mock("next/link", () => ({ default: ({ children, href }: React.ComponentProps<"a">) => <a href={href}>{children}</a> }));
const req = vi.fn<typeof fetch>();
const row = {
  market: "Jamaica", title: "Beach Tours", href: "/jamaica/beach", inquiries: 1, replies: 0, open: 1,
  sent: 1, queued: 0, restricted: 0, unrecorded: 0, other: 0, soon: 1, today: 1, followupsAccepted: 1, legacyFollowups: 0,
  verified: false, verifiedAfterReply: false, verifiedAfterInquiry: false, answersAccepted: 0,
};
const data = { asOf: "2026-12-27T12:00:00Z", days: 30, listings: [
  row,
  { ...row, market: "Martinique", title: "Market Tours", href: null, soon: 0, today: 0, sent: 0, restricted: 1 },
  { ...row, title: "Harbour Tours", open: 0, soon: 0, today: 0, sent: 0, replies: 1, answersAccepted: 1 },
  { ...row, title: "Sailing", open: 0, soon: 0, today: 0, sent: 0, verified: true, verifiedAfterInquiry: true },
] };
let container: HTMLDivElement, root: Root;
const click = (name: string) => act(async () => { [...container.querySelectorAll("button")].find(b => b.textContent?.trim() === name)!.click(); });
const mount = () => act(async () => { root.render(<InquiryOnboardingPage />); });
beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", req);
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); req.mockReset(); vi.unstubAllGlobals(); });

it("narrows the listing queue and recomputes totals by destination without contacting anyone", async () => {
  req.mockResolvedValueOnce(Response.json(data));
  await mount();
  expect(container.querySelectorAll("li")).toHaveLength(2);
  expect(container.textContent).toContain("1 blocked by destination rules");
  await click("Next 7 days");
  expect(container.querySelector("li")?.textContent).toContain("Beach Tours");
  await click("Notice gaps");
  expect(container.querySelector("li")?.textContent).toContain("Market Tours");
  await click("Replied, unverified");
  expect(container.querySelector("li")?.textContent).toContain("Harbour Tours");
  await click("Verified after inquiry");
  expect(container.querySelector("li")?.textContent).toContain("Sailing");
  await click("All listings");
  const select = container.querySelector("select")!;
  await act(async () => { select.value = "Martinique"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(container.querySelectorAll("li")).toHaveLength(1);
  expect(container.querySelector("dd")?.textContent).toBe("1");
  expect(container.querySelector("li a")).toBeNull();
  expect(req).toHaveBeenCalledTimes(1);
  expect(req).toHaveBeenCalledWith("/api/admin/onboarding/inquiries", expect.objectContaining({ cache: "no-store" }));
});
it("clears the old report after a denied refresh, then offers retry", async () => {
  req.mockResolvedValueOnce(Response.json(data)).mockResolvedValueOnce(Response.json({}, { status: 403 }))
    .mockResolvedValueOnce(Response.json({ ...data, listings: [] }));
  await mount(); await click("Refresh");
  expect(container.querySelector('[role="alert"]')).not.toBeNull();
  expect(container.textContent).not.toContain("Beach Tours");
  await click("Retry");
  expect(container.textContent).toContain("No listings match this view");
});
