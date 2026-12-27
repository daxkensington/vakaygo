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
  default: ({ children, href }: React.ComponentProps<"a">) => <a href={href}>{children}</a>,
}));

import OperatorDashboard from "@/app/operator/page";
import { OperatorGuide } from "@/components/operator/operator-guide";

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

async function click(text: string) {
  const button = Array.from(container.querySelectorAll("button")).find(b => b.textContent === text);
  expect(button).toBeTruthy();
  await act(async () => button!.click());
}

async function ask(question: string) {
  const field = container.querySelector<HTMLInputElement>('input[name="question"]')!;
  field.value = question;
  await act(async () => { field.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
}

it("offers local setup steps by the unfinished listings without sending anything", async () => {
  const help = await dashboard(true);
  expect(help.previousElementSibling?.querySelector("#finish-setup-heading")).toBeTruthy();
  expect(help.querySelector("form")).toBeNull();
  expect(help.textContent).not.toMatch(/call|phone|appointment/i);
  await click("Ask the AI setup guide");
  await click("Ownership");
  expect(help.querySelector("a")?.getAttribute("href")).toBe("/for-businesses#find-listing");
  expect(copy).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  expect(stats).toHaveBeenCalledTimes(1);
  expect(stats).toHaveBeenCalledWith("/api/operator/stats", expect.anything());
});

it("lets an established operator copy only the public referral URL", async () => {
  const help = await dashboard(false);
  expect(copy).not.toHaveBeenCalled();
  await click("Copy referral link");
  expect(copy).toHaveBeenCalledTimes(1);
  expect(copy).toHaveBeenCalledWith(referral);
  expect(help.textContent).toContain("Link copied");
  expect(fetch).not.toHaveBeenCalled();
});

it("offers a selectable link when clipboard access is denied", async () => {
  copy.mockRejectedValueOnce(new Error("Clipboard unavailable"));
  const help = await dashboard(true);
  await click("Copy referral link");
  expect(help.textContent).not.toContain("Link copied");
  const field = help.querySelector("input")!;
  expect(field.readOnly).toBe(true);
  expect(field.value).toBe(referral);
  field.focus();
  expect(field.selectionStart).toBe(0);
  expect(field.selectionEnd).toBe(referral.length);
  expect(fetch).not.toHaveBeenCalled();
});

it("sends only the question and public context and uses a controlled listing action", async () => {
  await act(async () => root.render(<OperatorGuide language="en" market="directory" listingId="private-id" />));
  await click("Ask the AI setup guide");
  expect(container.querySelector("input")?.maxLength).toBe(600);
  vi.mocked(fetch).mockResolvedValue(Response.json({ topic: "price", engine: "ai", text: "Untrusted content", href: "https://example.com" }));
  const question = "How do I confirm my prices?";
  await ask(question);
  expect(fetch).toHaveBeenCalledWith("/api/operator-guide", expect.objectContaining({
    method: "POST", credentials: "same-origin", referrerPolicy: "origin",
    body: JSON.stringify({ market: "directory", language: "en", question }),
  }));
  expect(container.textContent).toContain("90 days");
  expect(container.textContent).not.toContain("Untrusted content");
  expect(container.querySelector("a")?.getAttribute("href")).toBe("/operator/listings/private-id");
  await click("Open dates");
  expect(container.querySelector("a")?.getAttribute("href")).toBe("/operator/listings/private-id/calendar");
});

it("rejects sensitive details before any request, without retaining them in the form", async () => {
  await dashboard(true);
  await click("Ask the AI setup guide");
  await ask("My account number is 123456789");
  expect(container.querySelector("input")?.value).toBe("");
  expect(container.textContent).toContain("Privacy");
  await ask("อีเมลคือ example@example.com");
  await ask("a".repeat(601));
  expect(fetch).not.toHaveBeenCalled();
});

it("keeps Thai pilot instructions local and directs payment questions back to the proposal form", async () => {
  await act(async () => root.render(<OperatorGuide language="th" market="phuket" />));
  await click("ถาม AI เกี่ยวกับการตั้งค่า");
  await click("ราคา");
  expect(container.textContent).toContain("บาทต่อคน");
  vi.mocked(fetch).mockResolvedValue(Response.json({ topic: "payouts", engine: "guide" }));
  await ask("รับเงินอย่างไร");
  expect(container.textContent).toContain("ยังไม่เปิดรับจองหรือชำระเงิน");
  expect(container.querySelector("a")?.getAttribute("href")).toBe("#pilot-form");
});

it("keeps local help available when the API is unavailable or returns an unknown topic", async () => {
  await dashboard(true);
  await click("Ask the AI setup guide");
  vi.mocked(fetch).mockRejectedValueOnce(new Error("Offline")).mockResolvedValueOnce(Response.json({ topic: "constructor" }));
  for (const question of ["What’s next?", "Where do I begin?"]) {
    await ask(question);
    expect(container.querySelector("aside a")?.getAttribute("href")).toBe("/contact");
    await click("Price");
    expect(container.textContent).toContain("90 days");
  }
});
