import { NextResponse } from "next/server";
import { requireAdmin } from "@/server/admin-auth";
import { getOnboardingDashboard } from "@/server/admin-onboarding";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

export async function GET() {
  try {
    const auth = await requireAdmin();
    if (!auth.ok) {
      auth.error.headers.set("Cache-Control", headers["Cache-Control"]);
      return auth.error;
    }
    return NextResponse.json(await getOnboardingDashboard(), { headers });
  } catch {
    logger.error("Unable to load the admin onboarding dashboard");
    return NextResponse.json({ error: "Unable to load onboarding data" }, { status: 500, headers });
  }
}
