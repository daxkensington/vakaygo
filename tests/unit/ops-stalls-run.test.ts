// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  control: null as Record<string, unknown> | null,
  flag: undefined as boolean | undefined,
  since: null as string | null,
  cleared: [] as { bucket: string; calls: number }[],
  queues: {} as Record<string, Record<string, unknown>[] | "error">,
  queries: [] as { text: string; values: unknown[] }[],
  send: vi.fn<(input: { key: string; title: string; lines: string[]; url?: string; dedupeHours?: number }) => Promise<{ sent: boolean; channel?: string; reason?: string }>>(async () => ({ sent: true, channel: "telegram" })),
  afterTasks: [] as (() => Promise<void>)[],
  upsert: vi.fn(),
}));
const queueOf = (text: string) => {
  if (text.includes("FROM operator_payout_profiles p")) return "payout_profile";
  if (text.includes("FROM listing_claims c")) return "claim";
  if (text.includes("FROM disputes d")) return "dispute";
  if (text.includes("FROM reports r")) return "report";
  if (text.includes("FROM id_verifications v")) return "id_verification";
  if (text.includes("FROM listings l JOIN islands i")) return "listing";
  return null;
};
vi.mock("@neondatabase/serverless", () => ({
  neon: () => ({
    query: async (text: string, values: unknown[] = []) => {
      state.queries.push({ text, values });
      if (text.includes("FROM feature_flags")) return state.flag === undefined ? [] : [{ enabled: state.flag }];
      if (text.includes("FROM outreach_campaign_control")) return state.control ? [state.control] : [];
      if (text.startsWith("DELETE FROM usage_budget_counters")) return state.cleared;
      if (text.includes("AS since")) return [{ since: state.since }];
      const queue = queueOf(text);
      if (queue) {
        const rows = state.queues[queue] ?? [];
        if (rows === "error") throw new Error("relation does not exist");
        return rows;
      }
      return [];
    },
  }),
}));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("@/server/ops-alert", () => ({ OPS_ALERT_FEATURE: "ops_alert", sendOpsAlert: state.send }));
vi.mock("next/server", async importOriginal => ({ ...await importOriginal<typeof import("next/server")>(), after: (task: () => Promise<void>) => { state.afterTasks.push(task); } }));
vi.mock("@/server/business-onboarding", () => ({
  requireCurrentOperator: async () => ({ ok: true, userId: "22222222-2222-4222-8222-222222222222" }),
  onboardingErrorResponse: (error: unknown) => Response.json({ error: error instanceof Error ? error.message : "failed" }, { status: 400 }),
}));
vi.mock("@/server/payout-profiles", () => ({ getOperatorPayoutListings: vi.fn(), upsertOperatorPayoutProfile: state.upsert }));

import {
  CLEAR_UNHEALTHY_SQL, MARK_UNHEALTHY_SINCE_SQL, READ_UNHEALTHY_SINCE_SQL, REVIEW_QUEUE_SQL, opsAlertsEnabled, runOpsStallAlerts,
} from "@/server/ops-stalls";
import { GET } from "@/app/api/cron/ops-alerts/route";
import { PUT as savePayoutProfile } from "@/app/api/operator/payout-profile/route";

const now = new Date("2026-12-08T14:30:00Z");
const hoursAgo = (hours: number) => new Date(now.getTime() - hours * 3_600_000).toISOString();
const healthy = () => ({ enabled: true, pauseReason: "", healthReady: true, healthReason: "provider_metadata_verified", healthCheckedAt: hoursAgo(0.1), updatedAt: hoursAgo(1000) });
const expired = () => ({ ...healthy(), healthReady: false, healthReason: "sendcorex_rejected_401_api_key_expired" });
const payoutRow = (over: Record<string, unknown> = {}) => ({
  title: "Example Tours", place: "St. Lucia", detail: "paypal · USD", waiting_since: hoursAgo(16 * 24),
  checks: { claimVerified: true, listingSetupValid: true, termsCurrent: true, taxDetailsConfirmed: true, taxCountryMatchesBusiness: true, bankCountryMatchesBusiness: null, accountHolderMatchesBusiness: null },
  ...over,
});
const writes = () => state.queries.filter(query => !/^\s*(SELECT|WITH)/.test(query.text) || /INSERT INTO/.test(query.text));
const cron = (query = "", secret = "synthetic-cron-secret") => GET(new Request(`https://vakaygo.com/api/cron/ops-alerts${query}`, { headers: { authorization: `Bearer ${secret}` } }));

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "postgres://synthetic.invalid/db");
  vi.stubEnv("CRON_SECRET", "synthetic-cron-secret");
  vi.stubEnv("APP_URL", "https://vakaygo.com");
  state.control = healthy(); state.flag = undefined; state.since = null; state.cleared = []; state.queues = {}; state.queries = []; state.afterTasks = [];
  state.send.mockClear(); state.send.mockImplementation(async () => ({ sent: true, channel: "telegram" })); state.upsert.mockReset();
});
afterEach(() => vi.unstubAllEnvs());

