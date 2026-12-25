import { readFileSync } from "node:fs";
import type { ErrorEvent } from "@sentry/nextjs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { describeError, errorReportFilter, safeContext, scrubText, withoutPrivateData } from "@/lib/error-report";
import { databaseRefusedQuery, withNeonRetry } from "@/lib/neon-retry";

const event = (extra: Partial<ErrorEvent>): ErrorEvent => ({ type: undefined, ...extra });

describe("error reports carry no personal details", () => {
  it("cleans text", () => {
    const text = scrubText("Failed query: insert into x values ($1) params: Ana Gómez,ana@example.com");
    expect(text).toBe("Failed query: insert into x values ($1) params: [removed]");
    expect(scrubText("no reply for ana@example.com or +1 (473) 555-0199")).toBe("no reply for [email] or [number]");
    expect(scrubText("GET https://vakaygo.com/answer/abc123?x=1")).toBe("GET https://vakaygo.com/answer/[token]");
    expect(scrubText("postgresql://owner:pw@host/db")).toBe("postgresql://host/db");
    expect(scrubText(`token ${"a1".repeat(20)}`)).toBe("token [token]");
  });

  it("keeps the record ids and codes that make a report useful", () => {
    const id = "12345678-1234-4234-8234-123456789012";
    expect(scrubText(`listing ${id}`)).toContain(id);
    expect(safeContext({ inquiryId: id, code: "twilio_21408", count: 3, reasons: ["health_hold"] }))
      .toEqual({ inquiryId: id, code: "twilio_21408", count: 3, reasons: "health_hold" });
  });

  it("drops named personal fields and nested records", () => {
    expect(safeContext({ email: "a@b.co", travelerName: "Ana", phone: "1", profile: { id: 1 }, row: { x: 1 } }))
      .toEqual({ email: "[removed]", travelerName: "[removed]", phone: "[removed]", profile: "[removed]", row: "[object]" });
  });

  it("explains the database error under a failed query", () => {
    const error = new Error("Failed query: select 1\nparams: a@b.co", { cause: new Error("out of memory") });
    expect(describeError(error)).toContain("out of memory");
    expect(describeError(error)).not.toContain("a@b.co");
  });

  it("removes request, user and token data from an event", () => {
    const cleaned = JSON.stringify(withoutPrivateData(event({
      message: "Failed for ana@example.com",
      user: { email: "ana@example.com", ip_address: "1.2.3.4" },
      request: {
        method: "POST", url: "https://vakaygo.com/answer/secretlink?utm=1", cookies: { session: "jwt" },
        headers: { cookie: "session=jwt", "User-Agent": "Safari" }, data: { phone: "4735550199" }, query_string: "utm=1",
      },
      breadcrumbs: [{ message: "ana@example.com" }],
      contexts: { custom: { email: "ana@example.com" } },
      extra: { email: "ana@example.com", code: 5 },
    })));
    for (const secret of ["ana@example.com", "1.2.3.4", "jwt", "secretlink", "utm", "4735550199"]) expect(cleaned).not.toContain(secret);
    expect(cleaned).toContain("Safari");
    expect(cleaned).toContain('"code":5');
  });

  it("lets a logged message be the title instead of a minified function name", () => {
    const cleaned = withoutPrivateData(event({
      message: "OAuth state mismatch",
      exception: { values: [{ value: "OAuth state mismatch", mechanism: { type: "generic", synthetic: true }, stacktrace: { frames: [{ function: "h" }] } }] },
    }));
    expect(cleaned.message).toBe("OAuth state mismatch");
    expect(cleaned.exception).toBeUndefined();
  });

  it("asks Sentry not to work out who the visitor is, on both sides", () => {
    for (const file of ["instrumentation.ts", "lib/browser-error-reporter.ts"]) expect(readFileSync(file, "utf8")).toContain("dataCollection: { userInfo: false }");
  });

  it("sends a repeated problem once an hour and different problems separately", () => {
    let now = 0;
    const filter = errorReportFilter(() => now);
    expect(filter(event({ message: "Cron 1 failed" }))).not.toBeNull();
    expect(filter(event({ message: "Cron 2 failed" }))).toBeNull();
    expect(filter(event({ message: "Other" }))).not.toBeNull();
    now = 60 * 60_000;
    expect(filter(event({ message: "Cron 3 failed" }))).not.toBeNull();
  });
});

