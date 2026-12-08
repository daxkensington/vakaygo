// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  env: { OPS_TELEGRAM_BOT_TOKEN: "" as string | undefined, OPS_TELEGRAM_CHAT_ID: "" as string | undefined },
  queries: [] as { text: string; values: unknown[] }[],
  claim: "granted" as "granted" | "duplicate" | "error",
  mail: vi.fn<(params: { to: string; subject: string; html: string }) => Promise<{ data: { id: string } }>>(async () => ({ data: { id: "synthetic-mail" } })),
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("@neondatabase/serverless", () => ({
  neon: () => ({
    query: async (text: string, values: unknown[] = []) => {
      state.queries.push({ text, values });
      if (text.startsWith("INSERT INTO usage_budget_counters")) {
        if (state.claim === "error") throw new Error("connection to postgres://user:secret@db.invalid failed");
        return state.claim === "granted" ? [{ day: "2026-12-08" }] : [];
      }
      return [];
    },
  }),
}));
vi.mock("@/lib/env", () => ({ env: state.env }));
vi.mock("@/lib/logger", () => ({ logger: state.log }));
vi.mock("@/server/mail-client", () => ({ sendEmail: state.mail }));

import { CLAIM_ALERT_SQL, OPS_ALERT_TIMEOUT_MS, RELEASE_ALERT_SQL, scrubAlertText, sendOpsAlert } from "@/server/ops-alert";

