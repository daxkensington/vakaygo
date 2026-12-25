// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const logger = vi.hoisted(() => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn() }));
const issue = vi.hoisted(() => vi.fn());
const ops = vi.hoisted(() => ({ sendOpsAlert: vi.fn(async (input: Record<string, unknown>) => ({ sent: true, channel: "telegram", key: input.key })) }));
vi.mock("@/server/ops-alert", () => ops);
vi.mock("@/lib/logger", () => ({ logger }));
vi.mock("@/server/inquiry-answer", () => ({ issueInquiryAnswerUrl: issue }));
vi.mock("@/server/usage-budget", () => ({ consumeUsageBudget: vi.fn(async () => ({ allowed: true, durable: true })) }));
vi.mock("@neondatabase/serverless", () => ({ neon: () => { throw new Error("tests pass their own query"); } }));
vi.mock("twilio", () => ({ default: () => { throw new Error("tests pass their own sender"); } }));

import { inquirySmsGate, notifyBusinessOfInquiry, processInquirySms, runInquirySmsQueue, type InquirySmsGateInput } from "@/server/inquiry-sms";
import {
  FLAG_SQL, NOTICE_EMAILED_SQL, SMS_CLAIM_SQL, SMS_COUNT_STALE_CLAIMS_SQL, SMS_EXPIRE_QUEUED_SQL, SMS_FINISH_SQL, SMS_LOAD_SQL,
  SMS_MARK_STALE_UNCERTAIN_SQL, SMS_PHONE_SUPPRESSED_SQL, SMS_QUEUED_SQL,
  SMS_QUEUE_SQL, SMS_RELEASE_PHONE_SQL, SMS_REQUEUE_SQL, SMS_RESERVE_PHONE_SQL, SMS_RETRY_BLOCKED_SQL, SMS_SENT_PHONE_SQL, SMS_SUPPRESS_PHONE_SQL,
} from "@/lib/inquiry-automation-sql";

const inquiryId = "22222222-2222-4222-8222-222222222222";
const answerUrl = "https://vakaygo.com/answer/AbCdEfGh12345_-x";
// Tuesday 11:00 in St. Vincent.
const daytime = new Date("2026-12-08T15:00:00Z");
const night = new Date("2026-12-09T03:00:00Z");

const gateInput = (patch: Partial<InquirySmsGateInput> = {}): InquirySmsGateInput => ({
  open: true, answered: false, listingStatus: "active", islandActive: true, claimVerified: false,
  doNotContact: false, emailedSince: false, phone: "(784) 555-0100", islandSlug: "st-vincent", ...patch,
});
const loaded = (patch: Record<string, unknown> = {}) => ({
  id: inquiryId, startDate: "2027-02-12", endDate: null, partySize: 7, noticeStatus: "queued", ...gateInput(),
  title: "BEACON TAXI ST. VINCENT", ...patch,
});

type Call = [string, unknown[]];
function harness(options: { row?: Record<string, unknown> | null; flag?: boolean; reserve?: boolean; suppressed?: boolean; claim?: boolean; queue?: boolean; queued?: string[]; staleClaims?: number } = {}) {
  const calls: Call[] = [];
  const query = vi.fn(async (text: string, params: unknown[]) => {
    calls.push([text, params]);
    if (text === SMS_LOAD_SQL) return options.row === null ? [] : [options.row ?? loaded()];
    if (text === FLAG_SQL) return options.flag === false ? [{ enabled: false }] : [{ enabled: true }];
    if (text === SMS_CLAIM_SQL) return options.claim === false ? [] : [{ id: inquiryId }];
    if (text === SMS_RESERVE_PHONE_SQL) return options.reserve === false ? [] : [{ phone: params[0] }];
    if (text === SMS_PHONE_SUPPRESSED_SQL) return [{ suppressed: options.suppressed === true }];
    if (text === SMS_QUEUE_SQL) return options.queue === false ? [] : [{ id: inquiryId }];
    if (text === SMS_QUEUED_SQL) return (options.queued ?? [inquiryId]).map(id => ({ id }));
    if (text === SMS_COUNT_STALE_CLAIMS_SQL || text === SMS_MARK_STALE_UNCERTAIN_SQL) return [{ count: options.staleClaims ?? 0 }];
    return [];
  });
  const send = vi.fn<(to: string, body: string) => Promise<void>>(async () => {});
  const budget = vi.fn(async () => ({ allowed: true }));
  const deps = { query, send, budget, configured: () => true, now: daytime };
  const ran = (sql: string) => calls.filter(call => call[0] === sql);
  return { calls, query, send, budget, deps, ran };
}

