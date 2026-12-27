import { NextResponse } from "next/server";
import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { bookings, listings, users, islands, promoCodes, promoCodeUses, availability, pricingRules } from "@/drizzle/schema";
import { eq, and, sql } from "drizzle-orm";
import { calculateBookingPrice } from "@/lib/pricing";
import { calculateTransferUnitPrice, TRANSFER_VEHICLE_TYPES, type TransferVehicleType } from "@/lib/transfer-pricing";
import { bookingSubtotal } from "@/lib/booking-quantity";
import { shouldRequestBooking } from "@/lib/booking-request";
import { toWallClockDate } from "@/lib/booking-time";
import { verifyCurrentSessionToken } from "@/server/session-validation";
import { cookies } from "next/headers";

import { bookingInputError, isDemoListing, localBookingNow } from "@/lib/booking-validation";
import { logger } from "@/lib/logger";
import { getListingBookingEligibility } from "@/server/business-onboarding";
import { bookingPaymentEligible } from "@/lib/booking-payment-eligibility";

function getDb() {
  return drizzle(neon(process.env.DATABASE_URL!));
}

function generateBookingNumber(): string {
  const prefix = "VG";
  const timestamp = Date.now().toString(36).toUpperCase();
  const random = Math.random().toString(36).substring(2, 6).toUpperCase();
  return `${prefix}-${timestamp}-${random}`;
}

