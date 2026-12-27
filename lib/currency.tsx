"use client";

import { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef, type ReactNode } from "react";

// ─── Fallback rates (used before live rates load) ──────────────
const FALLBACK_RATES: Record<string, number> = {
  USD: 1,
  XCD: 2.70,
  EUR: 0.92,
  GBP: 0.79,
  CAD: 1.36,
  TTD: 6.78,
  JMD: 155.0,
  BBD: 2.00,
  DOP: 60.5,
  MXN: 20.1,
  COP: 4150.0,
  CRC: 512.0,
};

export const CURRENCY_SYMBOLS: Record<string, string> = {
  USD: "$",
  XCD: "EC$",
  EUR: "\u20AC",
  GBP: "\u00A3",
  CAD: "CA$",
  TTD: "TT$",
  JMD: "J$",
  BBD: "Bds$",
  DOP: "RD$",
  MXN: "MX$",
  COP: "COL$",
  CRC: "\u20A1",
};

export const CURRENCY_FLAGS: Record<string, string> = {
  USD: "\uD83C\uDDFA\uD83C\uDDF8",
  XCD: "\uD83C\uDDEC\uD83C\uDDE9",
  EUR: "\uD83C\uDDEA\uD83C\uDDFA",
  GBP: "\uD83C\uDDEC\uD83C\uDDE7",
  CAD: "\uD83C\uDDE8\uD83C\uDDE6",
  TTD: "\uD83C\uDDF9\uD83C\uDDF9",
  JMD: "\uD83C\uDDEF\uD83C\uDDF2",
  BBD: "\uD83C\uDDE7\uD83C\uDDE7",
  DOP: "\uD83C\uDDE9\uD83C\uDDF4",
  MXN: "\uD83C\uDDF2\uD83C\uDDFD",
  COP: "\uD83C\uDDE8\uD83C\uDDF4",
  CRC: "\uD83C\uDDE8\uD83C\uDDF7",
};

export const CURRENCY_NAMES: Record<string, string> = {
  USD: "US Dollar",
  XCD: "Eastern Caribbean Dollar",
  EUR: "Euro",
  GBP: "British Pound",
  CAD: "Canadian Dollar",
  TTD: "Trinidad & Tobago Dollar",
  JMD: "Jamaican Dollar",
  BBD: "Barbadian Dollar",
  DOP: "Dominican Peso",
  MXN: "Mexican Peso",
  COP: "Colombian Peso",
  CRC: "Costa Rican Colón",
};

export const POPULAR_CURRENCIES = ["USD", "EUR", "GBP", "CAD"];
export const CARIBBEAN_CURRENCIES = ["XCD", "BBD", "JMD", "TTD", "DOP"];
export const LATAM_CURRENCIES = ["MXN", "COP", "CRC"];
export const CURRENCIES = [...POPULAR_CURRENCIES, ...CARIBBEAN_CURRENCIES, ...LATAM_CURRENCIES];

const LOCALSTORAGE_RATES_KEY = "vakaygo_exchange_rates";
const LOCALSTORAGE_CURRENCY_KEY = "vakaygo_currency";
const CACHE_TTL = 60 * 60 * 1000; // 1 hour

type CachedRates = {
  rates: Record<string, number>;
  updatedAt: number;
  source: string;
};

function loadCachedRates(): CachedRates | null {
  try {
    const raw = localStorage.getItem(LOCALSTORAGE_RATES_KEY);
    if (!raw) return null;
    const cached = JSON.parse(raw) as CachedRates;
    if (Date.now() - cached.updatedAt < CACHE_TTL) return cached;
    return null;
  } catch {
    return null;
  }
}

function saveCachedRates(data: CachedRates) {
  try {
    localStorage.setItem(LOCALSTORAGE_RATES_KEY, JSON.stringify(data));
  } catch {
    // Quota exceeded — ignore
  }
}

type CurrencyContextValue = {
  currency: string;
  setCurrency: (code: string) => void;
  convert: (amount: number, fromCurrency?: string) => number;
  format: (amount: number, fromCurrency?: string) => string;
  symbol: string;
  rates: Record<string, number>;
  ratesUpdatedAt: number | null;
  ratesLoading: boolean;
};

const CurrencyContext = createContext<CurrencyContextValue | null>(null);

const isoCurrencies = typeof Intl.supportedValuesOf === "function"
  ? new Set(Intl.supportedValuesOf("currency"))
  : null;

function sourceCode(value: string) {
  return typeof value === "string" ? value.trim().toUpperCase() : "";
}

