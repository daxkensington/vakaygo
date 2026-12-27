// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { inquiryOnboardingQuery, summarizeInquiries } from "@/server/inquiry-onboarding";
import { GET } from "@/app/api/admin/onboarding/inquiries/route";

const mock = vi.hoisted(() => ({ auth: vi.fn(), execute: vi.fn(), log: vi.fn() }));
vi.mock("@/server/admin-auth", () => ({ requireAdmin: mock.auth }));
vi.mock("@/lib/logger", () => ({ logger: { error: mock.log } }));
vi.mock("@neondatabase/serverless", () => ({ neon: vi.fn() }));
vi.mock("drizzle-orm/neon-http", () => ({ drizzle: () => ({ execute: mock.execute }) }));

const row = {
  market: "Jamaica", destination: "jamaica", slug: "sunset", title: "Sunset", visible: true,
  observed: "2026-12-27T12:00:00Z", inquiries: 4, replies: 1, answers_accepted: 1,
  open: 3, soon: 2, today: 1, sent: 1, queued: 0, restricted: 1, unrecorded: 0,
  accepted: 2, legacy: 1, verified: false, after_reply: false, after_request: false,
};
beforeEach(() => {
  vi.resetAllMocks();
  mock.auth.mockResolvedValue({ ok: true });
});

it.each([401, 403])("checks staff access before any query (%i)", async status => {
  mock.auth.mockResolvedValue({ ok: false, error: Response.json({ error: "denied" }, { status }) });
  const res = await GET();
  expect(res.status).toBe(status);
  expect(res.headers.get("cache-control")).toContain("no-store");
  expect(mock.execute).not.toHaveBeenCalled();
});

it("returns only public listing fields and operational counts, never inquiry details", async () => {
  mock.execute.mockResolvedValue({ rows: [
    { ...row, traveler_email: "private@example.invalid", message: "confidential", contact: "confidential", answer_token_hash: "confidential" },
    { ...row, title: "Private title", visible: false, slug: "private-business" },
    { ...row, destination: "//other.example.invalid" },
  ] });
  const res = await GET();
  expect(res.headers.get("cache-control")).toBe("private, no-store");
  const out = await res.json();
  expect(out.listings[0]).toMatchObject({ href: "/jamaica/sunset", answersAccepted: 1, other: 1, followupsAccepted: 2 });
  expect(out.listings[1]).toMatchObject({ title: "Unpublished listing", href: null });
  expect(out.listings[2].href).toBeNull();
  expect(JSON.stringify(out)).not.toMatch(/private|confidential|answer_token|other\.example/i);
  const { sql } = new PgDialect().sqlToQuery(inquiryOnboardingQuery());
  expect(sql).not.toMatch(/traveler_email\b|message\b|answer_token|business_answer_details|business_answer_contact|\b(?:insert|update|delete)\b/i);
});

it("does not turn an old or revoked proof into a verified conversion", () => {
  const { listings } = summarizeInquiries([
    { ...row, verified: true, after_request: true, after_reply: true },
    { ...row, verified: true, after_request: true },
    { ...row, verified: false, after_request: true, after_reply: true },
    { ...row, verified: true },
  ]);
  expect(listings.map(l => [l.verifiedAfterInquiry, l.verifiedAfterReply])).toEqual([[true,true],[true,false],[false,false],[false,false]]);
  expect(summarizeInquiries([]).listings).toEqual([]);
});

it("returns no database details if reporting is unavailable", async () => {
  mock.execute.mockRejectedValue(new Error("private response"));
  const res = await GET();
  expect(res.status).toBe(503);
  expect(await res.text()).not.toContain("private response");
  expect(JSON.stringify(mock.log.mock.calls)).not.toContain("private response");
});