export async function POST(request: Request) {
  try {
    // Verify auth
    const cookieStore = await cookies();
    const token = cookieStore.get("session")?.value;
    if (!token) {
      return NextResponse.json({ error: "Please sign in to book" }, { status: 401 });
    }

    const currentSession = await verifyCurrentSessionToken(token);
    if (!currentSession) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const payload = { ...currentSession, id: currentSession.userId };
    const travelerId = payload.id as string;

    const body = await request.json();
    if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid booking" }, { status: 400 });
    const inputError = bookingInputError(body);
    if (inputError) return NextResponse.json({ error: inputError }, { status: 400 });
    const {
      listingId,
      startDate,
      endDate,
      guestCount = 1,
      guestNotes,
      includeInsurance = false,
      paymentMethod = "card",
      promoCode,
      vehicleType = "sedan",
      roundTrip = false,
      reservationType,
    } = body;

    if (!listingId || !startDate || typeof startDate !== "string") {
      return NextResponse.json({ error: "Listing and date are required" }, { status: 400 });
    }

    // Widgets send wall-clock times ("2026-11-17T12:00:00") with no zone.
    // Pin them to UTC so the stored digits are the digits the traveler typed.
    const start = toWallClockDate(startDate);
    const end = endDate && typeof endDate === "string" ? toWallClockDate(endDate) : null;
    if (isNaN(start.getTime()) || (end && isNaN(end.getTime()))) {
      return NextResponse.json({ error: "Invalid date" }, { status: 400 });
    }

    const db = getDb();

    // Get listing details (+ the operator + island in one round trip)
    const [listing] = await db
      .select({
        id: listings.id,
        status: listings.status,
        timezone: islands.timezone,
        slug: listings.slug,
        operatorId: listings.operatorId,
        priceAmount: listings.priceAmount,
        priceCurrency: listings.priceCurrency,
        priceUnit: listings.priceUnit,
        type: listings.type,
        title: listings.title,
        typeData: listings.typeData,
        minStay: listings.minStay,
        maxStay: listings.maxStay,
        advanceNotice: listings.advanceNotice,
        maxGuests: listings.maxGuests,
        islandName: islands.name,
        islandSlug: islands.slug,
        operatorEmail: users.email,
        operatorName: users.name,
        operatorBusinessName: users.businessName,
      })
      .from(listings)
      .innerJoin(islands, eq(listings.islandId, islands.id))
      .innerJoin(users, eq(listings.operatorId, users.id))
      .where(eq(listings.id, listingId))
      .limit(1);

    if (!listing) {
      return NextResponse.json({ error: "Listing not found" }, { status: 404 });
    }

    if (listing.status !== "active" || isDemoListing(listing.operatorId, listing.typeData)) {
      return NextResponse.json({ error: "This listing is not available for booking" }, { status: 409 });
    }
    const eligibility = await getListingBookingEligibility(listing.id, { refreshProvider: true });
    if (eligibility.reason === "price_unconfirmed") {
      return NextResponse.json({ error: "Ask the business for its current price. No reservation or payment was made.", code: "PRICE_UNCONFIRMED" }, { status: 409 });
    }
    if (!eligibility.eligible || eligibility.operatorId !== listing.operatorId) {
      return NextResponse.json({ error: "This business is not accepting bookings on VakayGo yet.", code: "BOOKING_UNAVAILABLE" }, { status: 409 });
    }
    const localNow = localBookingNow(listing.timezone);
    const dateOnly = startDate.length === 10;
    if ((dateOnly ? start.toISOString().slice(0, 10) < localNow.toISOString().slice(0, 10) : start <= localNow) || (end && end <= start) || (listing.type === "stay" && !end)) {
      return NextResponse.json({ error: "Choose future dates and a checkout after check-in" }, { status: 400 });
    }

    // Enforce booking rules
    if (listing.maxGuests && guestCount > listing.maxGuests) {
      return NextResponse.json(
        { error: `Maximum ${listing.maxGuests} guests allowed for this listing` },
        { status: 400 }
      );
    }

    if (listing.type === "transfer" && guestCount > TRANSFER_VEHICLE_TYPES[vehicleType as TransferVehicleType].maxPassengers) {
      return NextResponse.json(
        { error: `This car takes up to ${TRANSFER_VEHICLE_TYPES[vehicleType as TransferVehicleType].maxPassengers} passengers. Choose a larger one.` },
        { status: 400 }
      );
    }

    if (listing.advanceNotice && listing.advanceNotice > 0) {
      const now = localNow;
      const hoursUntilStart = (start.getTime() - now.getTime()) / (1000 * 60 * 60);
      if (hoursUntilStart < listing.advanceNotice) {
        return NextResponse.json(
          { error: `This listing requires at least ${listing.advanceNotice} hours advance notice` },
          { status: 400 }
        );
      }
    }

    if (listing.type === "stay" && end) {
      const nights = Math.ceil((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));

      if (listing.minStay && nights < listing.minStay) {
        return NextResponse.json(
          { error: `Minimum stay is ${listing.minStay} night${listing.minStay > 1 ? "s" : ""}` },
          { status: 400 }
        );
      }

      if (listing.maxStay && nights > listing.maxStay) {
        return NextResponse.json(
          { error: `Maximum stay is ${listing.maxStay} night${listing.maxStay > 1 ? "s" : ""}` },
          { status: 400 }
        );
      }
    }

    // Only verified, fully onboarded businesses can receive requests. A calendar
    // price override prices the dates it is set on (the widget shows the same
    // price); overrides on other dates do not matter. Pricing rules still need
    // the business's approval.
    const startDay = start.toISOString().slice(0, 10);
    const endDay = (end ?? start).toISOString().slice(0, 10);
    const [overrideRows, rules] = await Promise.all([
      db.select({ day: sql<string>`to_char(${availability.date}, 'YYYY-MM-DD')`, price: availability.priceOverride })
        .from(availability)
        .where(and(
          eq(availability.listingId, listing.id),
          sql`${availability.priceOverride} is not null`,
          sql`${availability.date}::date >= ${startDay}::date`,
          sql`${availability.date}::date <= ${endDay}::date`,
        )),
      db.select({ id: pricingRules.id }).from(pricingRules).where(and(eq(pricingRules.listingId, listing.id), eq(pricingRules.isActive, true))).limit(1),
    ]);
    const isRequest = listing.type === "dining" && reservationType === "table" || rules.length > 0 || shouldRequestBooking({
      typeData: listing.typeData,
      operatorEmail: listing.operatorEmail,
      priceAmount: listing.priceAmount,
    });

    const basePricePerUnit = parseFloat(listing.priceAmount || "0");
    const transferMultiplier = listing.type === "transfer" ? calculateTransferUnitPrice(1, vehicleType, roundTrip) : 1;
    const pricePerUnit = listing.type === "transfer"
      ? calculateTransferUnitPrice(basePricePerUnit, vehicleType, roundTrip)
      : basePricePerUnit;

    const priced = bookingSubtotal({
      type: listing.type,
      priceUnit: listing.priceUnit,
      basePrice: pricePerUnit,
      guestCount,
      startDate: startDay,
      endDate: end ? endDay : null,
      // Several rows on one date: the lowest override wins (as in the trigger).
      overrides: overrideRows.reduce<Record<string, number>>((map, row) => {
        const price = Number(row.price);
        if (Number.isFinite(price) && price > 0 && (!(row.day in map) || price < map[row.day])) map[row.day] = price;
        return map;
      }, {}),
      multiplier: transferMultiplier,
    });
    const quantity = priced.quantity;

    const pricing = calculateBookingPrice({
      pricePerUnit: isRequest ? 0 : priced.unitPrice,
      subtotal: isRequest ? 0 : priced.subtotal,
      quantity,
      listingType: listing.type,
      currency: listing.priceCurrency || "USD",
      includeInsurance,
    });

    // Promo code validation and discount calculation
    let discountAmount = 0;
    let promoCodeId: string | null = null;

    if (promoCode && !isRequest) {
      const [promo] = await db
        .select()
        .from(promoCodes)
        .where(eq(promoCodes.code, promoCode.toUpperCase().trim()))
        .limit(1);

      if (promo && promo.isActive) {
        const now = new Date();
        const withinDates = now >= promo.validFrom && now <= promo.validUntil;
        const notExhausted = promo.maxUses === null || (promo.currentUses || 0) < promo.maxUses;

        // Check per-user limit
        let userCanUse = true;
        if (promo.maxUsesPerUser) {
          const [userUsage] = await db
            .select({ count: sql<number>`count(*)::int` })
            .from(promoCodeUses)
            .where(
              and(
                eq(promoCodeUses.promoCodeId, promo.id),
                eq(promoCodeUses.userId, travelerId)
              )
            );
          if (userUsage && userUsage.count >= promo.maxUsesPerUser) {
            userCanUse = false;
          }
        }

        // Check applicable types
        let typeMatches = true;
        if (promo.applicableTypes && promo.applicableTypes.length > 0) {
          typeMatches = promo.applicableTypes.includes(listing.type);
        }

        // Check min order
        let meetsMinimum = true;
        if (promo.minOrderAmount) {
          meetsMinimum = pricing.total >= parseFloat(promo.minOrderAmount);
        }

        if (withinDates && notExhausted && userCanUse && typeMatches && meetsMinimum) {
          promoCodeId = promo.id;

          if (promo.discountType === "percentage") {
            discountAmount = Math.round(pricing.total * parseFloat(promo.discountValue) / 100 * 100) / 100;
          } else {
            discountAmount = parseFloat(promo.discountValue);
          }

          // Cap at max discount if set
          if (promo.maxDiscountAmount) {
            discountAmount = Math.min(discountAmount, parseFloat(promo.maxDiscountAmount));
          }

          // Never discount more than the total
          discountAmount = Math.min(discountAmount, pricing.total);
        }
      }
    }

    const finalTotal = Math.max(0, pricing.total - discountAmount);

    // Create booking
    const [booking] = await db
      .insert(bookings)
      .values({
        bookingNumber: generateBookingNumber(),
        travelerId,
        listingId: listing.id,
        operatorId: listing.operatorId,
        status: isRequest ? "requested" : "pending",
        startDate: start,
        endDate: end,
        guestCount,
        subtotal: pricing.subtotal.toFixed(2),
        serviceFee: pricing.serviceFee.toFixed(2),
        totalAmount: finalTotal.toFixed(2),
        currency: pricing.currency,
        paymentMethod: isRequest ? "none" : paymentMethod,
        guestNotes,
        promoCodeId,
        discountAmount: discountAmount.toFixed(2),
        transferVehicleType: listing.type === "transfer" ? vehicleType : null,
        transferRoundTrip: listing.type === "transfer" ? roundTrip : null,
      })
      .returning({
        id: bookings.id,
        bookingNumber: bookings.bookingNumber,
        status: bookings.status,
        totalAmount: bookings.totalAmount,
      });

    // Promo use and notifications are queued atomically by the insert trigger.

    return NextResponse.json({
      booking,
      // A request is sent only to a verified, fully onboarded business.
      mode: isRequest ? "request" : "booking",
      pricing: { ...pricing, discountAmount, finalTotal },
      listing: { title: listing.title, type: listing.type },
    });
  } catch (error) {
    const dbError = error as { cause?: { message?: string }; message?: string };
    const detail = dbError.cause?.message || dbError.message || "";
    if (/VG_BOOKING:/.test(detail)) return NextResponse.json({ error: detail.split("VG_BOOKING:")[1].trim() }, { status: 409 });
    logger.error("Booking error", error);
    return NextResponse.json({ error: "Failed to create booking" }, { status: 500 });
  }
}

