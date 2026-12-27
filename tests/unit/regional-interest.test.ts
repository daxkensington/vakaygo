// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST } from "@/app/api/regional-interest/route";
import { GET } from "@/app/api/admin/regional-interest/route";
import { regionalWindow } from "@/server/regional-interest";
import { regionalSlugs, regionalMarkets, registrationLink } from "@/lib/regional-registration";
import { outreachDestinationSlugs } from "@/lib/outreach-country-policy";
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
afterEach(() => vi.useRealTimers());

it("records setup consent and protects the first submission for each destination", async () => {
  expect(await (await submit()).json()).toEqual({ success: true });
  expect(mocks.insert).toHaveBeenCalledWith(regionalInterest);
  expect(mocks.values).toHaveBeenCalledWith({ name: row.name, businessName: row.business, email: row.email, market: "bali",
    service: "stay", source: "partner", language: "id", consentVersion: "regional-setup-v1" });
  expect(mocks.onConflictDoNothing).toHaveBeenCalledWith({ target: [regionalInterest.market, regionalInterest.email] });
  expect(await (await submit({ website: "spam" })).json()).toEqual({ success: true });
  expect(mocks.insert).toHaveBeenCalledOnce();
  const areas = outreachDestinationSlugs();
  for (const market of regionalSlugs) {
    expect([...areas.open, ...areas.optInOnly]).not.toContain(market);
    expect((await submit({ market, language: regionalMarkets[market].language })).status).toBe(200);
    expect((await submit({ market, language: "en" })).status).toBe(200);
    expect(registrationLink(market, "en", "partner")).toContain("market=" + market + "&lang=en&via=partner");
  }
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
