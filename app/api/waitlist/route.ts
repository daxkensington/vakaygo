import { NextResponse } from "next/server";

import { logger } from "@/lib/logger";

const ALLOWED_TYPES = new Set(["traveler", "operator"]);

function isCrossSite(request: Request): boolean {
  if (request.headers.get("sec-fetch-site") === "cross-site") return true;
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try {
    return origin !== new URL(request.url).origin;
  } catch {
    return true;
  }
}

export async function POST(request: Request) {
  try {
    if (isCrossSite(request)) {
      return NextResponse.json({ error: "Invalid request origin" }, { status: 403 });
    }
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "Name and email are required" }, { status: 400 });
    }
    const { name: rawName, email: rawEmail, type: rawType, businessName: rawBusiness } = body as Record<string, unknown>;

    if (typeof rawEmail !== "string" || typeof rawName !== "string") {
      return NextResponse.json(
        { error: "Name and email are required" },
        { status: 400 }
      );
    }

    const name = rawName.trim();
    const email = rawEmail.trim().toLowerCase();
    const type = typeof rawType === "string" && ALLOWED_TYPES.has(rawType) ? rawType : "traveler";
    const businessName = typeof rawBusiness === "string" ? rawBusiness.trim().slice(0, 200) || null : null;

    if (!name || name.length > 120 || !email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json(
        { error: "Please enter a valid name and email address" },
        { status: 400 }
      );
    }

    if (process.env.DATABASE_URL) {
      const { neon } = await import("@neondatabase/serverless");
      const { drizzle } = await import("drizzle-orm/neon-http");
      const { waitlist } = await import("@/drizzle/schema");

      const sql = neon(process.env.DATABASE_URL);
      const db = drizzle(sql);

      await db
        .insert(waitlist)
        .values({
          name,
          email,
          type,
          businessName,
        })
        .onConflictDoNothing({ target: waitlist.email });
    } else {
      logger.info("Waitlist signup (no DB)", { extra: { type } });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    logger.error("Waitlist error", error);
    return NextResponse.json(
      { error: "Something went wrong" },
      { status: 500 }
    );
  }
}