describe("error tracking starts", () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); vi.doUnmock("@sentry/nextjs"); vi.restoreAllMocks(); });

  function mockSentry() {
    const sentry = {
      init: vi.fn(), flush: vi.fn(async () => true), captureRequestError: vi.fn(),
      captureMessage: vi.fn(), captureException: vi.fn(), getClient: vi.fn(() => ({ on: vi.fn() })),
    };
    vi.doMock("@sentry/nextjs", () => sentry);
    return sentry;
  }

  it("initialises in production and stays off without a DSN", async () => {
    const sentry = mockSentry();
    vi.stubEnv("NODE_ENV", "production");
    const { register } = await import("@/instrumentation");
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "");
    register();
    expect(sentry.init).not.toHaveBeenCalled();
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "https://key@o1.ingest.sentry.io/1");
    register();
    expect(sentry.init).toHaveBeenCalledOnce();
  });

  it("waits for an uncaught error to be delivered", async () => {
    const sentry = mockSentry();
    const { onRequestError } = await import("@/instrumentation");
    await onRequestError(new Error("x"), {} as never, {} as never);
    expect(sentry.captureRequestError).toHaveBeenCalledOnce();
    expect(sentry.flush).toHaveBeenCalledOnce();
  });

  it("writes production errors to the server log as well as Sentry, both cleaned", async () => {
    const sentry = mockSentry();
    vi.stubEnv("NODE_ENV", "production");
    const written = vi.spyOn(console, "error").mockImplementation(() => {});
    const { logger } = await import("@/lib/logger");
    const failure = new Error("mail to ana@example.com failed");
    logger.error("Booking email failed", { bookingNumber: "VG-1", email: "ana@example.com", err: failure });
    logger.error("Uncaught", failure, { kind: "answer" });
    const lines = written.mock.calls.flat().join("\n");
    expect(lines).toContain("VG-1");
    expect(lines).not.toContain("ana@example.com");
    expect(sentry.captureMessage).toHaveBeenCalledWith("Booking email failed", expect.objectContaining({ level: "error" }));
    expect(sentry.captureException).toHaveBeenCalledWith(failure, expect.objectContaining({ tags: { log: "Uncaught" } }));
  });

  it("names the Sentry project that exists", () => {
    expect(readFileSync("next.config.ts", "utf8")).toContain('project: "vakaygo-web-nextjs"');
  });
});

describe("database retries", () => {
  const query = { method: "POST", body: "{}", headers: { "Neon-Connection-String": "postgresql://x" } };
  const refusal = (body: object) => new Response(JSON.stringify(body), { status: 400 });
  const memory = { code: "53200", message: "out of memory" };
  const noWait = async () => {};

  it("recognises only refusals that saved nothing", () => {
    expect(databaseRefusedQuery(JSON.stringify(memory))).toBe(true);
    expect(databaseRefusedQuery(JSON.stringify({ message: "Couldn't connect to compute node" }))).toBe(true);
    expect(databaseRefusedQuery(JSON.stringify({ code: "23505", message: "duplicate key (out of memory)" }))).toBe(false);
    expect(databaseRefusedQuery("<html>")).toBe(false);
  });

  it("asks again after a refusal and returns the answer", async () => {
    const original = vi.fn().mockResolvedValueOnce(refusal(memory)).mockResolvedValueOnce(new Response("{\"rows\":[]}"));
    const response = await withNeonRetry(original as typeof fetch, noWait)("https://db/sql", query);
    expect(response.ok).toBe(true);
    expect(original).toHaveBeenCalledTimes(2);
  });

  it("stops after two retries and hands over a readable error", async () => {
    const original = vi.fn(async () => refusal(memory));
    const response = await withNeonRetry(original as typeof fetch, noWait)("https://db/sql", query);
    expect(original).toHaveBeenCalledTimes(3);
    expect(await response.json()).toEqual(memory);
  });

  it("never repeats other database errors, dropped connections or other requests", async () => {
    const duplicate = vi.fn(async () => refusal({ code: "23505" }));
    await withNeonRetry(duplicate as typeof fetch, noWait)("https://db/sql", query);
    expect(duplicate).toHaveBeenCalledOnce();
    const dropped = vi.fn(async () => { throw new TypeError("fetch failed"); });
    await expect(withNeonRetry(dropped as typeof fetch, noWait)("https://db/sql", query)).rejects.toThrow("fetch failed");
    expect(dropped).toHaveBeenCalledOnce();
    const stripe = vi.fn(async () => refusal(memory));
    await withNeonRetry(stripe as typeof fetch, noWait)("https://api.stripe.com/v1/charges", { method: "POST", body: "{}" });
    expect(stripe).toHaveBeenCalledOnce();
  });
});
