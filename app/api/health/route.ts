import { NextResponse } from "next/server";
import { neon } from "@neondatabase/serverless";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";
export const maxDuration = 10;

export async function GET() {
  const headers = { "Cache-Control": "no-store" };
  const url = process.env.DATABASE_URL;
  if (!url) {
    return NextResponse.json(
      { status: "degraded", database: "unconfigured", timestamp: new Date().toISOString() },
      { status: 503, headers }
    );
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const sql = neon(url);
    await Promise.race([
      sql`SELECT 1 AS ok`,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("Health DB timeout")), 5000);
      }),
    ]);
    return NextResponse.json(
      { status: "ok", database: "ok", timestamp: new Date().toISOString() },
      { status: 200, headers }
    );
  } catch (error) {
    logger.error("Health check failed", error);
    return NextResponse.json(
      { status: "degraded", database: "error", timestamp: new Date().toISOString() },
      { status: 503, headers }
    );
  } finally {
    if (timer) clearTimeout(timer);
  }
}
