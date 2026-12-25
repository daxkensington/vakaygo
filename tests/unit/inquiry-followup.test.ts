// @vitest-environment node
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const logger = vi.hoisted(() => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn() }));
const mail = vi.hoisted(() => ({ sendInquiryNoAnswerYet: vi.fn(), sendInquiryAnswerToTraveler: vi.fn(), sendInquiryAnswerToTeam: vi.fn() }));
const jobs = vi.hoisted(() => ({ runInquirySmsQueue: vi.fn(), deliverPendingBusinessAnswers: vi.fn() }));
const followups = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger }));
vi.mock("@/lib/env", () => ({ SESSION_SECRET: () => new TextEncoder().encode("unit-test-secret-of-at-least-32-characters") }));
vi.mock("@/server/email-requests", () => mail);
vi.mock("@/server/inquiry-sms", () => ({ runInquirySmsQueue: jobs.runInquirySmsQueue }));
vi.mock("@neondatabase/serverless", () => ({ neon: () => { throw new Error("tests pass their own query"); } }));

import { INQUIRY_FOLLOWUP_BATCH, INQUIRY_FOLLOWUP_FLAG, runInquiryFollowups } from "@/server/inquiry-followup";
import {
  ALTERNATIVES_SQL, AUTHORIZE_INQUIRY_EMAIL_SQL, FINISH_INQUIRY_EMAIL_SQL, FLAG_SQL, FOLLOWUP_CLAIM_SQL, FOLLOWUP_DUE_SQL,
} from "@/lib/inquiry-automation-sql";
import { openInquirySql } from "@/lib/inquiry-relay";
import { DEMO_OPERATOR_ID } from "@/lib/booking-validation";

const first = "22222222-2222-4222-8222-222222222222";
const second = "33333333-3333-4333-8333-333333333333";
const listingId = "11111111-1111-4111-8111-111111111111";
const claimed = (patch: Record<string, unknown> = {}) => ({
  travelerEmail: "traveler@example.invalid", startDate: "2027-02-12", endDate: null, partySize: 4, listingId,
  title: "Beacon Taxi", slug: "beacon-taxi", type: "transfer", islandId: 9, islandSlug: "st-vincent", islandName: "St. Vincent", ...patch,
});

function db(options: { enabled?: boolean; due?: string[]; claims?: Record<string, Record<string, unknown> | null>; alternatives?: unknown[] | Error } = {}) {
  return vi.fn(async (text: string, values: unknown[]) => {
    if (text === FLAG_SQL) return options.enabled === false ? [{ enabled: false }] : [{ enabled: true }];
    if (text === FOLLOWUP_DUE_SQL) return (options.due ?? [first]).map(id => ({ id }));
    if (text === AUTHORIZE_INQUIRY_EMAIL_SQL || text === FINISH_INQUIRY_EMAIL_SQL) return [{ id: values[0] }];
    if (text === FOLLOWUP_CLAIM_SQL) {
      const claims: Record<string, Record<string, unknown> | null> = options.claims ?? { [first]: claimed() };
      const row = claims[String(values[0])];
      return row ? [row] : [];
    }
    if (text === ALTERNATIVES_SQL) { if (options.alternatives instanceof Error) throw options.alternatives; return options.alternatives ?? [{ title: "Island Cabs", slug: "island-cabs", rating: 4.8, reviews: 31 }]; }
    return [];
  });
}
const calls = (query: ReturnType<typeof db>, text: string) => query.mock.calls.filter(call => call[0] === text);

beforeEach(() => { vi.clearAllMocks(); mail.sendInquiryNoAnswerYet.mockImplementation(async (_message, options) => { await options.beforeSend("1".repeat(64)); return "resend-accepted"; }); });

