// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const logger = vi.hoisted(() => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn() }));
const limiter = vi.hoisted(() => ({ sharedRateLimit: vi.fn() }));
const answers = vi.hoisted(() => ({ loadAnswerContext: vi.fn(), recordBusinessAnswer: vi.fn(), deliverBusinessAnswer: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger }));
vi.mock("@/server/shared-rate-limit", () => limiter);
vi.mock("@/server/inquiry-answer", () => answers);

import { GET, POST, dynamic } from "@/app/answer/[token]/route";

const token = "AbCdEfGh12345_-x";
const inquiryId = "22222222-2222-4222-8222-222222222222";
const listingId = "11111111-1111-4111-8111-111111111111";
const open = (patch: Record<string, unknown> = {}) => ({
  state: "open", inquiryId, listingId, listingTitle: "Beacon Taxi", islandSlug: "st-vincent",
  startDate: "2027-02-12", endDate: null, partySize: 7, answer: null, ...patch,
});
const params = (value = token) => ({ params: Promise.resolve({ token: value }) });
const get = (value = token) => GET(new NextRequest(`https://vakaygo.com/answer/${value}`), params(value));
function post(body: string, headers: Record<string, string> = {}, value = token) {
  return POST(new NextRequest(`https://vakaygo.com/answer/${value}`, {
    method: "POST", body, headers: { "content-type": "application/x-www-form-urlencoded", "x-forwarded-for": "203.0.113.9", ...headers },
  }), params(value));
}

beforeEach(() => {
  vi.clearAllMocks();
  limiter.sharedRateLimit.mockResolvedValue({ allowed: true, remaining: 9, retryAfter: 0 });
  answers.loadAnswerContext.mockResolvedValue(open());
  answers.recordBusinessAnswer.mockResolvedValue({ recorded: true, inquiryId });
  answers.deliverBusinessAnswer.mockResolvedValue("sent");
});

