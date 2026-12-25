import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
const auth = vi.hoisted(() => ({ refresh: vi.fn(async () => undefined) }));
const next = "/operator/setup/20000000-0000-4000-8000-000000000009";
const navigation = vi.hoisted(() => ({ query: "" }));
vi.mock("next/navigation", () => ({ useRouter: () => router, useSearchParams: () => new URLSearchParams(navigation.query) }));
vi.mock("@/lib/auth-context", () => ({ useAuth: () => auth }));
vi.mock("next/link", () => ({ default: ({ children, ...props }: React.ComponentProps<"a">) => React.createElement("a", props, children) }));
import SetupLinkPage from "@/app/auth/setup-link/page";

let container: HTMLDivElement; let root: Root;
let link: () => Response | Promise<Response>; let session: () => Response;
const calls = () => vi.mocked(fetch).mock.calls.map(call => String(call[0]));
beforeEach(() => {
  vi.clearAllMocks(); navigation.query = `token=a.1.b&next=${encodeURIComponent(next)}`;
  vi.stubGlobal("React", React); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  session = () => Response.json({ user: null });
  vi.stubGlobal("fetch", vi.fn(async (url: string) => url === "/api/auth/session" ? session() : link()));
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });
const press = async () => {
  await act(async () => root.render(<SetupLinkPage />)); expect(fetch).not.toHaveBeenCalled(); // opening the page uses nothing up
  await act(async () => container.querySelector("button")!.click());
};

it("goes to the setup page and stays busy, so a second press cannot report the link as used", async () => {
  link = () => Response.json({ ok: true, redirect: next });
  await press();
  expect(router.replace).toHaveBeenCalledExactlyOnceWith(next); expect(auth.refresh).toHaveBeenCalledOnce();
  expect(container.querySelector("button")!.disabled).toBe(true); expect(container.querySelector('[role="alert"]')).toBeNull();
});

it.each(["used", "expired"])("opens the page for an owner who is still signed in when the link is %s", async reason => {
  link = () => Response.json({ error: "This link has already been used. It works once.", reason }, { status: 410 });
  session = () => Response.json({ user: { role: "operator" } });
  await press();
  expect(router.replace).toHaveBeenCalledExactlyOnceWith(next); expect(container.querySelector('[role="alert"]')).toBeNull();
  // An older tab still thinks nobody is signed in; the setup page would send the owner to the password page.
  expect(auth.refresh).toHaveBeenCalledOnce(); expect(auth.refresh.mock.invocationCallOrder[0]).toBeLessThan(router.replace.mock.invocationCallOrder[0]);
});

it.each([["nobody is signed in", null], ["a traveler is signed in", { role: "traveler" }]])("offers a new link by email when the link is used and %s", async (_name, user) => {
  link = () => Response.json({ error: "This link has already been used. It works once.", reason: "used" }, { status: 410 });
  session = () => Response.json({ user });
  await press();
  expect(router.replace).not.toHaveBeenCalled(); expect(container.querySelector('[role="alert"]')?.textContent).toBe("This link has already been used. It works once.");
  expect(container.querySelector(`a[href="/auth/signin?method=email&next=${encodeURIComponent(next)}"]`)?.textContent).toContain("Email me a new link");
});

it("does not look for a session when the link was never valid", async () => {
  link = () => Response.json({ error: "This link is not valid.", reason: "invalid" }, { status: 400 });
  session = () => Response.json({ user: { role: "operator" } });
  await press();
  expect(calls()).toEqual(["/api/auth/setup-link"]); expect(router.replace).not.toHaveBeenCalled();
  expect(container.textContent).toContain("This link is not valid.");
});

it("can be pressed again after a dropped connection", async () => {
  link = () => Promise.reject(new TypeError("Failed to fetch"));
  await press();
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("Something went wrong");
  link = () => Response.json({ ok: true, redirect: next });
  await act(async () => Array.from(container.querySelectorAll("button")).find(button => button.textContent === "Try again")!.click());
  expect(router.replace).toHaveBeenCalledExactlyOnceWith(next);
});
