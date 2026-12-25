// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  AUTO_PAUSE_REASONS, OUTREACH_CHECK_STALE_MS, REVIEW_WAIT_ALERT_MS,
  buildOutreachAlert, buildOutreachRecoveredAlert, buildPayoutSubmittedAlert, buildReviewQueueAlert,
  healthReasonAdvice, outreachStall, reviewsDue, safeHealthReasons, shortUtc, summarizePayoutChecks, waitedDays,
  type PayoutProfileChecks, type ReviewItem,
} from "@/lib/ops-stalls";

const now = new Date("2026-12-08T14:30:00Z");
const origin = "https://vakaygo.com";
const hoursAgo = (hours: number) => new Date(now.getTime() - hours * 3_600_000).toISOString();
const control = (over: Record<string, unknown> = {}) => ({
  enabled: true, pauseReason: "", healthReady: true, healthReason: "provider_metadata_verified", healthCheckedAt: hoursAgo(0.1), ...over,
});
const passing: PayoutProfileChecks = {
  claimVerified: true, listingSetupValid: true, termsCurrent: true, taxDetailsConfirmed: true,
  taxCountryMatchesBusiness: true, bankCountryMatchesBusiness: true, accountHolderMatchesBusiness: true,
};
const item = (over: Partial<ReviewItem> = {}): ReviewItem => ({
  kind: "payout_profile", title: "Example Tours", place: "St. Lucia", detail: "bank_wire · USD", waitingSince: hoursAgo(72), checks: passing, ...over,
});

describe("claim-invitation campaign state", () => {
  it("is healthy when the last check is recent and passed", () => {
    expect(outreachStall(control(), now)).toEqual({ kind: "healthy" });
  });

  it("reports the recorded reason when the check fails", () => {
    expect(outreachStall(control({ healthReady: false, healthReason: "sendcorex_rejected_401_api_key_expired" }), now))
      .toEqual({ kind: "unhealthy", reasons: ["sendcorex_rejected_401_api_key_expired"] });
  });

  it("keeps machine strings only from the reason", () => {
    expect(safeHealthReasons("sender_domain_unverified_or_incomplete, campaign_webhook_missing,Owner <a@b.co> said no,campaign_webhook_missing"))
      .toEqual(["sender_domain_unverified_or_incomplete", "campaign_webhook_missing"]);
    expect(outreachStall(control({ healthReady: false, healthReason: "call +1 758 555 0100" }), now)).toEqual({ kind: "unhealthy", reasons: ["unknown"] });
  });

  it("treats a check that has gone quiet, or a missing control row, as a stall of its own", () => {
    const quiet = hoursAgo(OUTREACH_CHECK_STALE_MS / 3_600_000 + 0.5);
    expect(outreachStall(control({ healthCheckedAt: quiet }), now)).toEqual({ kind: "check_stale", lastCheckedAt: quiet });
    expect(outreachStall(control({ healthCheckedAt: null }), now)).toEqual({ kind: "check_stale", lastCheckedAt: null });
    expect(outreachStall(null, now)).toEqual({ kind: "check_stale", lastCheckedAt: null });
  });

  it("tells a pause the campaign chose from one an administrator chose", () => {
    for (const reason of AUTO_PAUSE_REASONS) expect(outreachStall(control({ enabled: false, pauseReason: reason }), now)).toEqual({ kind: "auto_paused" });
    expect(outreachStall(control({ enabled: false, pauseReason: "Holiday week" }), now)).toEqual({ kind: "paused_by_admin" });
    expect(outreachStall(control({ enabled: false, pauseReason: "", healthReady: false }), now)).toEqual({ kind: "paused_by_admin" });
  });

  it("uses the pause reasons the sender actually writes", () => {
    const source = readFileSync(resolve(process.cwd(), "server/outreach-campaign-send.ts"), "utf8");
    for (const reason of AUTO_PAUSE_REASONS) expect(source).toContain(`pause_reason='${reason}'`);
  });
});

