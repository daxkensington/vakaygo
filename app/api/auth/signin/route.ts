import { NextResponse } from "next/server";
import { TOTP } from "otpauth";
import { verifyCredentials } from "@/server/auth";
import { sharedRateLimit } from "@/server/shared-rate-limit";
import { logger } from "@/lib/logger";
import { setSessionCookie } from "@/server/admin-auth";

export async function POST(request: Request) {
  try {
    const { email, password, totpCode } = await request.json();

    if (typeof email !== "string" || typeof password !== "string" || !email.trim() || !password) {
      return NextResponse.json({ error: "Email and password are required" }, { status: 400 });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const limit = await sharedRateLimit(`account:${normalizedEmail}`, "auth");
    if (!limit.allowed) {
      return NextResponse.json(
        { error: "Too many sign-in attempts", retryAfter: limit.retryAfter },
        { status: 429, headers: { "Retry-After": String(limit.retryAfter) } },
      );
    }

    const user = await verifyCredentials(normalizedEmail, password);
    if (!user) {
      return NextResponse.json(
        { error: "Invalid credentials, or email not yet verified. Use the email link to verify your account." },
        { status: 401 },
      );
    }

    // A valid TOTP is required before any session is issued.
    if (user.totpEnabled) {
      if (!totpCode) {
        return NextResponse.json({ error: "Two-factor code required", requires2fa: true }, { status: 401 });
      }
      if (!user.totpSecret) {
        return NextResponse.json({ error: "Two-factor is misconfigured for this account" }, { status: 401 });
      }
      const totp = new TOTP({
        issuer: "VakayGo",
        label: user.email,
        algorithm: "SHA1",
        digits: 6,
        period: 30,
        secret: user.totpSecret,
      });
      const delta = totp.validate({ token: String(totpCode), window: 1 });
      if (delta === null) {
        return NextResponse.json({ error: "Invalid two-factor code", requires2fa: true }, { status: 401 });
      }
    }

    await setSessionCookie({
      id: user.id,
      email: user.email,
      name: user.name ?? undefined,
      role: user.role,
      sessionVersion: user.sessionVersion,
    });

    // Never echo the TOTP secret or flag to the client.
    const { totpSecret: _ts, totpEnabled: _te, ...safeUser } = user;
    void _ts;
    void _te;
    return NextResponse.json({ user: safeUser });
  } catch (error) {
    logger.error("Signin error", error);
    return NextResponse.json({ error: "Something went wrong" }, { status: 500 });
  }
}
