import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CurrencyProvider, useCurrency } from "@/lib/currency";

let root: Root;
let display: ReturnType<typeof useCurrency>;

function Probe() {
  const current = useCurrency();
  React.useEffect(() => { display = current; }, [current]);
  return null;
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn());
  root = createRoot(document.createElement("div"));
});

afterEach(() => {
  act(() => root.unmount());
  localStorage.clear();
  vi.unstubAllGlobals();
});

async function renderWithRates(rates: Record<string, number>) {
  localStorage.setItem("vakaygo_currency", "CAD");
  localStorage.setItem("vakaygo_exchange_rates", JSON.stringify({ rates, updatedAt: Date.now() }));
  await act(async () => root.render(<CurrencyProvider><Probe /></CurrencyProvider>));
  expect(fetch).not.toHaveBeenCalled();
}

it("preserves baht in the default context without presenting it as USD", () => {
  act(() => root.render(<Probe />));
  expect(display.format(1250.75, "THB")).toBe("THB 1250.75");
  expect(display.convert(1250.75, "THB")).toBe(Infinity);
  expect(display.format(12)).toBe("$12");
});

it("leaves unsupported prices in their source currency while converting supported listings", async () => {
  await renderWithRates({ USD: 1, EUR: 0.8, CAD: 1.6, THB: 1 });
  expect(display.format(850, " thb ")).toBe("THB 850.00");
  expect(display.format(850, "JPY")).toBe("JPY 850.00");
  expect(display.convert(850, "THB")).toBe(Infinity);
  expect(display.format(100, "EUR")).toBe("CA$200.00");
  expect(display.format(100)).toBe("CA$160.00");
  expect(display.format(100, "CAD")).toBe("CA$100.00");
});

it("handles missing or invalid rates without substituting one", async () => {
  await renderWithRates({ USD: 1, CAD: 1.6, EUR: 0, XCD: -2 });
  expect(display.format(12.5, "EUR")).toBe("EUR 12.50");
  expect(display.format(12.5, "GBP")).toBe("GBP 12.50");
  expect(display.format(12.5, "XCD")).toBe("XCD 12.50");
});

it("preserves the source price if the target rate is absent", async () => {
  await renderWithRates({ USD: 1, EUR: 0.8 });
  expect(display.format(120, "EUR")).toBe("EUR 120.00");
  expect(display.format(120, "CAD")).toBe("CA$120.00");
});

it("rejects unknown codes and unusable amounts", () => {
  act(() => root.render(<Probe />));
  for (const code of ["", "ZZZ", "XXX", "US$", "BAHT", "constructor"]) {
    expect(display.format(15, code)).toBe("Price unavailable");
  }
  for (const amount of [NaN, Infinity, -1]) {
    expect(display.format(amount, "THB")).toBe("Price unavailable");
    expect(display.format(amount, "USD")).toBe("Price unavailable");
  }
});
