// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import RegionalRequests from "@/app/admin/onboarding/southeast-asia/page";
import { POST } from "@/app/api/regional-interest/route";
import { GET } from "@/app/api/admin/regional-interest/route";
import { regionalWindow } from "@/server/regional-interest";
import { regionalCountries, regionalSlugs, regionalMarkets, registrationLink, type RegionalMarket } from "@/lib/regional-registration";
import { evaluateOutreachCountryGate, outreachDestinationSlugs } from "@/lib/outreach-country-policy";
import { regionalInterest } from "@/drizzle/schema";

const mocks = vi.hoisted(() => ({
  db: vi.fn(), auth: vi.fn(), log: vi.fn(), insert: vi.fn(), values: vi.fn(), onConflictDoNothing: vi.fn(),
  select: vi.fn(), from: vi.fn(), where: vi.fn(), orderBy: vi.fn(), limit: vi.fn(),
}));
vi.mock("@/server/db", () => ({ createDb: mocks.db }));
vi.mock("@/server/admin-auth", () => ({ requireAdmin: mocks.auth }));
vi.mock("@/lib/logger", () => ({ logger: { error: mocks.log } }));
const origin = "https://www.vakaygo.com";
const sample = { name: " Test Person ", businessName: " Test Business ", email: "OWNER@example.org ", market: "bali",
  service: "stay", source: "partner", language: "id", consent: true, website: "" };
const submit = (patch = {}, extra: Record<string, string> = {}) => POST(new Request(origin + "/api/regional-interest", {
  method: "POST", headers: { origin, "content-type": "application/json", ...extra }, body: JSON.stringify({ ...sample, ...patch }),
}));
const list = (args = "market=bali") => GET(new Request(origin + "/api/admin/regional-interest?" + args));
const row = { id: 1, business: "Test Business", name: "Test Person", email: "owner@example.org",
  language: "id", service: "stay", source: "partner", createdAt: "2026-12-28T01:50:00Z" };
beforeEach(() => {
  vi.resetAllMocks();
  for (const f of [mocks.db, mocks.insert, mocks.values, mocks.select, mocks.from, mocks.where, mocks.orderBy]) f.mockReturnValue(mocks);
  mocks.auth.mockResolvedValue({ ok: true });
  mocks.limit.mockResolvedValue([row]);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("records setup consent and protects the first submission for each destination", async () => {
  expect(await (await submit()).json()).toEqual({ success: true });
  expect(mocks.insert).toHaveBeenCalledWith(regionalInterest);
  expect(mocks.values).toHaveBeenCalledWith({ name: row.name, businessName: row.business, email: row.email, market: "bali",
    service: "stay", source: "partner", language: "id", consentVersion: "regional-setup-v1" });
  expect(mocks.onConflictDoNothing).toHaveBeenCalledWith({ target: [regionalInterest.market, regionalInterest.email] });
  expect(await (await submit({ website: "spam" })).json()).toEqual({ success: true });
  expect(mocks.insert).toHaveBeenCalledOnce();
});

it("groups all destinations by country in one admin selector without embedding registrations", () => {
  const html = renderToStaticMarkup(createElement(RegionalRequests));
  expect(regionalCountries).toHaveLength(11);
  expect(html.match(/<optgroup /g)).toHaveLength(11);
  expect(html.match(/<option /g)).toHaveLength(regionalSlugs.length);
  for (const market of regionalSlugs) expect(html).toContain('value="' + market + '"');
  expect(html).toContain("/admin/onboarding/phuket");
  expect(html).not.toContain(row.email);
  expect(mocks.db).not.toHaveBeenCalled();
});

it.each(regionalSlugs)("limits %s registration to the requested setup and keeps it out of outreach", async market => {
  const send = vi.fn();
  vi.stubGlobal("fetch", send);
  const language = regionalMarkets[market].language;
  const areas = outreachDestinationSlugs();
  expect([...areas.open, ...areas.optInOnly]).not.toContain(market);
  expect(evaluateOutreachCountryGate({ islandSlug: market }).allowed).toBe(false);
  expect((await submit({ market, language, consent: false })).status).toBe(400);
  expect((await submit({ market, language: language === "th" ? "vi" : "th" })).status).toBe(400);
  expect(mocks.db).not.toHaveBeenCalled();
  expect((await submit({ market, language })).status).toBe(200);
  expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ market, language, consentVersion: "regional-setup-v1" }));
  if (language !== "en") expect((await submit({ market, language: "en" })).status).toBe(200);
  expect(registrationLink(market, "en", "partner")).toContain("market=" + market + "&lang=en&via=partner");
  expect(mocks.insert.mock.calls.every(([table]) => table === regionalInterest)).toBe(true);
  expect(send).not.toHaveBeenCalled();
});

it.each([{ market: "phuket" }, { market: "elsewhere" }, { market: "__proto__" }, { language: "th" },
  { consent: false }, { consent: "true" }, { name: " " }, { name: "Line\nbreak" }, { email: "invalid" },
  { businessName: "A".repeat(201) }, { source: "campaign" }, { service: "unknown" }, { rate: 500 }, { confirmed: true },
])("rejects invalid or unreviewed fields %#", async patch => {
  expect((await submit(patch)).status).toBe(400);
  expect(mocks.insert).not.toHaveBeenCalled();
});

