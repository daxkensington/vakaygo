// @vitest-environment node
import { NextRequest } from "next/server";
import { unstable_doesMiddlewareMatch as unstable_doesProxyMatch } from "next/experimental/testing/server";
import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ currentSession: vi.fn(), sharedLimit: vi.fn() }));
vi.mock("@/server/session-validation", () => ({ verifyCurrentSessionToken: state.currentSession }));
vi.mock("@/server/shared-rate-limit", () => ({ sharedRateLimit: state.sharedLimit }));
vi.mock("@/lib/rate-limit", () => ({ getClientIp: () => "offline", getEndpointType: () => "api", rateLimit: () => ({ allowed: true }) }));
vi.mock("@/lib/env", () => ({}));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn() } }));
import { config, proxy } from "@/proxy";

beforeEach(() => {
  state.currentSession.mockReset().mockResolvedValue(null);
  state.sharedLimit.mockReset().mockResolvedValue({ allowed: true, remaining: 10, retryAfter: 0 });
});

it.each(["/api/blog/proof.png", "/api/blog/proof.svg", "/api/upload/photo.jpg", "/api/admin/listings/report.webp", "/api", "/api/notifications"])(
  "runs the session boundary for extension-bearing API paths: %s", path => {
    expect(unstable_doesProxyMatch({ config, nextConfig: {}, url: `https://test.invalid${path}` })).toBe(true);
  },
);

it.each(["/_next/static/chunk.js", "/_next/image", "/favicon.ico", "/photos/hero.png"])("preserves ordinary asset exclusions: %s", path => {
  expect(unstable_doesProxyMatch({ config, nextConfig: {}, url: `https://test.invalid${path}` })).toBe(false);
});

it.each(["GET", "PUT", "DELETE"])("rejects a revoked admin cookie on an actual image-suffixed blog API URL (%s)", async method => {
  const url = "https://test.invalid/api/blog/proof.png";
  expect(unstable_doesProxyMatch({ config, nextConfig: {}, url })).toBe(true);
  const response = await proxy(new NextRequest(url, { method, headers: { cookie: "session=synthetic-old-admin-token" } }));
  expect(response.status).toBe(401);
  expect(state.currentSession).toHaveBeenCalledWith("synthetic-old-admin-token");
  expect(response.headers.get("x-middleware-next")).toBeNull();
  expect(response.headers.get("x-content-type-options")).toBe("nosniff");
});

it("marks every auth response no-store and removes production eval", async () => {
  const response = await proxy(new NextRequest("https://test.invalid/api/auth/signin", { method: "POST" }));
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  expect(response.headers.get("Content-Security-Policy")).not.toContain("unsafe-eval");
});

it("fails closed for protected requests when the shared limiter is unavailable", async () => {
  state.sharedLimit.mockRejectedValueOnce(new Error("database unavailable"));
  const response = await proxy(new NextRequest("https://test.invalid/api/admin/users", { method: "POST" }));
  expect(response.status).toBe(503);
  expect(response.headers.get("Retry-After")).toBe("30");
  expect(state.currentSession).not.toHaveBeenCalled();
});