describe("campaign watch", () => {
  it("says nothing while the campaign is healthy", async () => {
    const result = await runOpsStallAlerts({ now });
    expect(result.outreach).toEqual({ state: "healthy", alert: "none" });
    expect(state.send).not.toHaveBeenCalled();
  });

  it("waits an hour from the first failing check before raising it", async () => {
    state.control = expired(); state.since = hoursAgo(0.5);
    const result = await runOpsStallAlerts({ now });
    expect(result.outreach).toEqual({ state: "unhealthy", reasons: ["sendcorex_rejected_401_api_key_expired"], lastingMinutes: 30, alert: "not_due" });
    expect(state.queries.some(query => query.text === MARK_UNHEALTHY_SINCE_SQL && query.values[1] === "since:outreach_unhealthy")).toBe(true);
    expect(state.send).not.toHaveBeenCalled();
  });

  it("raises it once it has lasted an hour, once a day, with the provider's reason", async () => {
    state.control = expired(); state.since = hoursAgo(26);
    const result = await runOpsStallAlerts({ now });
    expect(result.outreach.alert).toEqual({ sent: true, channel: "telegram" });
    const sent = state.send.mock.calls[0][0];
    expect(sent).toMatchObject({ key: "outreach_unhealthy", dedupeHours: 24, url: "https://vakaygo.com/admin/outreach" });
    expect(sent.lines.join("\n")).toContain("for 26 hours");
    expect(sent.lines.join("\n")).toContain("sendcorex_rejected_401_api_key_expired");
  });

  it("raises a self-pause and a silent health check without the hour's wait", async () => {
    state.control = { ...healthy(), enabled: false, pauseReason: "Provider outcome requires review before resuming.", updatedAt: hoursAgo(0.2) };
    expect((await runOpsStallAlerts({ now })).outreach.state).toBe("auto_paused");
    state.control = { ...healthy(), healthCheckedAt: hoursAgo(3) };
    expect((await runOpsStallAlerts({ now })).outreach).toMatchObject({ state: "check_stale", lastingMinutes: 180 });
    state.control = null;
    expect((await runOpsStallAlerts({ now })).outreach.state).toBe("check_stale");
    expect(state.send.mock.calls.map(call => call[0].title)).toEqual([
      "VakayGo: the invitation campaign paused itself",
      "VakayGo: the invitation health check has stopped running",
      "VakayGo: the invitation health check has stopped running",
    ]);
  });

  it("tells the person it is over only if it told them it had started", async () => {
    state.cleared = [{ bucket: "since:outreach_unhealthy", calls: 0 }];
    expect((await runOpsStallAlerts({ now })).outreach.recovered).toBeUndefined();
    expect(state.send).not.toHaveBeenCalled();
    state.cleared = [{ bucket: "since:outreach_unhealthy", calls: 0 }, { bucket: "outreach_unhealthy", calls: 2 }];
    expect((await runOpsStallAlerts({ now })).outreach.recovered).toEqual({ sent: true, channel: "telegram" });
    expect(state.send.mock.calls[0][0]).toMatchObject({ key: "outreach_recovered", dedupeHours: 1 });
    expect(state.queries.find(query => query.text === CLEAR_UNHEALTHY_SQL)?.values).toEqual(["ops_alert", ["since:outreach_unhealthy", "outreach_unhealthy"]]);
  });

  it("forgets the incident quietly when an administrator pauses the campaign", async () => {
    state.control = { ...healthy(), enabled: false, pauseReason: "Holiday week" };
    state.cleared = [{ bucket: "outreach_unhealthy", calls: 3 }];
    expect((await runOpsStallAlerts({ now })).outreach).toEqual({ state: "paused_by_admin", alert: "none" });
    expect(state.send).not.toHaveBeenCalled();
  });
});