describe("which inquiries are due a follow-up", () => {
  it("are open, unanswered, never followed up, and two days old or close to the date", () => {
    expect(FOLLOWUP_DUE_SQL).toContain(openInquirySql("q"));
    expect(FOLLOWUP_DUE_SQL).toContain("q.business_answered_at IS NULL");
    expect(FOLLOWUP_DUE_SQL).toContain("q.traveler_followup_at IS NULL");
    expect(FOLLOWUP_DUE_SQL).toContain("interval '48 hours'");
    expect(FOLLOWUP_DUE_SQL).toContain("interval '12 hours'");
    expect(FOLLOWUP_CLAIM_SQL).toContain("traveler_followup_at IS NULL");
    expect(FOLLOWUP_CLAIM_SQL).toContain("business_answered_at IS NULL");
    expect(FOLLOWUP_DUE_SQL).toContain("q.traveler_email_delivery_v2");
  });
});

describe("runInquiryFollowups", () => {
  it("sends one email with other listings to ask", async () => {
    const query = db();
    expect(await runInquiryFollowups({ query })).toEqual({ enabled: true, dryRun: false, due: 1, sent: 1, failed: 0 });
    expect(query).toHaveBeenCalledWith(FLAG_SQL, [INQUIRY_FOLLOWUP_FLAG]);
    expect(query).toHaveBeenCalledWith(FOLLOWUP_DUE_SQL, [INQUIRY_FOLLOWUP_BATCH]);
    expect(query).toHaveBeenCalledWith(ALTERNATIVES_SQL, [9, "transfer", listingId, DEMO_OPERATOR_ID]);
    expect(mail.sendInquiryNoAnswerYet).toHaveBeenCalledExactlyOnceWith({
      to: "traveler@example.invalid", listingTitle: "Beacon Taxi", listingUrl: "https://vakaygo.com/st-vincent/beacon-taxi", islandName: "St. Vincent",
      whenText: "2027-02-12", partySize: 4, alternatives: [{ title: "Island Cabs", url: "https://vakaygo.com/st-vincent/island-cabs", rating: 4.8, reviews: 31 }],
      // The fixture row carries no notice, so the email must not claim the request was passed on.
      businessNotified: false,
    }, expect.objectContaining({ idempotencyKey: `vakaygo/inquiry-email/v2/followup/${first}` }));
    expect(FOLLOWUP_CLAIM_SQL).toContain(`(q.business_notice_status='sent') IS TRUE AS "businessNotified"`);
    expect(calls(query, FINISH_INQUIRY_EMAIL_SQL)).toHaveLength(1);
  });

  it("only counts on a dry run", async () => {
    const query = db({ due: [first, second] });
    expect(await runInquiryFollowups({ dryRun: true, query })).toEqual({ enabled: true, dryRun: true, due: 2, sent: 0, failed: 0 });
    expect(calls(query, FOLLOWUP_CLAIM_SQL)).toHaveLength(0);
    expect(mail.sendInquiryNoAnswerYet).not.toHaveBeenCalled();
  });

  it("sends nothing while the kill switch is off or missing", async () => {
    const query = db({ enabled: false });
    expect(await runInquiryFollowups({ query })).toEqual({ enabled: false, dryRun: false, due: 1, sent: 0, failed: 0 });
    const missing = vi.fn(async (text: string) => text === FOLLOWUP_DUE_SQL ? [{ id: first }] : []);
    expect((await runInquiryFollowups({ query: missing })).enabled).toBe(false);
    expect(calls(query, FOLLOWUP_CLAIM_SQL)).toHaveLength(0);
    expect(mail.sendInquiryNoAnswerYet).not.toHaveBeenCalled();
  });

  it("skips an inquiry that was answered or followed up since the list was read", async () => {
    const query = db({ due: [first, second], claims: { [first]: null, [second]: claimed({ title: "Second" }) } });
    expect(await runInquiryFollowups({ query })).toEqual({ enabled: true, dryRun: false, due: 2, sent: 1, failed: 0 });
    expect(mail.sendInquiryNoAnswerYet).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ listingTitle: "Second" }), expect.any(Object));
    expect(calls(query, FINISH_INQUIRY_EMAIL_SQL)).toHaveLength(1);
  });

  it("retains the lease when the email fails and carries on with the next inquiry", async () => {
    mail.sendInquiryNoAnswerYet.mockRejectedValueOnce(new Error("provider down"));
    const query = db({ due: [first, second], claims: { [first]: claimed(), [second]: claimed() } });
    expect(await runInquiryFollowups({ query })).toEqual({ enabled: true, dryRun: false, due: 2, sent: 1, failed: 1 });
    expect(calls(query, FINISH_INQUIRY_EMAIL_SQL)).toEqual([[FINISH_INQUIRY_EMAIL_SQL, [second, "followup", expect.any(String), "resend-accepted"]]]);
    expect(logger.warn).toHaveBeenCalledWith("Inquiry email acceptance not recorded", { kind: "followup" });
  });

  it("still sends the follow-up when no alternatives can be found", async () => {
    const query = db({ alternatives: new Error("statement timeout") });
    expect((await runInquiryFollowups({ query })).sent).toBe(1);
    expect(mail.sendInquiryNoAnswerYet.mock.calls[0][0].alternatives).toEqual([]);
    mail.sendInquiryNoAnswerYet.mockClear();
    expect((await runInquiryFollowups({ query: db({ alternatives: [] }) })).sent).toBe(1);
    expect(mail.sendInquiryNoAnswerYet.mock.calls[0][0].alternatives).toEqual([]);
  });
});

