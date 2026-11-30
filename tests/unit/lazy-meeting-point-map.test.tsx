import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const observerState = vi.hoisted(() => ({ callback: null as null | ((entries: { isIntersecting: boolean }[]) => void) }));
vi.mock("next/dynamic", () => ({ default: () => () => React.createElement("div", { "data-testid": "meeting-map" }) }));
import { LazyMeetingPointMap } from "@/components/listings/lazy-meeting-point-map";

let root: Root;
let container: HTMLDivElement;
let originalObserver: typeof IntersectionObserver | undefined;

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  observerState.callback = null;
  originalObserver = window.IntersectionObserver;
  window.IntersectionObserver = class {
    constructor(callback: (entries: { isIntersecting: boolean }[]) => void) { observerState.callback = callback; }
    observe() {}
    disconnect() {}
  } as unknown as typeof IntersectionObserver;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  window.IntersectionObserver = originalObserver as typeof IntersectionObserver;
  vi.unstubAllGlobals();
});

it("defers the map until its container approaches the viewport", async () => {
  await act(async () => root.render(<LazyMeetingPointMap lat={12} lng={-61} />));
  expect(container.querySelector('[data-testid="meeting-map"]')).toBeNull();
  expect(observerState.callback).not.toBeNull();
  await act(async () => observerState.callback!([{ isIntersecting: true }]));
  expect(container.querySelector('[data-testid="meeting-map"]')).not.toBeNull();
});

it("loads immediately when IntersectionObserver is unavailable", async () => {
  window.IntersectionObserver = undefined as unknown as typeof IntersectionObserver;
  await act(async () => root.render(<LazyMeetingPointMap lat={12} lng={-61} />));
  expect(container.querySelector('[data-testid="meeting-map"]')).not.toBeNull();
});