describe("review watch", () => {
  it("sends one daily message for everything that has waited more than a day", async () => {
    state.queues = {
      payout_profile: [payoutRow(), payoutRow({ title: "Too New Tours", waiting_since: hoursAgo(3) })],
      listing: Array.from({ length: 65 }, (_, index) => ({ title: `Taxi ${index}`, place: "Jamaica", detail: "transport", waiting_since: hoursAgo(52 * 24), checks: null })),
    };
    const result = await runOpsStallAlerts({ now });
    expect(result.reviews).toMatchObject({ waiting: 67, due: 66, byKind: { payout_profile: 1, listing: 65 }, alert: { sent: true } });
    const sent = state.send.mock.calls[0][0];
    expect(sent).toMatchObject({ key: "review_queue", dedupeHours: 24, title: "VakayGo: 66 items waiting for your review", url: "https://vakaygo.com/admin/payout-profiles" });
    expect(sent.lines).toContain("  • Example Tours (St. Lucia · paypal · USD · 16 days · 5 of 5 automatic checks pass)");
    expect(sent.lines.join("\n")).not.toContain("Too New Tours");
    expect(sent.lines).toContain("65 new listings, oldest 52 days: https://vakaygo.com/admin/listings?status=pending_review");
  });

  it("reads timestamps the way the database driver returns them", async () => {
    state.control = { ...expired(), healthCheckedAt: new Date(now.getTime() - 60_000), updatedAt: new Date(now.getTime() - 9e9) } as never;
    state.since = new Date(now.getTime() - 5 * 3_600_000) as never;
    state.queues = { payout_profile: [payoutRow({ waiting_since: new Date(now.getTime() - 16 * 24 * 3_600_000) })] };
    const result = await runOpsStallAlerts({ now, dryRun: true });
    expect(result.outreach).toMatchObject({ state: "unhealthy", lastingMinutes: 300, alert: "would_send" });
    expect(result.reviews).toMatchObject({ due: 1, alert: "would_send" });
  });

  it("says nothing when nothing has waited a day", async () => {
    state.queues = { payout_profile: [payoutRow({ waiting_since: hoursAgo(2) })] };
    expect((await runOpsStallAlerts({ now })).reviews).toEqual({ waiting: 1, due: 0, byKind: {}, alert: "none" });
    expect(state.send).not.toHaveBeenCalled();
  });

  it("still reports the queues it can read when one cannot be read", async () => {
    state.queues = { payout_profile: [payoutRow()], dispute: "error" };
    const result = await runOpsStallAlerts({ now });
    expect(result.errors).toEqual(["review queue unreadable: dispute"]);
    expect(result.reviews.due).toBe(1);
    expect(state.send).toHaveBeenCalledTimes(1);
  });

  it("never selects a person's name, contact details or account details", () => {
    for (const [kind, sql] of Object.entries(REVIEW_QUEUE_SQL)) {
      const selected = sql.slice(0, sql.indexOf("FROM " + (kind === "payout_profile" ? "operator_payout_profiles" : "")));
      const outside = selected.replace(/jsonb_build_object\([\s\S]*\) AS checks/, "");
      expect(outside, kind).not.toMatch(/email|phone|account|holder|swift|tax_id|signed_name|beneficial|representative|legal_name|address|description|notes|document|selfie|contact_name/i);
      expect(sql, kind).toMatch(/^SELECT /);
      expect(sql, kind).not.toMatch(/\b(UPDATE|DELETE|INSERT)\b/);
    }
    // Inside the checks, names and account holders are compared, and only true or false comes back.
    expect(REVIEW_QUEUE_SQL.payout_profile).toMatch(/'accountHolderMatchesBusiness',CASE WHEN p\.payout_method='bank_wire' THEN coalesce\(/);
  });

  it("changes nothing about a payout profile: there is no approval in this module", () => {
    const source = readFileSync(resolve(process.cwd(), "server/ops-stalls.ts"), "utf8") + readFileSync(resolve(process.cwd(), "lib/ops-stalls.ts"), "utf8");
    expect(source).not.toMatch(/UPDATE\s+operator_payout_profiles|vakaygo_activate_listing|status\s*=\s*'verified'/i);
  });
});

describe("dry run", () => {
  it("reports what would be sent and writes nothing", async () => {
    state.control = expired(); state.since = hoursAgo(5);
    state.queues = { payout_profile: [payoutRow()] };
    const result = await runOpsStallAlerts({ now, dryRun: true });
    expect(result).toMatchObject({ dryRun: true, outreach: { state: "unhealthy", lastingMinutes: 300, alert: "would_send" }, reviews: { due: 1, alert: "would_send" }, errors: [] });
    expect(state.send).not.toHaveBeenCalled();
    expect(writes()).toEqual([]);
    expect(state.queries.some(query => query.text === READ_UNHEALTHY_SINCE_SQL)).toBe(true);
  });

  it("does not clear an incident either", async () => {
    state.cleared = [{ bucket: "outreach_unhealthy", calls: 2 }];
    expect((await runOpsStallAlerts({ now, dryRun: true })).outreach).toEqual({ state: "healthy", alert: "none" });
    expect(writes()).toEqual([]);
  });

  it("treats a problem it has not recorded yet as not due", async () => {
    state.control = expired(); state.since = null;
    expect((await runOpsStallAlerts({ now, dryRun: true })).outreach).toMatchObject({ state: "unhealthy", lastingMinutes: 0, alert: "not_due" });
  });
});

describe("GET /api/cron/ops-alerts", () => {
  it("refuses a request without the cron secret before touching the database", async () => {
    expect((await cron("", "wrong")).status).toBe(401);
    expect((await GET(new Request("https://vakaygo.com/api/cron/ops-alerts"))).status).toBe(401);
    vi.stubEnv("CRON_SECRET", "");
    expect((await cron("", "")).status).toBe(401);
    expect(state.queries).toEqual([]);
  });

  it("is on when the flag does not exist, and off only when it is switched off", async () => {
    expect(await opsAlertsEnabled()).toBe(true);
    state.flag = true;
    expect(await opsAlertsEnabled()).toBe(true);
    state.flag = false;
    const response = await cron();
    expect(await response.json()).toMatchObject({ ok: true, enabled: false, reason: "ops_alerts_enabled is off" });
    expect(state.send).not.toHaveBeenCalled();
  });

  it("passes the dry run through", async () => {
    state.queues = { payout_profile: [payoutRow()] };
    const body = await (await cron("?dryRun=1")).json();
    expect(body).toMatchObject({ ok: true, enabled: true, dryRun: true, reviews: { due: 1, alert: "would_send" } });
    expect(state.send).not.toHaveBeenCalled();
  });

  it("answers 500 when a queue could not be read, so the failure shows in the cron log", async () => {
    state.queues = { claim: "error" };
    const response = await cron();
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ ok: false, errors: ["review queue unreadable: claim"] });
  });

  it("is scheduled every ten minutes", () => {
    const { crons } = JSON.parse(readFileSync(resolve(process.cwd(), "vercel.json"), "utf8")) as { crons: { path: string; schedule: string }[] };
    expect(crons.find(entry => entry.path === "/api/cron/ops-alerts")?.schedule).toBe("*/10 * * * *");
  });
});

