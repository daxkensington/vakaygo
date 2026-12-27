import { NextResponse } from "next/server";
import { requireAdmin } from "@/server/admin-auth";
import { logger } from "@/lib/logger";
import { phuketInterest } from "@/server/phuket-interest";

const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  try {
    const auth = await requireAdmin();
    if (!auth.ok) {
      auth.error.headers.set("Cache-Control", headers["Cache-Control"]);
      return auth.error;
    }
    const after = new URL(request.url).searchParams.get("after") ?? "0";
    if (!/^\d{1,10}$/.test(after) || Number(after) > 2147483647) {
      return NextResponse.json({ error: "Invalid page" }, { status: 400, headers });
    }
    return NextResponse.json(await phuketInterest(Number(after)), { headers });
  } catch {
    logger.error("Could not load Phuket requests");
    return NextResponse.json({ error: "Please try again later" }, { status: 503, headers });
  }
}