beforeEach(() => { vi.clearAllMocks(); issue.mockResolvedValue(answerUrl); });

describe("gates that need no side effect", () => {
  it("lets a text through only when every one passes", () => {
    expect(inquirySmsGate(gateInput(), daytime)).toEqual({ action: "send", digits: "17845550100", country: "VC" });
  });

  it.each([
    [{ open: false }, "inquiry_closed"],
    [{ answered: true }, "inquiry_closed"],
    [{ listingStatus: "paused" }, "listing_inactive"],
    [{ islandActive: false }, "listing_inactive"],
    [{ claimVerified: true }, "listing_claimed"],
    [{ claimVerified: null }, "listing_claimed"],
    [{ doNotContact: true }, "business_opted_out"],
    [{ phone: null }, "phone_not_international"],
    [{ phone: "555 0100" }, "phone_not_international"],
    [{ phone: "+1 305 555 0100" }, "destination_not_allowed"],
    [{ phone: "+1 787 555 0100", islandSlug: "puerto-rico" }, "destination_not_allowed"],
    [{ phone: "+30 694 555 0100", islandSlug: "mykonos" }, "destination_not_allowed"],
    [{ phone: "+590 690 55 01 00", islandSlug: "guadeloupe" }, "destination_not_allowed"],
  ] as [Partial<InquirySmsGateInput>, string][])("refuses %j with %s", (patch, reason) => {
    expect(inquirySmsGate(gateInput(patch), daytime)).toEqual({ action: "skip", reason });
  });

  it("treats an email that already went out as the one notice", () => {
    expect(inquirySmsGate(gateInput({ emailedSince: true }), daytime)).toEqual({ action: "email", reason: "email_sent" });
  });

  it("waits outside local daytime instead of refusing", () => {
    expect(inquirySmsGate(gateInput(), night)).toEqual({ action: "wait", reason: "outside_local_hours" });
  });
});