const TOKEN = "123456:SYNTHETIC-bot-token";
const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const telegramOk = () => new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { status: 200 });
const alert = (over: Record<string, unknown> = {}) => ({
  key: "review_queue", title: "VakayGo: 3 items waiting for your review",
  lines: ["3 payout profiles, oldest 47 days: https://vakaygo.com/admin/payout-profiles", "  • Example Tours (Grenada · 47 days)"],
  url: "https://vakaygo.com/admin/payout-profiles", urlLabel: "Open the review page", ...over,
});
const logged = () => JSON.stringify([state.log.error.mock.calls, state.log.warn.mock.calls, state.log.info.mock.calls]);

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "postgres://synthetic.invalid/db");
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset().mockImplementation(async () => telegramOk());
  state.env.OPS_TELEGRAM_BOT_TOKEN = TOKEN; state.env.OPS_TELEGRAM_CHAT_ID = "-100200300";
  state.queries = []; state.claim = "granted"; state.mail.mockClear();
  for (const fn of Object.values(state.log)) fn.mockClear();
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("sendOpsAlert: Telegram", () => {
  it("sends plain text with one link button and an eight-second limit", async () => {
    expect(await sendOpsAlert(alert())).toEqual({ sent: true, channel: "telegram" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`https://api.telegram.org/bot${TOKEN}/sendMessage`);
    expect(init.method).toBe("POST");
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(OPS_ALERT_TIMEOUT_MS).toBe(8_000);
    const body = JSON.parse(String(init.body));
    expect(body.chat_id).toBe("-100200300");
    expect(body.parse_mode).toBeUndefined();
    expect(body.text).toBe("VakayGo: 3 items waiting for your review\n\n3 payout profiles, oldest 47 days: https://vakaygo.com/admin/payout-profiles\n  • Example Tours (Grenada · 47 days)");
    expect(body.reply_markup).toEqual({ inline_keyboard: [[{ text: "Open the review page", url: "https://vakaygo.com/admin/payout-profiles" }]] });
    expect(state.mail).not.toHaveBeenCalled();
  });

  it("leaves the button off when there is no link, or the link is not https", async () => {
    await sendOpsAlert(alert({ url: undefined }));
    await sendOpsAlert(alert({ url: "http://vakaygo.com/admin" }));
    await sendOpsAlert(alert({ url: "javascript:alert(1)" }));
    await sendOpsAlert(alert({ url: "https://user:pw@vakaygo.com/admin" }));
    for (const [, init] of fetchMock.mock.calls) expect(JSON.parse(String(init.body)).reply_markup).toBeUndefined();
  });

  it("removes anything shaped like an email address or an account or phone number", async () => {
    await sendOpsAlert(alert({ title: "Ask owner@example.invalid", lines: ["IBAN DO28 BAGR 0000 0001 2124 5361 1324", "Call +1 (758) 555-0100 or 7585550100", "47 days, 7 of 7 checks, 2 items"] }));
    const text = JSON.parse(String(fetchMock.mock.calls[0][1].body)).text as string;
    expect(text).not.toMatch(/example\.invalid|5361|555-0100|7585550100/);
    expect(text).toContain("[email removed]");
    expect(text).toContain("[number removed]");
    expect(text).toContain("47 days, 7 of 7 checks, 2 items");
    expect(scrubAlertText("Los 3 Ojos, 2 guests, 8 Dec 14:20 UTC")).toBe("Los 3 Ojos, 2 guests, 8 Dec 14:20 UTC");
  });
});

describe("sendOpsAlert: one alert per key", () => {
  it("claims the key before sending, for the requested number of hours", async () => {
    await sendOpsAlert(alert({ dedupeHours: 6 }));
    expect(state.queries[0]).toEqual({ text: CLAIM_ALERT_SQL, values: ["ops_alert", "review_queue", 6] });
    expect(CLAIM_ALERT_SQL).toContain("updated_at>now()-($3::int*interval '1 hour')");
    expect(CLAIM_ALERT_SQL).toContain("ON CONFLICT (day,feature,bucket) DO UPDATE");
  });

  it("defaults to a day and caps the window inside the counters' retention", async () => {
    await sendOpsAlert(alert());
    await sendOpsAlert(alert({ dedupeHours: 99_999 }));
    expect(state.queries.map(query => query.values[2])).toEqual([24, 720]);
  });

  it("sends nothing when the key was already claimed", async () => {
    state.claim = "duplicate";
    expect(await sendOpsAlert(alert())).toEqual({ sent: false, reason: "duplicate" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(state.mail).not.toHaveBeenCalled();
  });

  it("sends nothing when the claim cannot be taken, and does not log the connection string", async () => {
    state.claim = "error";
    expect(await sendOpsAlert(alert())).toEqual({ sent: false, reason: "unavailable" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(state.mail).not.toHaveBeenCalled();
    expect(logged()).not.toContain("secret");
    vi.stubEnv("DATABASE_URL", "");
    expect(await sendOpsAlert(alert())).toEqual({ sent: false, reason: "unavailable" });
  });

  it("skips the claim only when asked to send every time", async () => {
    expect(await sendOpsAlert(alert({ dedupeHours: 0 }))).toEqual({ sent: true, channel: "telegram" });
    expect(state.queries).toEqual([]);
  });

  it("refuses a key that could not be a counter bucket, and an empty title", async () => {
    for (const key of ["", "has space", "x".repeat(81), "semi;colon"]) expect(await sendOpsAlert(alert({ key }))).toEqual({ sent: false, reason: "invalid" });
    expect(await sendOpsAlert(alert({ title: "  " }))).toEqual({ sent: false, reason: "invalid" });
    expect(state.queries).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("sendOpsAlert: fallback to the team inbox", () => {
  it("emails the team when Telegram is not configured", async () => {
    state.env.OPS_TELEGRAM_BOT_TOKEN = undefined;
    expect(await sendOpsAlert(alert())).toEqual({ sent: true, channel: "email" });
    expect(fetchMock).not.toHaveBeenCalled();
    const mail = state.mail.mock.calls[0][0];
    expect(mail.to).toBe("bookings@vakaygo.com");
    expect(mail.subject).toBe("ACTION: VakayGo: 3 items waiting for your review");
    expect(mail.html).toContain("Example Tours (Grenada · 47 days)");
    expect(mail.html).toContain('<a href="https://vakaygo.com/admin/payout-profiles">Open the review page</a>');
  });

  it("needs both the token and the chat", async () => {
    state.env.OPS_TELEGRAM_CHAT_ID = "  ";
    expect(await sendOpsAlert(alert())).toEqual({ sent: true, channel: "email" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ["refuses with an error", async () => new Response(JSON.stringify({ ok: false, error_code: 401, description: `Unauthorized: bot${TOKEN}` }), { status: 401 })],
    ["answers 200 without ok", async () => new Response(JSON.stringify({ ok: false }), { status: 200 })],
    ["answers with something that is not JSON", async () => new Response("<html>bad gateway</html>", { status: 502 })],
    ["times out", async () => { throw Object.assign(new Error(`request to https://api.telegram.org/bot${TOKEN}/sendMessage timed out`), { name: "TimeoutError" }); }],
  ])("emails the team when Telegram %s, without logging the token", async (_name, respond) => {
    fetchMock.mockImplementation(respond as () => Promise<Response>);
    expect(await sendOpsAlert(alert())).toEqual({ sent: true, channel: "email" });
    expect(state.mail).toHaveBeenCalledTimes(1);
    expect(state.log.error).toHaveBeenCalled();
    expect(logged()).not.toContain(TOKEN);
    expect(logged()).not.toContain("SYNTHETIC");
  });

  it("escapes the alert text in the email", async () => {
    state.env.OPS_TELEGRAM_BOT_TOKEN = undefined;
    await sendOpsAlert(alert({ title: "Tom & <Jerry> Tours", lines: ["<script>alert(1)</script>"] }));
    const mail = state.mail.mock.calls[0][0];
    expect(mail.html).toContain("Tom &amp; &lt;Jerry&gt; Tours");
    expect(mail.html).not.toContain("<script>");
  });

  it("gives the claim back when nothing could be delivered, so the next run tries again", async () => {
    fetchMock.mockImplementation(async () => new Response("{}", { status: 500 }));
    state.mail.mockRejectedValueOnce(new Error("RESEND_API_KEY is not set"));
    expect(await sendOpsAlert(alert())).toEqual({ sent: false, reason: "undeliverable" });
    expect(state.queries.at(-1)).toEqual({ text: RELEASE_ALERT_SQL, values: ["ops_alert", "review_queue", "2026-12-08"] });
  });

  it("never throws, whatever it is given", async () => {
    fetchMock.mockImplementation(() => { throw new Error("synchronous failure"); });
    state.mail.mockImplementation(() => { throw new Error("mail down"); });
    await expect(sendOpsAlert(alert())).resolves.toEqual({ sent: false, reason: "undeliverable" });
    await expect(sendOpsAlert(null as never)).resolves.toEqual({ sent: false, reason: "invalid" });
    await expect(sendOpsAlert({ key: "k", title: "t", lines: "not a list" as never })).resolves.toMatchObject({ sent: false });
    state.mail.mockImplementation(async () => ({ data: { id: "synthetic-mail" } }));
  });
});