export async function GET(request: Request) {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get("session")?.value;
    if (!token) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const currentSession = await verifyCurrentSessionToken(token);
    if (!currentSession) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const payload = { ...currentSession, id: currentSession.userId };
    const userId = payload.id as string;
    const role = payload.role as string;

    const { searchParams } = new URL(request.url);
    const view = searchParams.get("view") || "traveler";

    const db = getDb();

    const results = await db
      .select({
        id: bookings.id,
        listingId: bookings.listingId,
        operatorId: bookings.operatorId,
        bookingNumber: bookings.bookingNumber,
        status: bookings.status,
        startDate: bookings.startDate,
        endDate: bookings.endDate,
        guestCount: bookings.guestCount,
        subtotal: bookings.subtotal,
        serviceFee: bookings.serviceFee,
        totalAmount: bookings.totalAmount,
        currency: bookings.currency,
        paymentMethod: bookings.paymentMethod,
        guestNotes: bookings.guestNotes,
        createdAt: bookings.createdAt,
        listingTitle: listings.title,
        listingType: listings.type,
        listingSlug: listings.slug,
        islandSlug: islands.slug,
        paidAt: bookings.paidAt,
        priceCurrent: sql<boolean>`vakaygo_booking_price_current(${bookings.id})`,
        datesAvailable: sql<boolean>`vakaygo_booking_dates_available(${bookings.listingId},${bookings.startDate},${bookings.endDate},${bookings.guestCount},${bookings.id})`,
        checkoutSessionId: bookings.checkoutSessionId,
        checkoutExpiresAt: bookings.checkoutExpiresAt,
        checkoutStripeAccountId: bookings.checkoutStripeAccountId,
        paymentMode: bookings.paymentMode,
        cancellationRequestedAt: bookings.cancellationRequestedAt,
        cancellationPolicy: sql<string>`coalesce(${bookings.cancellationPolicySnapshot}, ${listings.cancellationPolicy}, 'moderate')`,
        listingTimezone: islands.timezone,
      })
      .from(bookings)
      .innerJoin(listings, eq(bookings.listingId, listings.id))
      .innerJoin(islands, eq(listings.islandId, islands.id))
      .where(
        view === "operator" && role === "operator"
          ? eq(bookings.operatorId, userId)
          : eq(bookings.travelerId, userId)
      )
      .orderBy(bookings.createdAt);

    const eligibleListings = new Map(await Promise.all(
      [...new Set(results.map(row => row.listingId))].map(async listingId =>
        [listingId, await getListingBookingEligibility(listingId)] as const)
    ));
    return NextResponse.json({ bookings: results.map(row => {
      const eligibility = eligibleListings.get(row.listingId);
      const bookingEligible = !!eligibility?.eligible && eligibility.operatorId === row.operatorId;
      return { ...row, bookingEligible, paymentEligible: !!eligibility && bookingPaymentEligible(row, eligibility) };
    }) });
  } catch (error) {
    logger.error("Get bookings error", error);
    return NextResponse.json({ error: "Failed to fetch bookings" }, { status: 500 });
  }
}