describe("GET /api/cron/inquiry-automation", () => {
  const request = (path = "/api/cron/inquiry-automation", secret: string | null = "cron-test-secret") =>
    new Request(`https://vakaygo.com${path}`, { headers: secret ? { authorization: `Bearer ${secret}` } : {} });

  async function route() {
    vi.resetModules();
    vi.doMock("@/server/inquiry-followup", () => ({ runInquiryFollowups: followups.run }));
    vi.doMock("@/server/inquiry-answer", () => ({ deliverPendingBusinessAnswers: jobs.deliverPendingBusinessAnswers }));
    return import("@/app/api/cron/inquiry-automation/route");
  }

  beforeEach(() => {
    process.env.CRON_SECRET = "cron-test-secret";
    jobs.runInquirySmsQueue.mockResolvedValue({ enabled: true, due: 2, sent: 1, skipped: 0, failed: 0, waiting: 1 });
    jobs.deliverPendingBusinessAnswers.mockResolvedValue({ due: 0, sent: 0, failed: 0 });
    followups.run.mockResolvedValue({ enabled: true, dryRun: false, due: 1, sent: 1, failed: 0 });
  });

  it("refuses a request without the cron secret, and every request when no secret is set", async () => {
    const { GET } = await route();
    expect((await GET(request(undefined, null))).status).toBe(401);
    expect((await GET(request(undefined, "wrong"))).status).toBe(401);
    delete process.env.CRON_SECRET;
    expect((await GET(request(undefined, "undefined"))).status).toBe(401);
    expect(jobs.runInquirySmsQueue).not.toHaveBeenCalled();
  });

  it("runs texts, answer retries and follow-ups", async () => {
    const { GET, dynamic } = await route();
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(dynamic).toBe("force-dynamic");
    expect(await response.json()).toMatchObject({ ok: true, dryRun: false, migrationPending: false, failed: [],
      texts: { sent: 1, waiting: 1 }, answers: { sent: 0 }, followups: { sent: 1 } });
    for (const job of [jobs.runInquirySmsQueue, jobs.deliverPendingBusinessAnswers, followups.run]) expect(job).toHaveBeenCalledExactlyOnceWith({ dryRun: false });
  });

  it("passes ?dryRun=1 to every part", async () => {
    const { GET } = await route();
    expect((await (await GET(request("/api/cron/inquiry-automation?dryRun=1"))).json()).dryRun).toBe(true);
    for (const job of [jobs.runInquirySmsQueue, jobs.deliverPendingBusinessAnswers, followups.run]) expect(job).toHaveBeenCalledExactlyOnceWith({ dryRun: true });
  });

  it("runs the other parts when one fails, and answers 500 so the failure is seen", async () => {
    jobs.runInquirySmsQueue.mockRejectedValueOnce(new Error("twilio client broke"));
    const { GET } = await route();
    const response = await GET(request());
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ ok: false, failed: ["texts"], texts: null, followups: { sent: 1 } });
    expect(followups.run).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith("Inquiry automation: texts failed", expect.any(Error));
  });

  it("waits quietly, with 200, until migration 0026 is applied", async () => {
    const missingColumn = Object.assign(new Error('column q.business_notice_status does not exist'), { code: "42703" });
    const missingTable = Object.assign(new Error("wrapped"), { cause: { code: "42P01" } });
    jobs.runInquirySmsQueue.mockRejectedValueOnce(missingTable);
    jobs.deliverPendingBusinessAnswers.mockRejectedValueOnce(missingColumn);
    followups.run.mockRejectedValueOnce(missingColumn);
    const { GET } = await route();
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, migrationPending: true, failed: [], texts: null, answers: null, followups: null });
    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith("Inquiry automation is waiting for its schema migrations");
  });

  it("is scheduled every 30 minutes", () => {
    const { crons } = JSON.parse(readFileSync("vercel.json", "utf8")) as { crons: { path: string; schedule: string }[] };
    expect(crons.filter(cron => cron.path === "/api/cron/inquiry-automation")).toEqual([{ path: "/api/cron/inquiry-automation", schedule: "10,40 * * * *" }]);
  });
});

