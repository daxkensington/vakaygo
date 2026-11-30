// @vitest-environment node
import fs from "node:fs";
import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("@neondatabase/serverless", () => ({ neon: () => state.query }));
vi.mock("@/lib/env", () => ({ env: { DATABASE_URL: "postgresql://synthetic.invalid" } }));
import { sharedRateLimit } from "@/server/shared-rate-limit";
import { RATE_LIMITS } from "@/lib/rate-limit";

beforeEach(() => state.query.mockReset());

it("maps the atomic database decision and uses the endpoint configuration", async () => {
  state.query.mockResolvedValue([{ allowed: false, remaining: 0, retryAfter: 12 }]);
  await expect(sharedRateLimit("203.0.113.9", "auth")).resolves.toEqual({ allowed: false, remaining: 0, retryAfter: 12 });
  const call = state.query.mock.calls[0];
  expect(call[0].join(" ")).toContain("vakaygo_rate_limit");
  expect(call[1]).toBe("203.0.113.9:auth");
  expect(call[2]).toBe(RATE_LIMITS.auth.maxTokens);
  expect(call[3]).toBe(RATE_LIMITS.auth.refillRate);
});

it("fails closed when the database returns no decision", async () => {
  state.query.mockResolvedValue([]);
  await expect(sharedRateLimit("203.0.113.9", "write")).rejects.toThrow("no decision");
});

it("locks the shared bucket inside the database function", () => {
  const sql = fs.readFileSync("drizzle/migrations/0025_shared_rate_limits.sql", "utf8");
  expect(sql).toContain('CREATE TABLE "rate_limit_buckets"');
  expect(sql).toContain("FOR UPDATE");
  expect(sql).toContain("ON CONFLICT(bucket_key) DO NOTHING");
  expect(sql).toContain("RETURN QUERY SELECT false");
});