it("refuses cross-site, oversized, or non-JSON submissions before touching the database", async () => {
  expect((await submit({}, { origin: "https://other.invalid" })).status).toBe(403);
  expect((await submit({}, { "sec-fetch-site": "cross-site" })).status).toBe(403);
  expect((await submit({}, { "content-type": "text/plain" })).status).toBe(415);
  expect((await submit({ name: "x".repeat(9000) })).status).toBe(413);
  expect(mocks.db).not.toHaveBeenCalled();
});

it("does not log submitted personal data on a storage error", async () => {
  mocks.onConflictDoNothing.mockRejectedValueOnce(new Error(row.email));
  expect((await submit()).status).toBe(503);
  expect(JSON.stringify(mocks.log.mock.calls)).not.toContain(row.email);
});

it("requires admin access and a valid market and cursor", async () => {
  mocks.auth.mockResolvedValueOnce({ ok: false, error: new Response(null, { status: 403 }) });
  const res = await list();
  expect(res.status).toBe(403);
  expect(res.headers.get("cache-control")).toContain("no-store");
  for (const val of ["", "market=phuket", "market=constructor", "market=krabi&after=-1", "market=bali&after=2147483648"]) {
    expect((await list(val)).status).toBe(400);
  }
  expect(mocks.db).not.toHaveBeenCalled();
});

// Independent UTC fixtures for the same Monday 09:00 local opening.
const openingUtc = {
  "indonesia-east": "00:00", "timor-leste": "00:00",
  bali: "01:00", "indonesia-central": "01:00", brunei: "01:00", malaysia: "01:00", philippines: "01:00", singapore: "01:00",
  "indonesia-west": "02:00", cambodia: "02:00", laos: "02:00", thailand: "02:00", vietnam: "02:00",
  krabi: "02:00", bangkok: "02:00", "koh-samui": "02:00", "da-nang": "02:00",
  myanmar: "02:30",
} satisfies Record<RegionalMarket, string>;

it.each(regionalSlugs)("protects %s admin contacts at the precise local opening and closing times", async market => {
  const start = Date.parse("2026-12-28T" + openingUtc[market] + ":00Z");
  const duration = 8 * 60 * 60 * 1000;
  const read = () => list("market=" + market);
  mocks.auth.mockResolvedValueOnce({ ok: false, error: new Response(null, { status: 403 }) });
  expect((await read()).status).toBe(403);
  expect(mocks.db).not.toHaveBeenCalled();
  vi.useFakeTimers();
  for (const delta of [-86_400_000, -1, 0, duration - 1, duration, 4 * 86_400_000]) {
    vi.setSystemTime(start + delta);
    const res = await read();
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const page = await res.json();
    const open = delta >= 0 && delta < duration;
    expect(page).toMatchObject({ market, open, remainingMs: open ? duration - delta : 0 });
    if (open) {
      expect(page.localTime).toBe(delta === 0 ? "09:00" : "16:59");
      expect(page.requests[0].contact).toEqual({ business: row.business, name: row.name, email: row.email });
    } else {
      expect(page.requests[0].contact).toBeNull();
      expect(JSON.stringify(page)).not.toMatch(/Test Person|Test Business|owner@/);
    }
  }
});

it("keeps contacts private if the runtime cannot resolve local time", async () => {
  vi.useFakeTimers().setSystemTime(new Date("2026-12-28T15:00:00Z"));
  vi.stubGlobal("Intl", { DateTimeFormat: class { constructor() { throw new RangeError("Unsupported time zone"); } } });
  const page = await (await list("market=myanmar")).json();
  expect(page).toMatchObject({ open: false, remainingMs: 0, requests: [{ contact: null }] });
});

it.each([
  ["27T04:00", false, false], ["28T00:59", false, false], ["28T01:00", true, false],
  ["28T02:00", true, true], ["28T08:59", true, true], ["28T09:00", false, true], ["28T10:00", false, false],
] as const)("redacts details at local cutoffs, UTC %s", async (at, bali, krabi) => {
  const now = new Date("2026-12-" + at + ":00Z");
  vi.useFakeTimers().setSystemTime(now);
  expect(regionalWindow("krabi", now).open).toBe(krabi);
  expect(regionalWindow("da-nang", now).open).toBe(krabi);
  const res = await list();
  expect(res.headers.get("cache-control")).toContain("no-store");
  const page = await res.json();
  expect(page.open).toBe(bali);
  if (bali) {
    expect(page.remainingMs).toBe(Date.parse("2026-12-28T09:00:00Z") - now.getTime());
    expect(page.requests[0].contact.email).toBe(row.email);
  } else {
    expect(page.remainingMs).toBe(0);
    expect(JSON.stringify(page)).not.toMatch(/Test Person|Test Business|owner@/);
  }
});

it("returns the last visible key when there are more applications", async () => {
  mocks.limit.mockResolvedValueOnce(Array.from({ length: 51 }, (_, i) => ({ ...row, id: 100 + i })));
  const result = await (await list()).json();
  expect(result.requests).toHaveLength(50);
  expect(result.next).toBe(149);
});