describe("campaign alert", () => {
  it("names the reason, what to do about an expired key, and how long it has lasted", () => {
    const alert = buildOutreachAlert({ kind: "unhealthy", reasons: ["sendcorex_rejected_401_api_key_expired"] }, 3 * 3_600_000, origin)!;
    expect(alert.key).toBe("outreach_unhealthy");
    expect(alert.title).toBe("VakayGo: invitations to businesses are not sending");
    expect(alert.lines[0]).toContain("for 3 hours");
    expect(alert.lines).toContain("Recorded reason: sendcorex_rejected_401_api_key_expired");
    expect(alert.lines.join("\n")).toContain("set SENDCOREX_API_KEY in Vercel");
    expect(alert.url).toBe("https://vakaygo.com/admin/outreach");
  });

  it("counts long outages in days and one hour in the singular", () => {
    expect(buildOutreachAlert({ kind: "unhealthy", reasons: ["unknown"] }, 28 * 24 * 3_600_000, origin)!.lines[0]).toContain("for 28 days");
    expect(buildOutreachAlert({ kind: "unhealthy", reasons: ["unknown"] }, 3_600_000, origin)!.lines[0]).toContain("for 1 hour.");
  });

  it("has no advice to give for a reason it does not recognise", () => {
    expect(healthReasonAdvice("something_new")).toBeNull();
    expect(buildOutreachAlert({ kind: "unhealthy", reasons: ["something_new"] }, 3_600_000, origin)!.lines).toHaveLength(3);
  });

  it.each([
    ["sendcorex_rejected_401_invalid_api_key", "does not accept the API key"],
    ["sendcorex_rejected_403", "permissions"],
    ["sendcorex_rejected_429", "rate-limiting"],
    ["sendcorex_rejected_503", "did not answer"],
    ["provider_telemetry_unavailable", "did not answer"],
    ["sender_domain_unverified_or_incomplete", "DNS"],
    ["campaign_webhook_secret_mismatch", "webhook"],
  ])("%s → %s", (reason, expected) => {
    expect(healthReasonAdvice(reason)).toContain(expected);
  });

  it("says a self-pause needs a review and a silent check needs the cron looked at", () => {
    expect(buildOutreachAlert({ kind: "auto_paused" }, 5 * 3_600_000, origin)!.lines.join(" ")).toContain("stays paused until someone reviews");
    const stale = buildOutreachAlert({ kind: "check_stale", lastCheckedAt: "2026-12-08T11:20:06.129Z" }, 3 * 3_600_000, origin)!;
    expect(stale.lines[0]).toBe("Last result: 8 Dec 11:20 UTC. It should run every ten minutes.");
    expect(buildOutreachAlert({ kind: "check_stale", lastCheckedAt: null }, 3_600_000, origin)!.lines[0]).toContain("No result is recorded");
  });

  it("is silent for a healthy campaign and for a pause someone chose", () => {
    expect(buildOutreachAlert({ kind: "healthy" }, 0, origin)).toBeNull();
    expect(buildOutreachAlert({ kind: "paused_by_admin" }, 9e9, origin)).toBeNull();
  });

  it("has a recovery notice", () => {
    expect(buildOutreachRecoveredAlert(origin)).toMatchObject({ key: "outreach_recovered", title: "VakayGo: invitations to businesses are sending again" });
  });

  it("formats times without a year", () => {
    expect(shortUtc("2026-01-05T03:07:00Z")).toBe("5 Jan 03:07 UTC");
    expect(shortUtc("not a date")).toBe("unknown");
  });
});

describe("payout profile checks", () => {
  it("counts only the checks that apply to the payout method", () => {
    expect(summarizePayoutChecks(passing)).toBe("7 of 7 automatic checks pass");
    expect(summarizePayoutChecks({ ...passing, bankCountryMatchesBusiness: null, accountHolderMatchesBusiness: null })).toBe("5 of 5 automatic checks pass");
  });

  it("names every check that does not pass, and never calls the profile approved", () => {
    const summary = summarizePayoutChecks({ ...passing, accountHolderMatchesBusiness: false, taxCountryMatchesBusiness: false });
    expect(summary).toBe("check by hand: tax country matches the business; account holder matches the business or its representative");
    expect(summarizePayoutChecks(passing)).not.toMatch(/approve|verified|safe/i);
  });

  it.each(Object.keys(passing) as (keyof PayoutProfileChecks)[])("flags %s when it fails", key => {
    expect(summarizePayoutChecks({ ...passing, [key]: false })).toMatch(/^check by hand: /);
  });
});

