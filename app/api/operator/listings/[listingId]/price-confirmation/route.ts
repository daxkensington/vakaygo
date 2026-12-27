import { neon } from "@neondatabase/serverless";
import { NextResponse } from "next/server";
import { requireOperator } from "@/server/admin-auth";
import { assertListingId, onboardingErrorResponse } from "@/server/business-onboarding";
import { revalidateListing } from "@/lib/revalidate-listing";
import { transferCapacitySummary } from "@/server/transfer-capacity";

type Context = { params: Promise<{ listingId: string }> };
const headers = { "Cache-Control": "private, no-store" };

// A staff login cannot confirm another operator's price. Recheck ownership,
// verified email and the session version in the same query as each operation.
const owner = `
 FROM listings l JOIN users u ON u.id=l.operator_id
 WHERE l.id=$1 AND u.id=$2 AND u.session_version=$3
 AND u.role IN ('operator','admin') AND u.email_verified=true`;

export async function GET(_request: Request, context: Context) {
  try {
    const auth = await requireOperator();
    if (!auth.ok) return auth.error;
    const { listingId } = await context.params;
    assertListingId(listingId);
    const db = neon(process.env.DATABASE_URL!);
    const [row] = await db.query(`
      SELECT l.price_amount::text "priceAmount",l.price_currency "priceCurrency",l.price_unit "priceUnit",
        l.price_version AS version, vakaygo_price_overrides(l.id) AS overrides,
        vakaygo_listing_price_current(l.id) AS current,
        ${transferCapacitySummary} AS "transferCapacity",
        EXISTS(SELECT 1 FROM pricing_rules r WHERE r.listing_id=l.id AND r.is_active) AS "hasActivePricingRules",
        (SELECT coalesce(json_agg(h ORDER BY h."confirmedAt" DESC),'[]'::json) FROM (
          SELECT c.confirmed_at "confirmedAt",c.expires_at "expiresAt",c.price_amount::text "priceAmount",
            c.price_unit "priceUnit",c.price_currency "priceCurrency"
          FROM listing_price_confirmations c WHERE c.listing_id=l.id AND c.operator_id=l.operator_id
          ORDER BY c.confirmed_at DESC LIMIT 10
        ) h) AS history
      ${owner}`, [listingId, auth.userId, auth.sessionVersion]);
    if (!row) return NextResponse.json({ error: "Listing not found in your business account" }, { status: 404, headers });
    const latest = row.history[0];
    return NextResponse.json({ ...row, confirmedAt: latest?.confirmedAt ?? null, expiresAt: latest?.expiresAt ?? null }, { headers });
  } catch (error) { return onboardingErrorResponse(error); }
}

export async function POST(request: Request, context: Context) {
  try {
    const auth = await requireOperator();
    if (!auth.ok) return auth.error;
    const { listingId } = await context.params;
    assertListingId(listingId);
    const body = await request.json().catch(() => null);
    const version = body?.version;
    if (typeof version !== "string" || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(version)) {
      return NextResponse.json({ error: "Review your saved price before confirming." }, { status: 400, headers });
    }
    const db = neon(process.env.DATABASE_URL!);
    const [result] = await db.query(`
      SELECT vakaygo_confirm_listing_price(l.id,u.id,$4::uuid) IS NOT NULL AS confirmed
      ${owner}`, [listingId, auth.userId, auth.sessionVersion, version]);
    if (!result) return NextResponse.json({ error: "Listing not found in your business account" }, { status: 404, headers });
    if (!result.confirmed) {
      return NextResponse.json({ error: "Reload and review the current price and unit before confirming." }, { status: 409, headers });
    }
    await revalidateListing(listingId);
    return NextResponse.json({ confirmed: true }, { headers });
  } catch (error) { return onboardingErrorResponse(error); }
}
