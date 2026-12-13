// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  currentSession: vi.fn(),
  sharedLimit: vi.fn(),
  neonQuery: vi.fn(),
  budget: vi.fn(),
  sendEmail: vi.fn(),
}));

vi.mock("@/server/session-validation", () => ({ verifyCurrentSessionToken: state.currentSession }));
vi.mock("@/server/shared-rate-limit", () => ({ sharedRateLimit: state.sharedLimit }));
vi.mock("@/lib/env", () => ({
  env: { DATABASE_URL: "postgresql://synthetic:synthetic@localhost/test", AUTH_SECRET: "a".repeat(32) },
  SESSION_SECRET: () => new TextEncoder().encode("a".repeat(32)),
}));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock("@neondatabase/serverless", () => ({
  neon: () => Object.assign(
    (strings: TemplateStringsArray, ...values: unknown[]) => state.neonQuery(strings, values),
    { query: (text: string, params: unknown[]) => state.neonQuery(text, params) }
  ),
}));
vi.mock("@/server/usage-budget", async importOriginal => ({
  ...await importOriginal<typeof import("@/server/usage-budget")>(),
  consumeUsageBudget: state.budget,
}));
vi.mock("@/server/mail-client", () => ({ sendEmail: state.sendEmail }));

import { GET as imageProxy } from "@/app/api/images/proxy/route";
import { GET as healthGet } from "@/app/api/health/route";
import { POST as contactPost } from "@/app/api/contact/route";
import { proxy } from "@/proxy";
import { getEndpointType } from "@/lib/rate-limit";

const fetchMock = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  state.currentSession.mockResolvedValue(null);
  state.sharedLimit.mockResolvedValue({ allowed: true, remaining: 10, retryAfter: 0 });
  state.neonQuery.mockResolvedValue([{ ok: 1 }]);
  state.budget.mockResolvedValue({ allowed: true, durable: true });
  state.sendEmail.mockResolvedValue(undefined);
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("DATABASE_URL", "postgresql://synthetic:synthetic@localhost/test");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("Image proxy hardening (/api/images/proxy)", () => {
  it("rejects googleapis.com, http://, and unapproved hosts", async () => {
    for (const bad of [
      "https://storage.googleapis.com/attacker-bucket/evil.svg",
      "https://maps.googleapis.com/maps/api/place/photo?photoreference=x",
      "http://scontent.fbcdn.net/photo.jpg",
      "https://evil.example/photo.jpg",
    ]) {
      const res = await imageProxy(new NextRequest(`https://vakaygo.com/api/images/proxy?url=${encodeURIComponent(bad)}`));
      expect(res.status).toBe(400);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("blocks SVG responses to prevent same-origin XSS", async () => {
    fetchMock.mockResolvedValueOnce(new Response("<svg onload=alert(1)/>", { status: 200, headers: { "Content-Type": "image/svg+xml" } }));
    const res = await imageProxy(new NextRequest(`https://vakaygo.com/api/images/proxy?url=${encodeURIComponent("https://scontent.fbcdn.net/icon.svg")}`));
    expect(res.status).toBe(415);
  });

  it("blocks redirects to disallowed hosts and follows validated redirects with sandbox CSP", async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 302, headers: { Location: "https://evil.example/payload.png" } }));
    const blocked = await imageProxy(new NextRequest(`https://vakaygo.com/api/images/proxy?url=${encodeURIComponent("https://scontent.fbcdn.net/a.jpg")}`));
    expect(blocked.status).toBe(400);

    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { Location: "https://s3-media0.fl.yelpcdn.com/bphoto/ok.jpg" } }))
      .mockResolvedValueOnce(new Response(new Uint8Array([0xff, 0xd8, 0xff]), { status: 200, headers: { "Content-Type": "image/jpeg" } }));
    const ok = await imageProxy(new NextRequest(`https://vakaygo.com/api/images/proxy?url=${encodeURIComponent("https://scontent.fbcdn.net/a.jpg")}`));
    expect(ok.status).toBe(200);
    expect(ok.headers.get("Content-Security-Policy")).toBe("default-src 'none'; sandbox");
    expect(ok.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(fetchMock).toHaveBeenLastCalledWith("https://s3-media0.fl.yelpcdn.com/bphoto/ok.jpg", expect.objectContaining({ redirect: "manual" }));
  });
});