describe("sending one text", () => {
  it("claims the inquiry, reserves the number, counts the budget, sends, then records the outcome", async () => {
    const h = harness();
    expect(await processInquirySms(inquiryId, h.deps)).toEqual({ status: "sent" });
    expect(h.send).toHaveBeenCalledExactlyOnceWith("+17845550100", expect.stringContaining(answerUrl));
    expect(h.send.mock.calls[0][1]).toContain("Beacon Taxi St. Vincent can take 7 people on Feb 12 2027");
    expect(h.send.mock.calls[0][1].length).toBeLessThanOrEqual(160);
    const order = h.calls.map(call => call[0]);
    expect(order.indexOf(SMS_CLAIM_SQL)).toBeLessThan(order.indexOf(SMS_RESERVE_PHONE_SQL));
    expect(h.ran(SMS_RESERVE_PHONE_SQL)[0][1]).toEqual(["17845550100", inquiryId]);
    expect(h.budget).toHaveBeenCalledOnce();
    expect(h.ran(SMS_SENT_PHONE_SQL)).toHaveLength(1);
    expect(h.ran(SMS_FINISH_SQL)[0][1]).toEqual([inquiryId, "sent", "sms", "sending"]);
  });

  it("does nothing for an inquiry that is not queued", async () => {
    for (const noticeStatus of [null, "sent", "sending", "skipped:listing_claimed", "failed:uncertain"]) {
      const h = harness({ row: loaded({ noticeStatus }) });
      expect((await processInquirySms(inquiryId, h.deps)).status).toBe(noticeStatus ?? "not_queued");
      expect(h.send).not.toHaveBeenCalled();
      expect(h.calls).toHaveLength(1);
    }
    const missing = harness({ row: null });
    expect(await processInquirySms(inquiryId, missing.deps)).toEqual({ status: "missing" });
  });

  it("records a refused gate for good, without claiming, reserving or spending", async () => {
    const h = harness({ row: loaded({ phone: "+1 305 555 0100" }) });
    expect(await processInquirySms(inquiryId, h.deps)).toEqual({ status: "skipped", reason: "destination_not_allowed" });
    expect(h.ran(SMS_FINISH_SQL)[0][1]).toEqual([inquiryId, "skipped:destination_not_allowed", null, "queued"]);
    expect(h.ran(SMS_CLAIM_SQL)).toHaveLength(0);
    expect(h.budget).not.toHaveBeenCalled();
    expect(h.send).not.toHaveBeenCalled();
  });

  it("stays queued outside local daytime", async () => {
    const h = harness();
    expect(await processInquirySms(inquiryId, { ...h.deps, now: night })).toEqual({ status: "queued", reason: "outside_local_hours" });
    expect(h.calls.map(call => call[0])).toEqual([SMS_LOAD_SQL]);
    expect(h.send).not.toHaveBeenCalled();
  });

  it("stays queued when Twilio is not configured or the answer link cannot be issued", async () => {
    const unconfigured = harness();
    expect(await processInquirySms(inquiryId, { ...unconfigured.deps, configured: () => false })).toEqual({ status: "queued", reason: "sms_not_configured" });
    expect(unconfigured.ran(SMS_CLAIM_SQL)).toHaveLength(0);
    issue.mockResolvedValueOnce(null);
    const noLink = harness();
    expect(await processInquirySms(inquiryId, noLink.deps)).toEqual({ status: "queued", reason: "answer_link_unavailable" });
    expect(noLink.send).not.toHaveBeenCalled();
  });

  it("records the email as the notice when one went out while the text was waiting", async () => {
    const h = harness({ row: loaded({ emailedSince: true }) });
    expect(await processInquirySms(inquiryId, h.deps)).toEqual({ status: "sent", reason: "email_sent" });
    expect(h.ran(SMS_FINISH_SQL)[0][1]).toEqual([inquiryId, "sent", "email", "queued"]);
    expect(h.send).not.toHaveBeenCalled();
  });

  it("lets only one worker send for an inquiry", async () => {
    const h = harness({ claim: false });
    expect(await processInquirySms(inquiryId, h.deps)).toEqual({ status: "not_queued" });
    expect(h.ran(SMS_RESERVE_PHONE_SQL)).toHaveLength(0);
    expect(h.send).not.toHaveBeenCalled();
  });

  it.each([
    [false, "phone_recently_texted"],
    [true, "phone_suppressed"],
  ])("never texts a number that is not free (suppressed=%s)", async (suppressed, reason) => {
    const h = harness({ reserve: false, suppressed });
    expect(await processInquirySms(inquiryId, h.deps)).toEqual({ status: "skipped", reason });
    expect(h.ran(SMS_FINISH_SQL)[0][1]).toEqual([inquiryId, `skipped:${reason}`, null, "sending"]);
    expect(h.budget).not.toHaveBeenCalled();
    expect(h.send).not.toHaveBeenCalled();
  });

  it("goes back to the queue and frees the number when the daily limit is spent", async () => {
    const h = harness();
    h.budget.mockResolvedValueOnce({ allowed: false });
    expect(await processInquirySms(inquiryId, h.deps)).toEqual({ status: "queued", reason: "daily_limit" });
    expect(h.send).not.toHaveBeenCalled();
    expect(h.ran(SMS_RELEASE_PHONE_SQL)).toHaveLength(1);
    expect(h.ran(SMS_REQUEUE_SQL)).toHaveLength(1);
    expect(h.ran(SMS_FINISH_SQL)).toHaveLength(0);
  });

  it("keeps a STOP for good", async () => {
    const h = harness();
    h.send.mockRejectedValueOnce(Object.assign(new Error("unsubscribed recipient"), { code: 21610, status: 400 }));
    expect(await processInquirySms(inquiryId, h.deps)).toEqual({ status: "skipped", reason: "recipient_opted_out" });
    expect(h.ran(SMS_SUPPRESS_PHONE_SQL)[0][1]).toEqual(["17845550100", "twilio_21610"]);
    expect(h.ran(SMS_FINISH_SQL)[0][1]).toEqual([inquiryId, "skipped:recipient_opted_out", null, "sending"]);
    expect(h.ran(SMS_SENT_PHONE_SQL)).toHaveLength(0);
    expect(ops.sendOpsAlert).not.toHaveBeenCalled();
  });

  it.each([21211, 21614])("suppresses a number that can never take a text (Twilio %s)", async code => {
    const h = harness();
    h.send.mockRejectedValueOnce(Object.assign(new Error("refused"), { code }));
    expect(await processInquirySms(inquiryId, h.deps)).toEqual({ status: "failed", reason: `twilio_${code}` });
    expect(h.ran(SMS_SUPPRESS_PHONE_SQL)[0][1]).toEqual(["17845550100", `twilio_${code}`]);
    expect(h.ran(SMS_FINISH_SQL)[0][1]).toEqual([inquiryId, `failed:twilio_${code}`, null, "sending"]);
  });

  it("frees the number, and never retries, when Twilio refuses for another reason", async () => {
    const h = harness();
    h.send.mockRejectedValueOnce(Object.assign(new Error("Permission to send an SMS has not been enabled for the region"), { code: 21408 }));
    expect(await processInquirySms(inquiryId, h.deps)).toEqual({ status: "failed", reason: "twilio_21408" });
    expect(h.ran(SMS_RELEASE_PHONE_SQL)).toHaveLength(1);
    expect(h.ran(SMS_SUPPRESS_PHONE_SQL)).toHaveLength(0);
    expect(h.ran(SMS_FINISH_SQL)[0][1]).toEqual([inquiryId, "failed:twilio_21408", null, "sending"]);
  });

  it("tells the owner's phone when Twilio refuses, with the setting to change and no number", async () => {
    const h = harness();
    h.send.mockRejectedValueOnce(Object.assign(new Error("region not enabled"), { code: 21408 }));
    await processInquirySms(inquiryId, h.deps);
    expect(ops.sendOpsAlert).toHaveBeenCalledTimes(1);
    const alert = ops.sendOpsAlert.mock.calls[0][0] as unknown as { key: string; dedupeHours: number; lines: string[] };
    expect(alert.key).toMatch(/^inquiry_sms_refused:21408:[a-z]{2}$/);
    expect(alert.dedupeHours).toBe(72);
    expect(alert.lines.join(" ")).toContain("Geo permissions");
    expect(JSON.stringify(alert)).not.toContain("7845550100");
  });

  it("an alert that throws never changes the outcome of the text", async () => {
    const h = harness();
    ops.sendOpsAlert.mockRejectedValueOnce(new Error("telegram down"));
    h.send.mockRejectedValueOnce(Object.assign(new Error("region not enabled"), { code: 21408 }));
    expect(await processInquirySms(inquiryId, h.deps)).toEqual({ status: "failed", reason: "twilio_21408" });
  });

  it("treats a timeout as possibly sent: the number stays reserved and nothing is retried", async () => {
    const h = harness();
    h.send.mockRejectedValueOnce(new Error("ETIMEDOUT"));
    expect(await processInquirySms(inquiryId, h.deps)).toEqual({ status: "failed", reason: "uncertain" });
    expect(h.ran(SMS_RELEASE_PHONE_SQL)).toHaveLength(0);
    expect(h.ran(SMS_FINISH_SQL)[0][1]).toEqual([inquiryId, "failed:uncertain", null, "sending"]);
    // Nothing that identifies the business number is logged.
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain("7845550100");
  });
});

