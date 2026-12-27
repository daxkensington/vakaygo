import { neon } from "@neondatabase/serverless";
import { isCountryCode } from "@/lib/countries";
import { env } from "@/lib/env";
import { OPERATOR_TERMS_VERSION } from "@/lib/operator-terms";
import { assertListingId, onboardingErrorResponse, requireCurrentOperator } from "@/server/business-onboarding";

type CompanyRow = {
  id: string; title: string; business_legal_name: string | null; business_country: string | null;
  business_address: string | null; representative_name: string | null;
};

// Repeat both ownership checks in the same snapshot on every read, including
// when an operator picks a source that was available earlier in the session.
const companyQuery = `
  WITH owned AS (
    SELECT l.id, l.title, l.status
    FROM listings l
    JOIN listing_onboarding n ON n.listing_id=l.id AND n.operator_id=l.operator_id
    WHERE l.operator_id=$1 AND vakaygo_listing_claim_verified(l.id)
      AND n.suspended_at IS NULL AND n.provider_revoked_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM operator_payout_profiles p
        WHERE p.listing_id=l.id AND p.operator_id=l.operator_id AND p.revoked_at IS NOT NULL)
  )
  SELECT s.id, s.title, n.business_legal_name, n.business_country, n.business_address, n.representative_name
  FROM owned s JOIN listing_onboarding n ON n.listing_id=s.id
  WHERE EXISTS (SELECT 1 FROM owned t WHERE t.id=$2 AND t.status IN ('active','pending_review'))
    AND s.id<>$2 AND s.status='active' AND ($3::uuid IS NULL OR s.id=$3)
    AND n.authority_accepted_at IS NOT NULL AND n.terms_accepted_at IS NOT NULL AND n.terms_version=$4
  ORDER BY s.title, s.id`;

function reusableCompany(row: CompanyRow) {
  const legalName = row.business_legal_name?.trim();
  const country = row.business_country;
  const address = row.business_address?.trim();
  const representativeName = row.representative_name?.trim();
  // Match the field limits on the short setup form. Never truncate a name or address.
  if (!legalName || legalName.length < 2 || legalName.length > 200 || !isCountryCode(country)
    || !address || address.length < 8 || address.length > 1000
    || !representativeName || representativeName.length < 2 || representativeName.length > 200) return null;
  return { legalName, country, address, representativeName };
}

function privateResponse(response: Response) {
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export async function GET(request: Request, context: { params: Promise<{ listingId: string }> }) {
  try {
    const auth = await requireCurrentOperator();
    if (!auth.ok) return privateResponse(auth.error);
    const { listingId } = await context.params;
    const source = new URL(request.url).searchParams.get("source");
    assertListingId(listingId);
    if (source !== null) assertListingId(source);
    const rows = await neon(env.DATABASE_URL).query(companyQuery, [auth.userId, listingId, source, OPERATOR_TERMS_VERSION]) as CompanyRow[];
    if (source === null) {
      const sources = rows.filter(reusableCompany).map(({ id, title }) => ({ id, title }));
      return privateResponse(Response.json({ sources }));
    }
    const business = rows[0] && reusableCompany(rows[0]);
    return privateResponse(business ? Response.json({ business })
      : Response.json({ error: "Company details are unavailable." }, { status: 404 }));
  } catch (error) {
    return privateResponse(onboardingErrorResponse(error));
  }
}
