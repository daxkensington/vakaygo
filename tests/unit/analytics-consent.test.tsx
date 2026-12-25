import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ pathname: "/" as string | null }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.pathname }));
vi.mock("@/components/analytics/google-analytics", () => ({ GoogleAnalytics: () => React.createElement("div", { "data-testid": "ga4" }) }));
vi.mock("@vercel/analytics/next", () => ({ Analytics: () => React.createElement("div", { "data-testid": "vercel-analytics" }) }));
import { AnalyticsConsentProvider, AnalyticsGate, CookieSettingsButton } from "@/components/analytics/analytics-consent";

let root: Root;
let container: HTMLDivElement;
const cookieName = "vakaygo_analytics_consent";
const button = (text: string) => Array.from(container.querySelectorAll("button")).find((item) => item.textContent === text)!;

beforeEach(() => {
  nav.pathname = "/";
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.cookie = `${cookieName}=; Path=/; Max-Age=0`;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  document.cookie = `${cookieName}=; Path=/; Max-Age=0`;
  vi.unstubAllGlobals();
});

async function render(isVercel = false) {
  await act(async () => root.render(<AnalyticsConsentProvider><AnalyticsGate isVercel={isVercel} /><CookieSettingsButton /></AnalyticsConsentProvider>));
}

it("mounts Vercel Analytics when server passes isVercel=true after consent", async () => {
  document.cookie = `${cookieName}=accepted; Path=/`;
  await render(true);
  expect(container.querySelector('[data-testid="vercel-analytics"]')).not.toBeNull();
  expect(container.querySelector('[data-testid="ga4"]')).not.toBeNull();
});

it("blocks analytics until acceptance and supports later withdrawal", async () => {
  await render();
  expect(container.querySelector('[data-testid="ga4"]')).toBeNull();
  expect(container.textContent).toContain("Your privacy choices");
  await act(async () => button("Accept analytics").click());
  expect(container.querySelector('[data-testid="ga4"]')).not.toBeNull();
  expect(document.cookie).toContain(`${cookieName}=accepted`);
  expect(container.textContent).not.toContain("Your privacy choices");

  await act(async () => button("Cookie settings").click());
  const checkbox = container.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
  expect(checkbox.checked).toBe(true);
  await act(async () => checkbox.click());
  await act(async () => button("Save preferences").click());
  expect(container.querySelector('[data-testid="ga4"]')).toBeNull();
  expect(document.cookie).toContain(`${cookieName}=rejected`);
});

it("rejects optional analytics without hiding necessary site functionality", async () => {
  await render();
  await act(async () => button("Reject analytics").click());
  expect(container.querySelector('[data-testid="ga4"]')).toBeNull();
  expect(document.cookie).toContain(`${cookieName}=rejected`);
  expect(container.textContent).not.toContain("Your privacy choices");
  await act(async () => button("Cookie settings").click());
  expect(container.textContent).toContain("Your privacy choices");
});

it("honors an existing accepted choice without showing the banner", async () => {
  document.cookie = `${cookieName}=accepted; Path=/`;
  await render();
  expect(container.querySelector('[data-testid="ga4"]')).not.toBeNull();
  expect(container.textContent).not.toContain("Your privacy choices");
});

it("keeps settings open when opened before the stored choice finishes hydrating", async () => {
  const pending: (() => void)[] = [];
  vi.stubGlobal("queueMicrotask", (callback: () => void) => { pending.push(callback); });
  document.cookie = `${cookieName}=rejected; Path=/`;
  await render();
  await act(async () => button("Cookie settings").click());
  await act(async () => { for (const callback of pending) callback(); });
  expect(container.textContent).toContain("Your privacy choices");
  expect(button("Reject analytics")).toBeDefined();
});

it("never records an address that signs someone in", async () => {
  document.cookie = `${cookieName}=accepted; Path=/`;
  for (const pathname of ["/auth/setup-link", "/auth/continue", "/auth/verify-email"]) {
    nav.pathname = pathname; await render(true);
    expect(container.querySelector('[data-testid="ga4"]')).toBeNull();
    expect(container.querySelector('[data-testid="vercel-analytics"]')).toBeNull();
  }
  nav.pathname = "/auth/signin"; await render(true);
  expect(container.querySelector('[data-testid="ga4"]')).not.toBeNull();
});

it("switches a loaded Google script off for sign-in links, the admin area and withdrawn consent", async () => {
  const off = () => (window as unknown as Record<string, boolean>)["ga-disable-G-HFRKQCBWR5"];
  const open = async (path: string) => { window.history.replaceState(null, "", path); nav.pathname = path.split("?")[0]; await render(); };
  await open("/privacy"); expect(off()).toBe(true); // nothing was accepted yet
  await act(async () => button("Accept analytics").click()); expect(off()).toBe(false);
  // Back to an unused link: off as soon as the address changes, before the page is drawn again.
  window.history.replaceState(null, "", "/auth/setup-link?token=secret"); expect(off()).toBe(true);
  await open("/privacy"); expect(off()).toBe(false);
  await open("/admin/outreach"); expect(off()).toBe(true);
  await open("/privacy"); await act(async () => button("Cookie settings").click());
  await act(async () => container.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click()); await act(async () => button("Save preferences").click());
  expect(off()).toBe(true);
  window.history.replaceState(null, "", "/");
});

it("suppresses the floating consent banner and optional analytics on /admin routes", async () => {
  nav.pathname = "/admin/outreach";
  document.cookie = `${cookieName}=accepted; Path=/`;
  await render();
  expect(container.textContent).not.toContain("Your privacy choices");
  expect(container.querySelector('[data-testid="ga4"]')).toBeNull();

  document.cookie = `${cookieName}=; Path=/; Max-Age=0`;
  await act(async () => root.unmount());
  root = createRoot(container);
  await render();
  expect(container.textContent).not.toContain("Your privacy choices");
  expect(container.querySelector('[data-testid="ga4"]')).toBeNull();
});
