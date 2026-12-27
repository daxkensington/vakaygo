import { neon } from "@neondatabase/serverless";
import { NextResponse } from "next/server";
import { z } from "zod";
import { revalidateListing } from "@/lib/revalidate-listing";
import { requireOperator } from "@/server/admin-auth";
import { assertListingId, onboardingErrorResponse } from "@/server/business-onboarding";
import {
  lockTransferCapacity, maxPassengers, readTransferCapacity, reviewDays, updateTransferCapacity,
} from "@/server/transfer-capacity";

type Context = { params: Promise<{ listingId: string }> };
const headers = { "Cache-Control": "private, no-store" };
const missing = () => NextResponse.json({ error: "No matching transfer in your verified listings." }, { status: 404, headers });
const conflict = () => NextResponse.json({
  error: "The group size or available dates changed. Review the calendar again before saving.",
}, { status: 409, headers });

const selection = z.strictObject({
  maxGuests: z.number().int().min(2).max(maxPassengers),
  days: z.array(z.strictObject({
    date: z.iso.date().refine(date => !date.startsWith("0000")),
    spots: z.number().int().positive(),
  })).min(1).max(reviewDays),
}).refine(({ days, maxGuests }) =>
  new Set(days.map(day => day.date)).size === days.length && days.every(day => day.spots < maxGuests));

export async function GET(_request: Request, context: Context) {
  try {
    const auth = await requireOperator();
    if (!auth.ok) return auth.error;
    const { listingId } = await context.params;
    assertListingId(listingId);
    const db = neon(process.env.DATABASE_URL!);
    const [preview] = await db.query(readTransferCapacity, [listingId, auth.userId, auth.sessionVersion]);
    return preview ? NextResponse.json(preview, { headers }) : missing();
  } catch (error) { return onboardingErrorResponse(error); }
}

export async function PATCH(request: Request, context: Context) {
  try {
    const auth = await requireOperator();
    if (!auth.ok) return auth.error;
    const { listingId } = await context.params;
    assertListingId(listingId);
    const parsed = selection.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({
      error: "Choose dates from the current passenger capacity review.",
    }, { status: 400, headers });
    const { days, maxGuests } = parsed.data;
    const db = neon(process.env.DATABASE_URL!);
    const owner = [listingId, auth.userId, auth.sessionVersion];
    const [, changed, after] = await db.transaction(tx => [
      tx.query(lockTransferCapacity, owner),
      tx.query(updateTransferCapacity, [...owner, maxGuests, JSON.stringify(days)]),
      tx.query(readTransferCapacity, owner),
    ], { isolationLevel: "ReadCommitted" });
    if (!after.length) return missing();
    if (changed.length !== days.length) return conflict();
    await revalidateListing(listingId);
    return NextResponse.json({ ...after[0], updated: changed.length }, { headers });
  } catch (error) {
    const code = (error as { code?: string } | null)?.code;
    if (code === "40001" || code === "40P01" || code === "55P03") return conflict();
    return onboardingErrorResponse(error);
  }
}