describe("when an inquiry is created", () => {
  it("records an email that went out and sends no text", async () => {
    const h = harness();
    expect(await notifyBusinessOfInquiry(inquiryId, { emailed: true }, h.deps)).toEqual({ status: "sent", reason: "email_sent" });
    expect(h.calls.map(call => call[0])).toEqual([NOTICE_EMAILED_SQL]);
    expect(h.send).not.toHaveBeenCalled();
  });

  it("queues nothing while the kill switch is off", async () => {
    const h = harness({ flag: false });
    expect(await notifyBusinessOfInquiry(inquiryId, { emailed: false }, h.deps)).toEqual({ status: "disabled" });
    expect(h.calls.map(call => call[0])).toEqual([FLAG_SQL]);
    expect(h.send).not.toHaveBeenCalled();
  });

  it("queues the inquiry once and tries it straight away", async () => {
    const h = harness();
    expect(await notifyBusinessOfInquiry(inquiryId, { emailed: false }, h.deps)).toEqual({ status: "sent" });
    expect(h.ran(SMS_QUEUE_SQL)).toHaveLength(1);
    expect(h.send).toHaveBeenCalledOnce();
    const again = harness({ queue: false });
    expect(await notifyBusinessOfInquiry(inquiryId, { emailed: false }, again.deps)).toEqual({ status: "not_queued" });
    expect(again.send).not.toHaveBeenCalled();
  });
});