describe("GET /answer/[token]", () => {
  it("shows the form, never cached, never indexed, and changes nothing", async () => {
    const response = await get();
    expect(response.status).toBe(200);
    expect(dynamic).toBe("force-dynamic");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
    const html = await response.text();
    expect(html).toContain("A traveler asked about Beacon Taxi");
    expect(html).toContain(`action="/answer/${token}"`);
    expect(limiter.sharedRateLimit).toHaveBeenCalledWith(expect.any(String), "read");
    expect(answers.recordBusinessAnswer).not.toHaveBeenCalled();
    expect(answers.deliverBusinessAnswer).not.toHaveBeenCalled();
  });

  it("answers an unknown link like an expired one, and never looks up a malformed one", async () => {
    answers.loadAnswerContext.mockResolvedValueOnce(null);
    const unknown = await get();
    expect(unknown.status).toBe(404);
    expect(await unknown.text()).toContain("This link is no longer active");
    const malformed = await get("nope");
    expect(malformed.status).toBe(404);
    expect(answers.loadAnswerContext).toHaveBeenCalledTimes(1);
    expect(malformed.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  });

  it("says an expired link is no longer active", async () => {
    answers.loadAnswerContext.mockResolvedValueOnce(open({ state: "expired", islandSlug: "dominican-republic" }));
    const response = await get();
    expect(response.status).toBe(410);
    expect(await response.text()).toContain("Este enlace ya no está activo");
  });

  it("shows the recorded answer instead of the form once there is one", async () => {
    answers.loadAnswerContext.mockResolvedValueOnce(open({ state: "answered", answer: { answer: "unavailable", details: "Full that week", contact: "" } }));
    const html = await (await get()).text();
    expect(html).toContain("Full that week");
    expect(html).toContain(`https://vakaygo.com/operator/claim/${listingId}`);
    expect(html).not.toContain("<form");
  });

  it("is rate limited", async () => {
    limiter.sharedRateLimit.mockResolvedValueOnce({ allowed: false, remaining: 0, retryAfter: 17 });
    const response = await get();
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("17");
    expect(answers.loadAnswerContext).not.toHaveBeenCalled();
  });

  it("still shows the page from this instance's own limit when the shared limiter is down", async () => {
    limiter.sharedRateLimit.mockRejectedValueOnce(new Error("limiter down"));
    expect((await get()).status).toBe(200);
  });

  it("answers 503, not an error page, when the inquiry cannot be read", async () => {
    answers.loadAnswerContext.mockRejectedValueOnce(new Error('column "answer_token_hash" does not exist'));
    const response = await get();
    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("30");
    expect(await response.text()).not.toContain("answer_token_hash");
  });
});

describe("POST /answer/[token]", () => {
  it("records the answer, emails the traveler and shows the claim link", async () => {
    const response = await post("answer=available&details=%2460+each+way&contact=%2B1+784+555+0100&website=");
    expect(response.status).toBe(200);
    expect(limiter.sharedRateLimit).toHaveBeenCalledWith("203.0.113.9", "write");
    expect(answers.recordBusinessAnswer).toHaveBeenCalledExactlyOnceWith(token, { answer: "available", details: "$60 each way", contact: "+1 784 555 0100" });
    expect(answers.deliverBusinessAnswer).toHaveBeenCalledExactlyOnceWith(inquiryId);
    const html = await response.text();
    expect(html).toContain("Thank you. Your answer is on its way.");
    expect(html).toContain(`https://vakaygo.com/operator/claim/${listingId}`);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  it("records a no", async () => {
    expect((await post("answer=unavailable")).status).toBe(200);
    expect(answers.recordBusinessAnswer).toHaveBeenCalledWith(token, { answer: "unavailable", details: "", contact: "" });
  });

  it("keeps the answer when the email to the traveler fails; the cron retries it", async () => {
    answers.deliverBusinessAnswer.mockRejectedValueOnce(new Error("provider down"));
    const response = await post("answer=available");
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("Thank you. Your answer is saved.");
    expect(logger.error).toHaveBeenCalledWith("Inquiry answer delivery failed", expect.any(Error));
  });

  it("confirms the record without promising delivery when the claim is paused", async () => {
    answers.deliverBusinessAnswer.mockResolvedValueOnce("already");
    const response = await post("answer=available");
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("Thank you. Your answer is saved.");
  });

  it("shows what is on record, and sends nothing, when the inquiry was answered a moment ago", async () => {
    answers.recordBusinessAnswer.mockResolvedValueOnce({ recorded: false, inquiryId: null });
    answers.loadAnswerContext.mockResolvedValueOnce(open())
      .mockResolvedValueOnce(open({ state: "answered", answer: { answer: "available", details: "First answer", contact: "" } }));
    const response = await post("answer=unavailable&details=Second+answer");
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain("First answer");
    expect(html).not.toContain("Second answer");
    expect(answers.deliverBusinessAnswer).not.toHaveBeenCalled();
  });

  it("does not record a second answer on a link that already has one", async () => {
    answers.loadAnswerContext.mockResolvedValueOnce(open({ state: "answered", answer: { answer: "available", details: "First answer", contact: "" } }));
    const response = await post("answer=unavailable");
    expect(await response.text()).toContain("First answer");
    expect(answers.recordBusinessAnswer).not.toHaveBeenCalled();
    expect(answers.deliverBusinessAnswer).not.toHaveBeenCalled();
  });

  it.each([
    ["", "Choose whether you can take them."],
    ["answer=maybe", "Choose whether you can take them."],
    [`answer=available&details=${"x".repeat(601)}`, "600"],
    ["answer=available&contact=call+me", "Enter one phone number or one email address, or leave it empty."],
  ])("asks for a correction on %j and records nothing", async (body, message) => {
    const response = await post(body);
    expect(response.status).toBe(400);
    expect(await response.text()).toContain(message);
    expect(answers.recordBusinessAnswer).not.toHaveBeenCalled();
  });

  it("refuses a body that is not a plain form or is too large", async () => {
    expect((await post(JSON.stringify({ answer: "available" }), { "content-type": "application/json" })).status).toBe(400);
    expect((await post(`answer=available&details=${"x".repeat(9000)}`)).status).toBe(400);
    expect(answers.recordBusinessAnswer).not.toHaveBeenCalled();
  });

  it("gives a filled honeypot the form back and records nothing", async () => {
    const response = await post("answer=available&website=https%3A%2F%2Fspam.example");
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("<form");
    expect(answers.recordBusinessAnswer).not.toHaveBeenCalled();
  });

  it("is rate limited, and refuses to record without the shared limiter", async () => {
    limiter.sharedRateLimit.mockResolvedValueOnce({ allowed: false, remaining: 0, retryAfter: 60 });
    expect((await post("answer=available")).status).toBe(429);
    limiter.sharedRateLimit.mockRejectedValueOnce(new Error("limiter down"));
    expect((await post("answer=available")).status).toBe(503);
    expect(answers.recordBusinessAnswer).not.toHaveBeenCalled();
  });

  it("answers 503 when the answer cannot be saved, and sends nothing", async () => {
    answers.recordBusinessAnswer.mockRejectedValueOnce(new Error("database down"));
    const response = await post("answer=available");
    expect(response.status).toBe(503);
    expect(answers.deliverBusinessAnswer).not.toHaveBeenCalled();
  });

  it("does not record on an expired or unknown link", async () => {
    answers.loadAnswerContext.mockResolvedValueOnce(open({ state: "expired" }));
    expect((await post("answer=available")).status).toBe(410);
    answers.loadAnswerContext.mockResolvedValueOnce(null);
    expect((await post("answer=available")).status).toBe(404);
    expect(answers.recordBusinessAnswer).not.toHaveBeenCalled();
  });
});