function knownSource(code: string) {
  if (!/^[A-Z]{3}$/.test(code) || code === "XXX" || code === "XTS") return false;
  if (CURRENCIES.includes(code)) return true;
  if (isoCurrencies) return isoCurrencies.has(code);
  return typeof Intl.DisplayNames === "function" &&
    !!new Intl.DisplayNames("en", { type: "currency", fallback: "none" }).of(code);
}

function priceDisplay(currency: string, rates: Record<string, number>, digits = 2) {
  function convert(amount: number, fromCurrency = "USD") {
    const source = sourceCode(fromCurrency);
    // Map price sorting already puts missing prices last using Infinity.
    if (!Number.isFinite(amount) || amount < 0 || !CURRENCIES.includes(source)) return Infinity;
    if (source === currency) return amount;
    const from = rates?.[source];
    const to = rates?.[currency];
    if (!Number.isFinite(from) || from <= 0 || !Number.isFinite(to) || to <= 0) return Infinity;
    return amount * (to / from);
  }

  function format(amount: number, fromCurrency = "USD") {
    const converted = convert(amount, fromCurrency);
    if (Number.isFinite(converted)) return `${CURRENCY_SYMBOLS[currency]}${converted.toFixed(digits)}`;
    const source = sourceCode(fromCurrency);
    return Number.isFinite(amount) && amount >= 0 && knownSource(source)
      ? `${source} ${amount.toFixed(2)}`
      : "Price unavailable";
  }

  return { convert, format };
}

export function CurrencyProvider({ children }: { children: ReactNode }) {
  const [currency, setCurrencyState] = useState("USD");
  const [rates, setRates] = useState<Record<string, number>>(FALLBACK_RATES);
  const [ratesUpdatedAt, setRatesUpdatedAt] = useState<number | null>(null);
  const [ratesLoading, setRatesLoading] = useState(true);
  const fetchedRef = useRef(false);

  // Load persisted currency selection + cached rates
  useEffect(() => {
    // Storage access throws in some private modes and when site data is blocked.
    // This provider wraps every page, so a throw here would blank the whole site.
    let stored: string | null = null;
    try {
      stored = localStorage.getItem(LOCALSTORAGE_CURRENCY_KEY);
    } catch {
      stored = null;
    }
    if (stored && CURRENCIES.includes(stored)) {
      setCurrencyState(stored);
    }

    const cached = loadCachedRates();
    if (cached) {
      setRates(cached.rates);
      setRatesUpdatedAt(cached.updatedAt);
      setRatesLoading(false);
    }
  }, []);

  // Fetch live rates
  useEffect(() => {
    if (fetchedRef.current) return;
    fetchedRef.current = true;

    const cached = loadCachedRates();
    if (cached) {
      // Already have fresh cached rates, skip network call
      setRates(cached.rates);
      setRatesUpdatedAt(cached.updatedAt);
      setRatesLoading(false);
      return;
    }

    async function fetchRates() {
      try {
        const res = await fetch("/api/exchange-rates");
        if (!res.ok) throw new Error("Failed to fetch rates");
        const data = await res.json();
        setRates(data.rates);
        setRatesUpdatedAt(data.updatedAt);
        saveCachedRates({ rates: data.rates, updatedAt: data.updatedAt, source: data.source });
      } catch {
        // Keep fallback rates
      } finally {
        setRatesLoading(false);
      }
    }

    fetchRates();
  }, []);

  const setCurrency = useCallback((code: string) => {
    if (CURRENCIES.includes(code)) {
      setCurrencyState(code);
      try {
        localStorage.setItem(LOCALSTORAGE_CURRENCY_KEY, code);
      } catch {
        // The choice still applies for this visit; it just is not remembered.
      }
    }
  }, []);

  const { convert, format } = useMemo(() => priceDisplay(currency, rates), [currency, rates]);

  const symbol = CURRENCY_SYMBOLS[currency] || "$";

  return (
    <CurrencyContext.Provider
      value={{ currency, setCurrency, convert, format, symbol, rates, ratesUpdatedAt, ratesLoading }}
    >
      {children}
    </CurrencyContext.Provider>
  );
}

const DEFAULT_CURRENCY_CONTEXT: CurrencyContextValue = {
  currency: "USD",
  setCurrency: () => {},
  ...priceDisplay("USD", FALLBACK_RATES, 0),
  symbol: "$",
  rates: FALLBACK_RATES,
  ratesUpdatedAt: null,
  ratesLoading: false,
};

export function useCurrency() {
  const ctx = useContext(CurrencyContext);
  return ctx ?? DEFAULT_CURRENCY_CONTEXT;
}
