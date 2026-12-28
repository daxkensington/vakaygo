import { NextResponse } from "next/server";
import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { listings, users } from "@/drizzle/schema";
import { eq, and, sql } from "drizzle-orm";
import { z } from "zod";
import { requireOperator } from "@/server/admin-auth";

import { logger } from "@/lib/logger";
import { revalidateListing } from "@/lib/revalidate-listing";
import { isBookablePriceUnit } from "@/lib/listing-price-units";
import { spotsFollowGroupSize } from "@/server/listing-availability";

const POLICIES = ["flexible", "moderate", "strict", "non_refundable"];
/** The price column holds at most 99,999,999.99. */
const MAX_PRICE = 99_999_999.99;
const MAX_GUESTS = 10_000;
// The owner may be correcting a legacy value outside today's input limits.
const capacitySnapshot = z.int32().nullable();
const priceSnapshot = z.strictObject({
  amount: z.number().min(-MAX_PRICE).max(MAX_PRICE).nullable(),
  currency: z.string().max(8).nullable(),
  unit: z.string().max(32).nullable(),
});

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const auth = await requireOperator();
    if (!auth.ok) return auth.error;
    const { slug } = await params;
    const body = await request.json();

    const db = drizzle(neon(process.env.DATABASE_URL!));

    // Verify ownership
    const matches = await db
      .select({ id: listings.id, operatorId: listings.operatorId, status: listings.status, priceUnit: listings.priceUnit })
      .from(listings)
      .where(/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(slug) ? eq(listings.id, slug) : and(eq(listings.slug, slug), auth.role === "admin" ? undefined : eq(listings.operatorId, auth.userId)))
      .limit(2);
    if (matches.length > 1) return NextResponse.json({ error: "Open the exact listing from your dashboard before editing." }, { status: 409 });
    const listing = matches[0];

    if (!listing) {
      return NextResponse.json({ error: "Listing not found" }, { status: 404 });
    }

    const role = auth.role;
    if (listing.operatorId !== auth.userId && role !== "admin") {
      return NextResponse.json({ error: "Not your listing" }, { status: 403 });
    }

    const updateData: Record<string, unknown> = { updatedAt: new Date() };
    if (body.title) updateData.title = body.title;
    for (const field of ["description", "headline", "address", "parish"]) {
      if (Object.prototype.hasOwnProperty.call(body, field)) {
        if (body[field] !== null && typeof body[field] !== "string") return NextResponse.json({ error: `Invalid ${field}` }, { status: 400 });
        updateData[field] = body[field] || null;
      }
    }
    // An emptied price is saved as empty, like the group size: the old one must not stay on sale while the page says it is missing.
    if (body.priceAmount === null) updateData.priceAmount = null;
    else if (body.priceAmount !== undefined) {
      // 0 means "no price yet"; anything else has to be a price a traveler could pay.
      const price = typeof body.priceAmount === "number" || typeof body.priceAmount === "string" ? Number(body.priceAmount) : NaN;
      if (!Number.isFinite(price) || (price !== 0 && (price < 1 || price > MAX_PRICE))) {
        return NextResponse.json({ error: "Enter a price of at least 1 US dollar, using numbers only." }, { status: 400 });
      }
      updateData.priceAmount = String(price);
    }
    if (body.priceUnit) {
      // Only units bookings can use; a legacy unit already on the listing may be saved back unchanged.
      if (typeof body.priceUnit !== "string" || (!isBookablePriceUnit(body.priceUnit) && body.priceUnit !== listing.priceUnit)) {
        return NextResponse.json({ error: "Choose what the price is per from the list." }, { status: 400 });
      }
      updateData.priceUnit = body.priceUnit;
    }
    if (body.typeData) updateData.typeData = body.typeData;
    if (body.status !== undefined) {
      // SECURITY: operators must NOT be able to self-publish past moderation.
      // Constrain the SOURCE state of every operator-initiated transition, not
      // just transitions into "active" — otherwise an operator could two-step
      // a draft live via draft→paused→active. "active"/"paused" (live states)
      // are only reachable from an already-approved (active/paused) listing;
      // unapproved listings may only move between draft/pending_review.
      const requested = body.status;
      if (role !== "admin") {
        // target status -> the source states an operator may transition FROM.
        // The live states (active/paused) require an already-approved source;
        // "rejected" is admin-only (absent here).
        const ALLOWED_SOURCES: Record<string, string[]> = {
          active: ["active", "paused"],
          paused: ["active", "paused"],
          draft: ["draft", "pending_review", "active", "paused", "rejected"],
          pending_review: ["draft", "pending_review", "active", "paused", "rejected"],
        };
        const allowedSources = ALLOWED_SOURCES[requested];
        if (!allowedSources || !allowedSources.includes(listing.status)) {
          return NextResponse.json(
            {
              error:
                "This listing must be approved by VakayGo before it can be published",
            },
            { status: 403 }
          );
        }
      }
      updateData.status = requested;
    }
    if (body.cancellationPolicy !== undefined) {
      if (body.cancellationPolicy !== null && !POLICIES.includes(body.cancellationPolicy)) {
        return NextResponse.json({ error: "Choose a cancellation policy from the list." }, { status: 400 });
      }
      updateData.cancellationPolicy = body.cancellationPolicy;
    }
    if (body.minStay !== undefined) updateData.minStay = body.minStay;
    if (body.maxStay !== undefined) updateData.maxStay = body.maxStay;
    if (body.advanceNotice !== undefined) updateData.advanceNotice = body.advanceNotice;
    if (body.maxGuests !== undefined) {
      if (body.maxGuests !== null && (!Number.isInteger(body.maxGuests) || body.maxGuests < 1 || body.maxGuests > MAX_GUESTS)) {
        return NextResponse.json({ error: "Enter how many guests you can take: a whole number from 1 to 10,000." }, { status: 400 });
      }
      updateData.maxGuests = body.maxGuests;
    }

    // Both forms include the original rate even on edits to unrelated fields.
    // Compare at the write so another tab cannot overwrite a more recent rate.
    let samePrice;
    if ("priceAmount" in updateData || "priceUnit" in updateData) {
      const expected = priceSnapshot.safeParse(body.expectedPrice);
      if (!expected.success) {
        return NextResponse.json({ error: "Reload this page to review the saved price before editing." }, { status: 409 });
      }
      const { amount, currency, unit } = expected.data;
      samePrice = sql<boolean>`${listings.priceAmount} is not distinct from ${amount}::numeric
        and ${listings.priceCurrency} is not distinct from ${currency}::text
        and ${listings.priceUnit} is not distinct from ${unit}::text`;
    }
    // Older clients omit this snapshot. An explicit null means no saved limit.
    let sameCapacity;
    if (body.expectedMaxGuests !== undefined) {
      const expected = capacitySnapshot.safeParse(body.expectedMaxGuests);
      if (!expected.success) {
        return NextResponse.json({ error: "Reload this page to review the saved group size before editing." }, { status: 409 });
      }
      sameCapacity = sql<boolean>`${listings.maxGuests} is not distinct from ${expected.data}::integer`;
    }
    const unchanged = and(
      eq(listings.id, listing.id),
      samePrice,
      sameCapacity,
      role === "admin" ? undefined : eq(listings.operatorId, auth.userId),
      eq(listings.status, listing.status),
      // Recheck the authenticated proof at the write, including admin edits.
      sql<boolean>`exists (select 1 from ${users} where ${users.id}=${auth.userId}::uuid and ${users.sessionVersion}=${auth.sessionVersion} and ${users.role}=${role} and ${users.emailVerified}=true)`,
    );
    const save = db.update(listings).set(updateData).where(unchanged).returning({ id: listings.id });
    // Lock the row before changing calendar capacity so the original rate
    // cannot change between the calendar and listing writes in this batch.
    const [updated] = typeof body.maxGuests === "number"
      ? (await db.batch([
        db.select({ id: listings.id }).from(listings).where(eq(listings.id, listing.id)).for("update"),
        spotsFollowGroupSize(db, listing.id, body.maxGuests, unchanged),
        save,
      ]))[2]
      : await save;
    if (!updated) return NextResponse.json({ error: "This listing or account changed. Reload the page and review the saved price and group size before saving again." }, { status: 409 });
    await revalidateListing(listing.id);

    return NextResponse.json({ success: true });
  } catch (error) {
    logger.error("Update listing error", error);
    return NextResponse.json({ error: "Failed" }, { status: 500 });
  }
}
