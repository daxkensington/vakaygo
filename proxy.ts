import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { verifyCurrentSessionToken } from "./server/session-validation";
import { sharedRateLimit } from "./server/shared-rate-limit";
import { rateLimit, getEndpointType, getClientIp, type RateLimitResult } from "./lib/rate-limit";
import "./lib/env";
import { isRouteWithin } from "./lib/route-access";
import { canonicalHostRedirect } from "./lib/canonical-host";
import { logger } from "./lib/logger";

/**
 * Security headers applied to every response.
 */
// 'unsafe-inline' remains necessary for Next.js hydration data and JSON-LD.
// Nonces would force dynamic rendering and defeat the ISR/CDN architecture.
// Production does not permit eval; development needs it for React diagnostics.
const SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "X-XSS-Protection": "0",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(self), geolocation=(self)",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains; preload",
  "Content-Security-Policy": [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""} https://vercel.live https://www.googletagmanager.com https://www.google-analytics.com https://*.sentry.io`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    // Listing photos come from many operator-controlled hosts. Active content
    // remains constrained by script/connect/frame directives.
    "img-src 'self' data: blob: https:",
    "font-src 'self' data: https://fonts.gstatic.com",
    "media-src 'self' blob:",
    "connect-src 'self' https://*.vercel-analytics.com https://*.vercel.app https://*.mapbox.com https://api.mapbox.com https://events.mapbox.com https://*.sentry.io https://*.google-analytics.com https://www.googletagmanager.com https://*.analytics.google.com https://stats.g.doubleclick.net",
    "worker-src 'self' blob:",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
    "upgrade-insecure-requests",
  ].join("; "),
};

const PUBLIC_ICAL_PATH = /^\/api\/operator\/listings\/[0-9a-f-]{36}\/ical$/i;

function isSignedWebhookOrCron(pathname: string): boolean {
  return (
    pathname === "/api/payments/webhook" ||
    isRouteWithin(pathname, "/api/webhooks") ||
    isRouteWithin(pathname, "/api/cron") ||
    pathname === "/api/health"
  );
}

function isPublicIcalFeed(pathname: string, method: string, searchParams: URLSearchParams): boolean {
  return (method === "GET" || method === "HEAD") && PUBLIC_ICAL_PATH.test(pathname) && Boolean(searchParams.get("token")?.trim());
}

function applySecurityHeaders(response: NextResponse, pathname: string): NextResponse {
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) response.headers.set(key, value);
  if (isRouteWithin(pathname, "/api/auth")) response.headers.set("Cache-Control", "private, no-store");
  return response;
}

/**
 * Next.js 16 proxy function (replaces middleware).
 * - Rate limits all /api/* routes through the shared database bucket
 * - Adds security headers to every response
 */
export async function proxy(request: NextRequest): Promise<NextResponse> {
  const { pathname } = request.nextUrl;
  const method = request.method;

  const canonicalUrl = canonicalHostRedirect(
    request.headers.get("host") ?? request.nextUrl.host,
    pathname,
    request.nextUrl.search,
    method,
  );
  if (canonicalUrl) return applySecurityHeaders(NextResponse.redirect(canonicalUrl, 308), pathname);

  if (pathname.startsWith("/api") && !isSignedWebhookOrCron(pathname)) {
    const ip = getClientIp(request.headers);
    const endpointType = getEndpointType(pathname, method);
    let result: RateLimitResult;
    try {
      result = await sharedRateLimit(ip, endpointType);
    } catch (error) {
      logger.error("Shared rate limiter unavailable", error);
      if (endpointType === "read" || endpointType === "session") {
        result = rateLimit(ip, endpointType);
      } else {
        const unavailable = NextResponse.json(
          { error: "Request validation is temporarily unavailable", retryAfter: 30 },
          { status: 503, headers: { "Retry-After": "30" } },
        );
        return applySecurityHeaders(unavailable, pathname);
      }
    }

    if (!result.allowed) {
      const limited = NextResponse.json(
        { error: "Too many requests", retryAfter: result.retryAfter },
        { status: 429 },
      );
      limited.headers.set("Retry-After", String(result.retryAfter));
      return applySecurityHeaders(limited, pathname);
    }
  }

  const token = request.cookies.get("session")?.value;
  const session = token ? await verifyCurrentSessionToken(token) : null;
  let requestHeaders: Headers | undefined;
  if (token && !session) {
    if (isRouteWithin(pathname, "/api") && !isRouteWithin(pathname, "/api/auth")) {
      const denied = NextResponse.json({ error: "Session expired. Please sign in again." }, { status: 401 });
      denied.cookies.delete("session");
      return applySecurityHeaders(denied, pathname);
    }
    requestHeaders = new Headers(request.headers);
    const remainingCookies = (requestHeaders.get("cookie") || "").split(";")
      .filter((part) => part.trim().split("=")[0] !== "session").join(";");
    requestHeaders.set("cookie", remainingCookies);
  }

  const needsAdmin = isRouteWithin(pathname, "/api/admin");
  const needsOperator = isRouteWithin(pathname, "/api/operator") && !isPublicIcalFeed(pathname, method, request.nextUrl.searchParams);
  if (needsAdmin || needsOperator) {
    if (!session) return applySecurityHeaders(NextResponse.json({ error: "Unauthorized" }, { status: 401 }), pathname);
    if ((needsAdmin && session.role !== "admin") ||
      (needsOperator && session.role !== "operator" && session.role !== "admin")) {
      return applySecurityHeaders(NextResponse.json({ error: "Forbidden" }, { status: 403 }), pathname);
    }
  }

  const response = requestHeaders ? NextResponse.next({ request: { headers: requestHeaders } }) : NextResponse.next();
  if (token && !session && !isRouteWithin(pathname, "/api/auth")) response.cookies.delete("session");

  return applySecurityHeaders(response, pathname);
}

export const config = {
  matcher: [
    "/api/:path*",
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
