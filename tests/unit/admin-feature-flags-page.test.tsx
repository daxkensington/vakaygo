import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import FeatureFlagsPage from "@/app/admin/feature-flags/page";

// The API identifies a flag by `key` and returns no `id`; the page once sent
// updates to /api/admin/feature-flags/undefined, so no switch could be changed.
const flags = [
  { key: "alpha_enabled", description: "First", enabled: false, rolloutPercent: 100 },
  { key: "beta_enabled", description: "Second", enabled: false, rolloutPercent: 100 },
];
let root: Root, container: HTMLDivElement, fetchMock: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fetchMock = vi.fn(async (_url: string, options?: RequestInit) => {
    if (!options?.method) return new Response(JSON.stringify({ flags }));
    const body = JSON.parse(String(options.body));
    if (options.method === "POST") return new Response(JSON.stringify({ flag: { enabled: false, ...body } }), { status: 201 });
    return new Response(JSON.stringify({ flag: { ...flags[0], ...body } }));
  });
  vi.stubGlobal("fetch", fetchMock);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root.render(<FeatureFlagsPage />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const calls = (method: string) => fetchMock.mock.calls.filter((call) => call[1]?.method === method);
const button = (text: string) => [...container.querySelectorAll("button")].filter((b) => b.textContent?.trim() === text);
const fill = (input: HTMLInputElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});

it("switches only the chosen flag, addressed by key on the real endpoint", async () => {
  await act(async () => button("OFF")[0].click());
  expect(calls("PUT")).toHaveLength(1);
  expect(calls("PUT")[0][0]).toBe("/api/admin/feature-flags");
  expect(JSON.parse(calls("PUT")[0][1].body)).toEqual({ key: "alpha_enabled", enabled: true });
  expect(button("ON")).toHaveLength(1);
  expect(button("OFF")).toHaveLength(1);
});

it("shows a new flag by name straight after creating it", async () => {
  await act(async () => button("New Flag")[0].click());
  await fill(container.querySelector<HTMLInputElement>('input[placeholder="e.g., new_checkout_flow"]')!, "gamma_enabled");
  await act(async () => button("Create Flag")[0].click());
  expect(calls("POST")).toHaveLength(1);
  expect(container.textContent).toContain("gamma_enabled");
  expect(button("OFF")).toHaveLength(3);
});