describe("queue cron", () => {
  it("only counts on a dry run", async () => {
    const h = harness({ staleClaims: 2 });
    expect(await runInquirySmsQueue({ ...h.deps, dryRun: true })).toEqual({ enabled: true, due: 1, staleClaims: 2, markedUncertain: 0, sent: 0, skipped: 0, failed: 0, waiting: 0 });
    expect(h.calls.map(call => call[0])).toEqual([FLAG_SQL, SMS_QUEUED_SQL, SMS_COUNT_STALE_CLAIMS_SQL]);
    expect(h.send).not.toHaveBeenCalled();
  });

  it("sends nothing while the kill switch is off", async () => {
    const h = harness({ flag: false });
    expect(await runInquirySmsQueue(h.deps)).toMatchObject({ enabled: false, due: 1, sent: 0 });
    expect(h.send).not.toHaveBeenCalled();
    expect(h.ran(SMS_EXPIRE_QUEUED_SQL)).toHaveLength(0);
    expect(h.ran(SMS_MARK_STALE_UNCERTAIN_SQL)).toHaveLength(0);
  });

  it("reports abandoned claims without sending or releasing a phone reservation", async () => {
    const h = harness({ queued: [], staleClaims: 2 });
    expect(await runInquirySmsQueue(h.deps)).toMatchObject({ due: 0, staleClaims: 2, markedUncertain: 2, sent: 0 });
    expect(h.ran(SMS_MARK_STALE_UNCERTAIN_SQL)).toHaveLength(1);
    expect(h.ran(SMS_RELEASE_PHONE_SQL)).toHaveLength(0);
    expect(h.send).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith("Inquiry text claims marked uncertain", { count: 2 });
  });

  it("works through the queue, and one failure does not stop the rest", async () => {
    const other = "33333333-3333-4333-8333-333333333333";
    const h = harness({ queued: [inquiryId, other] });
    let loads = 0;
    const base = h.query.getMockImplementation()!;
    h.query.mockImplementation(async (text: string, params: unknown[]) => {
      if (text === SMS_LOAD_SQL && ++loads === 1) throw new Error("connection reset");
      return base(text, params);
    });
    expect(await runInquirySmsQueue(h.deps)).toEqual({ enabled: true, due: 2, staleClaims: 0, markedUncertain: 0, sent: 1, skipped: 0, failed: 0, waiting: 1 });
    expect(h.ran(SMS_EXPIRE_QUEUED_SQL)).toHaveLength(1);
    expect(h.send).toHaveBeenCalledOnce();
    expect(logger.error).toHaveBeenCalledWith("Inquiry text failed", expect.any(Error));
  });
});

describe("texts that were blocked", () => {
  it("go back to the queue before it is read, only when the job may send", async () => {
    const live = harness();
    await runInquirySmsQueue(live.deps);
    const order = live.calls.map(call => call[0]);
    expect(order.indexOf(SMS_RETRY_BLOCKED_SQL)).toBeGreaterThan(-1);
    expect(order.indexOf(SMS_RETRY_BLOCKED_SQL)).toBeLessThan(order.indexOf(SMS_QUEUED_SQL));
    const dry = harness();
    await runInquirySmsQueue({ ...dry.deps, dryRun: true });
    const off = harness({ flag: false });
    await runInquirySmsQueue(off.deps);
    expect([...dry.ran(SMS_RETRY_BLOCKED_SQL), ...off.ran(SMS_RETRY_BLOCKED_SQL)]).toEqual([]);
  });

  it("never include a text that may have been delivered or was refused by the recipient", () => {
    expect(SMS_RETRY_BLOCKED_SQL).toContain("IN ('failed:twilio_21408','skipped:phone_not_international')");
    expect(SMS_RETRY_BLOCKED_SQL).not.toMatch(/uncertain|opted_out|'sent'|LIKE/);
  });
});
