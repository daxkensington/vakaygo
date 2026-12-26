import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { ScrollToTop } from "@/components/layout/scroll-to-top";

vi.mock("next/navigation", () => ({ usePathname: () => "/" }));

it.each([
  { path: "/#book-now", available: true, resets: 0 },
  { path: "/#book-now", available: false, resets: 1 },
  { path: "/", available: true, resets: 1 },
])("keeps a section jump only when the target is present ($path, available=$available)", async ({ path, available, resets }) => {
  const previous = window.location.href;
  const scroll = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const section = document.createElement("section");
  section.id = "book-now";
  if (available) document.body.append(section);
  const root = createRoot(document.createElement("div"));
  try {
    window.history.replaceState(null, "", path);
    await act(async () => root.render(<ScrollToTop />));
    expect(scroll).toHaveBeenCalledTimes(resets);
    if (resets) expect(scroll).toHaveBeenCalledWith(0, 0);
  } finally {
    await act(async () => root.unmount());
    section.remove();
    window.history.replaceState(null, "", previous);
    scroll.mockRestore();
    vi.unstubAllGlobals();
  }
});
