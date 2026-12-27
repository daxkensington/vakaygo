import { requireAdmin } from "@/server/admin-auth";
import { getRegionalInterest } from "@/server/regional-interest";
import { isRegionalMarket } from "@/lib/regional-registration";
import { logger } from "@/lib/logger";

const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  try {
    const auth = await requireAdmin();
    if (!auth.ok) {
      auth.error.headers.set("Cache-Control", headers["Cache-Control"]);
      return auth.error;
    }
    const params = new URL(request.url).searchParams;
    const market = params.get("market"), after = params.get("after") ?? "0";
    if (!isRegionalMarket(market) || !/^\d{1,10}$/.test(after) || Number(after) > 2147483647) {
      return Response.json({ error: "Invalid destination or page" }, { status: 400, headers });
    }
    return Response.json(await getRegionalInterest(market, Number(after)), { headers });
  } catch {
    logger.error("Could not load regional registrations");
    return Response.json({ error: "Please try again later" }, { status: 503, headers });
  }
}
