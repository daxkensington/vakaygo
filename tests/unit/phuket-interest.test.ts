// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/operator-interest/route";
import { GET } from "@/app/api/admin/operator-interest/route";
import { outreachDestinationSlugs } from "@/lib/outreach-country-policy";

const mocks = vi.hoisted(() => ({
  db: vi.fn(), auth: vi.fn(), logger: vi.fn(), insert: vi.fn(), values: vi.fn(), onConflictDoNothing: vi.fn(),
  select: vi.fn(), from: vi.fn(), where: vi.fn(), orderBy: vi.fn(), limit: vi.fn(),
}));
vi.mock("@/server/db", () => ({ createDb: mocks.db }));
vi.mock("@/server/admin-auth", () => ({ requireAdmin: mocks.auth }));
vi.mock("@/lib/logger", () => ({ logger: { error: mocks.logger } }));

const form = { name: " Pim ", businessName: " ภูเก็ต ", email: " TEST@Example.org ", source: "partner",
  service: "transfer", language: "th", consent: true, website: "" };
const submit = (patch = {}, origin = "https://vakaygo.com") =>
  POST(new Request("https://vakaygo.com/api/operator-interest", {
    method: "POST", headers: { origin, "Content-Type": "application/json" }, body: JSON.stringify({ ...form, ...patch }),
  }));
const list = (after = "0") => GET(new Request("https://vakaygo.com/api/admin/operator-interest?after=" + after));
const row = { id: 1, name: "Pim", business: "ภูเก็ต", email: "test@example.org", source: "phuket-v1:th:transfer:partner", createdAt: "2026-12-28T01:50:00Z" };

beforeEach(() => {
  vi.resetAllMocks();
  for (const f of [mocks.db, mocks.insert, mocks.values, mocks.select, mocks.from, mocks.where, mocks.orderBy]) f.mockReturnValue(mocks);
  mocks.auth.mockResolvedValue({ ok: true });
  mocks.limit.mockResolvedValue([row, { ...row, id: 2, source: "phuket-v1:untrusted" }]);
});
afterEach(() => vi.useRealTimers());

describe("Phuket pilot registration", () => {
  it("records a normalized request with a versioned source and never overwrites a prior registration", async () => {
    expect(await (await submit()).json()).toEqual({ success: true });
    expect(mocks.values).toHaveBeenCalledWith({
      type: "operator", island: "phuket", name: "Pim", email: row.email, businessName: row.business, source: row.source,
    });
    expect(mocks.onConflictDoNothing).toHaveBeenCalledOnce();
    const slugs = outreachDestinationSlugs();
    expect([...slugs.open, ...slugs.optInOnly]).not.toContain("phuket");
  });
  it("stores only owner-confirmed service fields, never the text that went to the AI", async () => {
    const profile = { title: "Phuket Old Town walk", priceTHB: 800.25, unit: "person", capacity: 6, confirmed: true };
    expect((await submit({ profile })).status).toBe(200);
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ operatorProfile: profile }));
    for (const patch of [{ confirmed: false }, { capacity: 0 }, { capacity: 501 }, { priceTHB: 1.001 },
      { priceTHB: 0 }, { unit: undefined }, { priceTHB: undefined }, { unit: "night" },
      { title: "Email me at name@example.org" }, { title: "https://example.org/" }, { description: "raw input" }]) {
      expect((await submit({ profile: { ...profile, ...patch } })).status).toBe(400);
    }
    expect(mocks.values).toHaveBeenCalledOnce();
  });
  it("permits a confirmed title without a price instead of guessing one", async () => {
    const profile = { title: "รับส่งสนามบิน", confirmed: true };
    expect((await submit({ profile })).status).toBe(200);
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ operatorProfile: profile }));
  });
  it("blocks cross-site or invalid requests and silently discards the honeypot", async () => {
    expect((await submit({}, "https://other.example")).status).toBe(403);
    for (const patch of [{ consent: false }, { consent: "yes" }, { consent: undefined }, { service: "hotel" },
      { language: "other" }, { source: "partner:campaign" }, { email: "x" }, { businessName: "  " },
      { name: "Bad\nHeader" }, { businessName: "x".repeat(201) }, { price: 200 }]) {
      expect((await submit(patch)).status).toBe(400);
    }
    expect((await submit({ website: "spam" })).status).toBe(200);
    expect(mocks.db).not.toHaveBeenCalled();
  });
  it("accepts same-origin browser posts when Next normalizes a loopback URL and still checks the port", async () => {
    const local = (origin: string, site = "same-origin") => POST(new Request("http://localhost:3127/api/operator-interest", {
      method: "POST", headers: { host: "127.0.0.1:3127", origin, "sec-fetch-site": site, "content-type": "application/json" },
      body: JSON.stringify(form),
    }));
    expect((await local("http://127.0.0.1:3127")).status).toBe(200);
    expect((await local("http://127.0.0.1:3126")).status).toBe(403);
    expect((await local("http://127.0.0.1:3127", "cross-site")).status).toBe(403);
    expect(mocks.db).toHaveBeenCalledOnce();
  });
  it("fails visibly if storage fails without leaking contact data", async () => {
    mocks.onConflictDoNothing.mockRejectedValueOnce(new Error(row.email));
    const res = await submit();
    expect(res.status).toBe(503);
    expect((await res.text()) + JSON.stringify(mocks.logger.mock.calls)).not.toContain(row.email);
  });
});

describe("Phuket admin requests", () => {
  it("sorts profile completeness without exposing private details after hours", async () => {
    const profile = { title: "Private airport transfer", priceTHB: 1000, unit: "vehicle", capacity: 4, confirmed: true };
    mocks.limit.mockResolvedValue([{ ...row, profile }, { ...row, id: 2, profile: { title: profile.title, confirmed: true } }, { ...row, id: 3 }]);
    vi.useFakeTimers().setSystemTime(new Date("2026-12-28T02:05:00Z"));
    const open = await (await list()).json();
    expect(open.requests[0].profile).toEqual(profile);
    vi.setSystemTime(new Date("2026-12-28T10:00:00Z"));
    const closed = await (await list()).json();
    expect(closed.requests.map((r: { stage: string }) => r.stage)).toEqual(["complete", "partial", "interest"]);
    expect(JSON.stringify(closed)).not.toMatch(/Private airport transfer|priceTHB|test@example/);
  });
  it("checks admin access and the cursor before any database read", async () => {
    mocks.auth.mockResolvedValueOnce({ ok: false, error: new Response(null, { status: 403 }) });
    const res = await list();
    expect(res.status).toBe(403);
    expect(res.headers.get("Cache-Control")).toContain("no-store");
    expect((await list("-1")).status).toBe(400);
    expect(mocks.db).not.toHaveBeenCalled();
  });
  it.each([["27T05:00", false], ["28T01:59", false], ["28T02:00", true], ["28T09:59", true], ["28T10:00", false]])(
    "uses Phuket weekday hours at %s UTC", async (time, allowed) => {
      vi.useFakeTimers().setSystemTime(new Date("2026-12-" + time + ":00Z"));
      const res = await list();
      expect(res.headers.get("Cache-Control")).toBe("private, no-store");
      const data = await res.json();
      expect(data.open).toBe(allowed);
      expect(data.requests).toHaveLength(1);
      expect(data.requests[0]).toMatchObject({ business: row.business, language: "th", service: "transfer", source: "partner" });
      if (allowed) expect(data.requests[0].contact).toEqual({ email: row.email, name: row.name });
      else expect(JSON.stringify(data)).not.toMatch(/Pim|test@example/);
    });
});
