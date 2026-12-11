// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { sendEmail } from "@/server/mail-client";
import { deliverClaimedInquiryEmail } from "@/server/inquiry-email-delivery";
import { AUTHORIZE_INQUIRY_EMAIL_SQL, FINISH_INQUIRY_EMAIL_SQL, HOLD_CHANGED_INQUIRY_EMAIL_SQL,
  HOLD_CONFLICTED_INQUIRY_EMAIL_SQL } from "@/lib/inquiry-automation-sql";

const send = vi.hoisted(() => vi.fn());
vi.mock("resend", () => ({ Resend: class { emails = { send }; } }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn() } }));

const inquiry = "00000000-0000-4000-8000-000000000010";
const firstLease = "00000000-0000-4000-8000-000000000011";
const secondLease = "00000000-0000-4000-8000-000000000012";
const message = { from: "team@example.invalid", to: "traveler@example.invalid", subject: "Example", html: "<p>Answer</p>" };
const deliver = (query: (sql: string, args: unknown[]) => Promise<unknown>, lease: string) =>
  deliverClaimedInquiryEmail(query, inquiry, "answer", lease, async delivery => (await sendEmail(message, delivery)).data?.id);

beforeEach(() => { vi.stubEnv("RESEND_API_KEY", "test-key"); send.mockReset(); });
afterEach(() => vi.unstubAllEnvs());

it("sends the same provider key and exact message after losing the first database acknowledgement", async () => {
  send.mockResolvedValue({ data: { id: "provider-confirmation" }, error: null });
  const query = vi.fn(async (sql: string) => {
    if (sql === FINISH_INQUIRY_EMAIL_SQL && send.mock.calls.length === 1) throw new Error("database connection lost");
    return [{ inquiryId: inquiry }];
  });
  expect(await deliver(query, firstLease)).toBe(false);
  expect(await deliver(query, secondLease)).toBe(true);
  expect(send.mock.calls[0]).toEqual(send.mock.calls[1]);
  const [payload, provider] = send.mock.calls[1];
  expect(payload.text).toBe("Answer");
  expect(provider.idempotencyKey).toBe("vakaygo/inquiry-email/v2/answer/" + inquiry);
  const digest = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
  expect(query).toHaveBeenCalledWith(AUTHORIZE_INQUIRY_EMAIL_SQL, [inquiry, "answer", secondLease, digest]);
  expect(query).toHaveBeenCalledWith(FINISH_INQUIRY_EMAIL_SQL, [inquiry, "answer", secondLease, "provider-confirmation"]);
});

it("holds a mismatched payload without invoking the provider", async () => {
  const query = vi.fn(async () => []);
  expect(await deliver(query, firstLease)).toBe(false);
  expect(query).toHaveBeenCalledWith(HOLD_CHANGED_INQUIRY_EMAIL_SQL, [inquiry, "answer", firstLease, expect.stringMatching(/^[a-f0-9]{64}$/)]);
  expect(send).not.toHaveBeenCalled();
});

it("holds an idempotency conflict for manual review without generating a new key", async () => {
  const query = vi.fn(async () => [{ id: inquiry }]);
  send.mockResolvedValue({ data: null, error: { name: "invalid_idempotent_request", message: "provider detail" } });
  expect(await deliver(query, firstLease)).toBe(false);
  expect(query).toHaveBeenCalledWith(HOLD_CONFLICTED_INQUIRY_EMAIL_SQL, [inquiry, "answer", firstLease]);
  expect(query).not.toHaveBeenCalledWith(FINISH_INQUIRY_EMAIL_SQL, expect.any(Array));
  expect(send).toHaveBeenCalledTimes(1);
});
