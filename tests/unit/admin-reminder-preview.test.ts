// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), enabled: vi.fn(), run: vi.fn(), log: vi.fn() }));
vi.mock("@/server/admin-auth", () => ({ requireAdmin: mocks.auth }));
vi.mock("@/server/onboarding-nudges", () => ({ nudgesEnabled: mocks.enabled, runOnboardingNudges: mocks.run }));
vi.mock("@/lib/logger", () => ({ logger: { error: mocks.log } }));
import { GET } from "@/app/api/admin/onboarding/reminder-preview/route";

const slot = "2026-12-27T16:15:00.000Z";
const preview = (query = "at=" + slot) =>
  GET(new Request("https://vakaygo.com/api/admin/onboarding/reminder-preview?" + query));

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-27T12:15:00.000Z"));
  mocks.auth.mockResolvedValue({ ok: true });
  mocks.enabled.mockResolvedValue(true);
});
afterEach(() => { vi.useRealTimers(); });

it.each([401, 403])("rejects non-admin requests before checking the schedule (%i)", async status => {
  mocks.auth.mockResolvedValue({ ok: false, error: Response.json({ error: "Denied" }, { status }) });
  const result = await preview();
  expect(result.status).toBe(status);
  expect(result.headers.get("cache-control")).toBe("private, no-store");
  expect(mocks.enabled).not.toHaveBeenCalled();
  expect(mocks.run).not.toHaveBeenCalled();
});

it.each([
  "", "at=invalid", "at=2026-12-27T08:15:00.000Z", "at=2026-12-27T12:15:00.000Z",
  "at=2026-12-27T13:15:00.000Z", "at=2026-12-27T16:00:00.000Z",
  "at=2026-12-27T16:15:00.001Z", "at=2026-12-27T16:15:30.000Z", "at=2026-12-29T16:15:00.000Z",
  "at=" + slot + "&at=" + slot, "at=" + slot + "&dryRun=0", "at=" + slot + "&recontact=1",
])("rejects invalid or additional schedule options (%s)", async query => {
  const result = await preview(query);
  expect(result.status).toBe(400);
  expect(result.headers.get("cache-control")).toBe("private, no-store");
  expect(mocks.enabled).not.toHaveBeenCalled();
  expect(mocks.run).not.toHaveBeenCalled();
});

it("accepts the 48-hour boundary and respects the global pause", async () => {
  mocks.enabled.mockResolvedValue(false);
  const at = "2026-12-29T12:15:00.000Z";
  const response = await preview("at=" + at);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ at, enabled: false });
  expect(mocks.run).not.toHaveBeenCalled();
});

it("runs one dry preview and exposes only stage and hold counts, even on weekends", async () => {
  const owner = { listingId: "private-id", title: "private-title", to: "owner@example.invalid", setupPage: { onFile: "private-price" } };
  mocks.run.mockResolvedValue({
    dryRun: true, candidates: 6, sent: [], failed: [], team: { dueListings: ["private-review"] },
    wouldSend: [{ ...owner, stage: "business_details" }, { ...owner, stage: "business_details" }],
    outsideHours: [{ ...owner, stage: "price_confirmation", localTime: "04:20", timeZone: "private-zone" }],
    skipped: { opted_out: 1, max_reached: 2, "private-key": 50 },
  });
  const response = await preview();
  expect(mocks.run).toHaveBeenCalledExactlyOnceWith({ dryRun: true, now: new Date(slot) });
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(await response.json()).toEqual({
    at: slot, enabled: true, eligible: 2, held: 1,
    byStage: [
      { label: "Business details", eligible: 2, held: 0 },
      { label: "Price confirmation", eligible: 0, held: 1 },
    ],
    skipped: [{ label: "Opted out", count: 1 }, { label: "Reminder limit reached", count: 2 }],
  });
});

it("returns a private failure without logging or disclosing the underlying error", async () => {
  mocks.run.mockRejectedValue(new Error("private-owner@example.invalid"));
  const response = await preview();
  expect(response.status).toBe(503);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(await response.text()).not.toContain("private-owner");
  expect(JSON.stringify(mocks.log.mock.calls)).not.toContain("private-owner");
});