describe("PUT /api/operator/payout-profile", () => {
  const save = () => savePayoutProfile(new Request("https://vakaygo.com/api/operator/payout-profile", { method: "PUT", body: JSON.stringify({ listingId: "x" }) }));
  const saved = { listingId: "11111111-1111-4111-8111-111111111111", listingTitle: "Example Tours", islandName: "Grenada", payoutProfile: { payoutMethod: "bank_wire", payoutCurrency: "USD", bankAccountNumberMasked: "•••• 1324", taxId: "synthetic" } };

  it("tells the reviewer straight away, after the business has its answer", async () => {
    state.upsert.mockResolvedValue(saved);
    const response = await save();
    expect(response.status).toBe(200);
    expect(state.send).not.toHaveBeenCalled();
    expect(state.afterTasks).toHaveLength(1);
    await state.afterTasks[0]();
    const sent = state.send.mock.calls[0][0];
    expect(sent).toMatchObject({ key: "payout_submitted:11111111-1111-4111-8111-111111111111", dedupeHours: 1, url: "https://vakaygo.com/admin/payout-profiles" });
    expect(sent.lines[0]).toBe("Example Tours (Grenada) sent bank wire details in USD.");
    expect(JSON.stringify(sent)).not.toMatch(/1324|synthetic/);
  });

  it("schedules nothing when the save was refused", async () => {
    state.upsert.mockRejectedValue(new Error("Verify your business claim before submitting payout details"));
    expect((await save()).status).toBe(400);
    state.upsert.mockResolvedValue(null);
    expect((await save()).status).toBe(200);
    expect(state.afterTasks).toEqual([]);
  });
});