describe("migration 0026", () => {
  const sql = readFileSync("drizzle/migrations/0026_inquiry_automation.sql", "utf8");

  it("keeps both inquiry migrations in order after 0025", () => {
    const { entries } = JSON.parse(readFileSync("drizzle/migrations/meta/_journal.json", "utf8")) as { entries: { idx: number; tag: string; when: number }[] };
    expect(entries[26]).toMatchObject({ idx: 26, tag: "0026_inquiry_automation" });
    expect(entries[27]).toMatchObject({ idx: 27, tag: "0027_inquiry_email_deliveries" });
    // Drizzle skips any entry stamped earlier than the newest one already applied.
    for (const [index, entry] of entries.entries()) if (index > 26) expect(entry.when).toBeGreaterThan(entries[index - 1].when);
    expect(entries.map(entry => entry.idx)).toEqual(entries.map((_, index) => index));
  });

  it("only adds: nullable or defaulted columns, a new table and two flags that are never overwritten", () => {
    expect(sql).not.toMatch(/\bDROP\b|\bDELETE FROM\b|\bTRUNCATE\b|\bUPDATE\b/i);
    expect(sql).toContain('CREATE TABLE "inquiry_sms_recipients"');
    expect(sql).toContain("'inquiry_sms_enabled'");
    expect(sql).toContain("'inquiry_followup_enabled'");
    expect(sql).toContain("ON CONFLICT (key) DO NOTHING");
    for (const column of ["answer_token_hash", "business_answer", "business_answered_at", "traveler_answer_notified_at",
      "business_notice_channel", "business_notice_status", "business_notice_at", "traveler_followup_at"]) expect(sql).toContain(column);
  });

  it("matches the Drizzle schema", () => {
    const schema = readFileSync("drizzle/schema.ts", "utf8");
    for (const name of ["answer_token_hash", "business_answer_details", "business_answer_contact", "traveler_answer_notified_at",
      "business_notice_status", "traveler_followup_at", "inquiry_sms_recipients", "listing_inquiries_answer_token_idx"]) expect(schema).toContain(name);
  });
});
