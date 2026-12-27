import { requireAdmin } from "@/server/admin-auth";
import { getInquiryOnboarding } from "@/server/inquiry-onboarding";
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
    return Response.json(await getInquiryOnboarding(), { headers });
  } catch {
    logger.error("Unable to load the inquiry dashboard");
    return Response.json({ error: "Unable to load inquiry totals." }, { status: 503, headers });
  }
}
