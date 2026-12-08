import { NextResponse, after } from "next/server";
import { requireCurrentOperator, onboardingErrorResponse } from "@/server/business-onboarding";
import { getOperatorPayoutListings, upsertOperatorPayoutProfile } from "@/server/payout-profiles";
import { buildPayoutSubmittedAlert } from "@/lib/ops-stalls";
import { sendOpsAlert } from "@/server/ops-alert";
import { appOrigin } from "@/server/ops-stalls";

export async function GET() {
  const auth = await requireCurrentOperator();
  if (!auth.ok) return auth.error;
  try {
    const listings = await getOperatorPayoutListings(auth.userId);
    return NextResponse.json({ listings });
  } catch (error) {
    return onboardingErrorResponse(error);
  }
}

export async function PUT(request: Request) {
  const auth = await requireCurrentOperator();
  if (!auth.ok) return auth.error;
  try {
    const body = await request.json();
    const updated = await upsertOperatorPayoutProfile(auth.userId, body);
    // A person has to review every payout profile, so they hear about it now
    // rather than at the next daily summary. After the response: the business
    // does not wait on the alert, and an alert failure cannot fail the save.
    const profile = updated?.payoutProfile;
    if (updated && profile) {
      after(async () => {
        const alert = buildPayoutSubmittedAlert({
          listingTitle: updated.listingTitle, islandName: updated.islandName,
          payoutMethod: profile.payoutMethod, payoutCurrency: profile.payoutCurrency,
        }, appOrigin());
        await sendOpsAlert({ key: `payout_submitted:${updated.listingId}`, ...alert, dedupeHours: 1 });
      });
    }
    return NextResponse.json({ listing: updated });
  } catch (error) {
    return onboardingErrorResponse(error);
  }
}