describe("reviews waiting for an administrator", () => {
  it("leaves out anything that has waited less than a day", () => {
    const justUnder = hoursAgo(REVIEW_WAIT_ALERT_MS / 3_600_000 - 0.1);
    expect(reviewsDue([item({ waitingSince: justUnder }), item({ waitingSince: "nonsense" })], now)).toEqual([]);
    expect(buildReviewQueueAlert([item({ waitingSince: justUnder })], now, origin)).toBeNull();
    expect(reviewsDue([item({ waitingSince: hoursAgo(24) })], now)).toHaveLength(1);
  });

  it("lists each payout profile with its wait and its checks, and links the review page", () => {
    const alert = buildReviewQueueAlert([
      item({ title: "Faro Tours", place: "Dominican Republic", waitingSince: hoursAgo(47 * 24) }),
      item({ title: "Taxi Co", detail: "paypal · USD", waitingSince: hoursAgo(16 * 24 + 2), checks: { ...passing, bankCountryMatchesBusiness: null, accountHolderMatchesBusiness: null } }),
    ], now, origin)!;
    expect(alert.key).toBe("review_queue");
    expect(alert.title).toBe("VakayGo: 2 items waiting for your review");
    expect(alert.lines[0]).toBe("2 payout profiles, oldest 47 days: https://vakaygo.com/admin/payout-profiles");
    expect(alert.lines[1]).toBe("  • Faro Tours (Dominican Republic · bank wire · USD · 47 days · 7 of 7 automatic checks pass)");
    expect(alert.lines[2]).toBe("  • Taxi Co (St. Lucia · paypal · USD · 16 days · 5 of 5 automatic checks pass)");
    expect(alert.lines.at(-1)).toContain("Verifying sends no money");
    expect(alert.url).toBe("https://vakaygo.com/admin/payout-profiles");
  });

  it("counts a long queue on one line instead of listing it", () => {
    const listings = Array.from({ length: 65 }, (_, index) => item({ kind: "listing", title: `Listing ${index}`, detail: "transport", checks: null, waitingSince: hoursAgo(48 + index) }));
    const alert = buildReviewQueueAlert(listings, now, origin)!;
    expect(alert.title).toBe("VakayGo: 65 items waiting for your review");
    expect(alert.lines).toEqual(["65 new listings, oldest 4 days: https://vakaygo.com/admin/listings?status=pending_review"]);
    expect(alert.url).toBe("https://vakaygo.com/admin/listings?status=pending_review");
  });

  it("puts disputes first and gives every queue its own page", () => {
    const alert = buildReviewQueueAlert([
      item({ kind: "report", title: null, place: null, detail: "listing", checks: null }),
      item({ kind: "claim", title: "Beach Bar", checks: null, detail: null }),
      item({ kind: "dispute", title: "Reef Dive", detail: "open", checks: null, waitingSince: hoursAgo(30) }),
      item({ kind: "id_verification", title: null, place: null, detail: null, checks: null }),
    ], now, origin)!;
    expect(alert.lines.filter(line => !line.startsWith("  "))).toEqual([
      "1 booking dispute, oldest 1 day: https://vakaygo.com/admin/disputes",
      "1 listing claim, oldest 3 days: https://vakaygo.com/admin/claims",
      "1 identity check, oldest 3 days: https://vakaygo.com/admin/verifications",
      "1 report, oldest 3 days: https://vakaygo.com/admin/reports",
    ]);
    expect(alert.url).toBe("https://vakaygo.com/admin/disputes");
    expect(alert.lines.filter(line => line.startsWith("  "))).toEqual(["  • Reef Dive (St. Lucia · open · 1 day)", "  • Beach Bar (St. Lucia · 3 days)"]);
  });

  it("stops naming payout profiles after six", () => {
    const alert = buildReviewQueueAlert(Array.from({ length: 8 }, (_, index) => item({ title: `Business ${index}` })), now, origin)!;
    expect(alert.lines.filter(line => line.startsWith("  • Business"))).toHaveLength(6);
    expect(alert.lines).toContain("  • and 2 more");
  });

  it("counts whole days", () => {
    expect(waitedDays(hoursAgo(47), now)).toBe(1);
    expect(waitedDays(hoursAgo(-5), now)).toBe(0);
    expect(waitedDays("nonsense", now)).toBe(0);
  });
});

describe("new payout profile notice", () => {
  it("names the business, the method and the currency, and nothing about the account", () => {
    const alert = buildPayoutSubmittedAlert({ listingTitle: "Example Tours", islandName: "Grenada", payoutMethod: "bank_wire", payoutCurrency: "USD" }, origin);
    expect(alert.title).toBe("VakayGo: a payout profile needs your review");
    expect(alert.lines[0]).toBe("Example Tours (Grenada) sent bank wire details in USD.");
    expect(alert.url).toBe("https://vakaygo.com/admin/payout-profiles");
    expect(buildPayoutSubmittedAlert({ listingTitle: "A", islandName: "B", payoutMethod: "crypto", payoutCurrency: "USD" }, origin).lines[0]).toContain("manual payout details");
  });
});