describe("Proxy hardening (iCal, webhooks, CSP, rate-limit classification)", () => {
  it("allows tokenized public iCal feed without an operator session, but blocks without token", async () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const allowed = await proxy(new NextRequest(`https://vakaygo.com/api/operator/listings/${id}/ical?token=secret-ical-token`, { method: "GET" }));
    expect(allowed.status).not.toBe(401);
    expect(allowed.headers.get("x-middleware-next")).toBe("1");

    const deniedNoToken = await proxy(new NextRequest(`https://vakaygo.com/api/operator/listings/${id}/ical`, { method: "GET" }));
    expect(deniedNoToken.status).toBe(401);

    const deniedPost = await proxy(new NextRequest(`https://vakaygo.com/api/operator/listings/${id}/ical?token=secret-ical-token`, { method: "POST" }));
    expect(deniedPost.status).toBe(401);
  });

  it("exempts signed webhooks, crons, and /api/health from IP token-bucket rate limiting", async () => {
    for (const path of ["/api/payments/webhook", "/api/webhooks/resend", "/api/webhooks/sendcorex", "/api/cron/ops-alerts", "/api/health"]) {
      const res = await proxy(new NextRequest(`https://vakaygo.com${path}`, { method: path === "/api/health" ? "GET" : "POST" }));
      expect(res.headers.get("x-middleware-next")).toBe("1");
    }
    expect(state.sharedLimit).not.toHaveBeenCalled();
  });

  it("strips server-only AI/mail APIs from browser CSP connect-src and disables deprecated XSS auditor", async () => {
    const res = await proxy(new NextRequest("https://vakaygo.com/", { method: "GET" }));
    const csp = res.headers.get("Content-Security-Policy") || "";
    for (const host of ["api.anthropic.com", "api.openai.com", "api.x.ai", "generativelanguage.googleapis.com", "api.resend.com"]) {
      expect(csp).not.toContain(host);
    }
    expect(res.headers.get("X-XSS-Protection")).toBe("0");
  });

  it("classifies /api/trips/generate and /api/messages/translate as ai endpoints", () => {
    expect(getEndpointType("/api/trips/generate", "POST")).toBe("ai");
    expect(getEndpointType("/api/messages/translate", "POST")).toBe("ai");
  });
});

describe("Health endpoint (/api/health)", () => {
  it("returns 200 ok when DB responds and 503 when DB fails", async () => {
    const ok = await healthGet();
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ status: "ok", database: "ok" });

    state.neonQuery.mockRejectedValueOnce(new Error("db down"));
    const down = await healthGet();
    expect(down.status).toBe(503);
    expect(await down.json()).toMatchObject({ status: "degraded", database: "error" });
  });
});

describe("Contact hardening (/api/contact)", () => {
  const validBody = {
    name: "Jane Traveler",
    email: "jane@example.invalid",
    category: "General",
    subject: "Can't find my trip",
    message: "Hello VakayGo team.",
  };

  it("blocks cross-origin contact submissions", async () => {
    const res = await contactPost(new Request("https://vakaygo.com/api/contact", {
      method: "POST",
      headers: { "Content-Type": "application/json", origin: "https://evil.example" },
      body: JSON.stringify(validBody),
    }));
    expect(res.status).toBe(403);
    expect(state.sendEmail).not.toHaveBeenCalled();
  });

  it("silently drops honeypot submissions without spending budget or sending mail", async () => {
    const res = await contactPost(new Request("https://vakaygo.com/api/contact", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...validBody, website: "https://spam.example" }),
    }));
    expect(res.status).toBe(200);
    expect(state.budget).not.toHaveBeenCalled();
    expect(state.sendEmail).not.toHaveBeenCalled();
  });

  it("enforces durable usage budget before sending email", async () => {
    state.budget.mockResolvedValueOnce({ allowed: false, scope: "caller", retryAfter: 3600, durable: true });
    const res = await contactPost(new Request("https://vakaygo.com/api/contact", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(validBody),
    }));
    expect(res.status).toBe(429);
    expect(state.sendEmail).not.toHaveBeenCalled();
  });
});
