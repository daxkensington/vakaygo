import { sql } from "drizzle-orm";
import { listingOnboarding, listings } from "@/drizzle/schema";
import { DEMO_OPERATOR_ID } from "@/lib/booking-validation";
import { TRANSFER_VEHICLE_TYPES } from "@/lib/transfer-pricing";

/** Skip expensive readiness checks only when their necessary activation is absent. */
export function currentListingBookable() {
  return sql<boolean>`CASE WHEN EXISTS (
    SELECT 1 FROM ${listingOnboarding}
    WHERE ${listingOnboarding.listingId} = ${listings.id}
      AND ${listingOnboarding.activatedAt} IS NOT NULL
  ) THEN vakaygo_listing_bookable(${listings.id}) ELSE false END`;
}

const maxPassengers = Math.max(...Object.values(TRANSFER_VEHICLE_TYPES).map(vehicle => vehicle.maxPassengers));

/**
 * A chosen local date, or a start in the next 30 local calendar days including
 * today. Stays need every minimum night. Transfers and dining offer a time
 * picker, while the other widgets submit the date alone (midnight for notice).
 * The indexed calendar narrows the candidates before the booking function
 * accounts for capacity already held by other travelers.
 */
export function listingHasAvailability(guests = 1, date?: string) {
  const localNow = sql`(now() AT TIME ZONE coalesce(nullif(destination.timezone, ''), 'America/Puerto_Rico'))`;
  const window = date
    ? sql`slot.date >= ${date}::date AND slot.date < ${date}::date + 1`
    : sql`slot.date >= ${localNow}::date AND slot.date < ${localNow}::date + 30`;
  const nights = sql`coalesce(${listings.minStay}, 1)`;
  // The last dining-reservation slot is 21:00. Transfers accept any minute.
  const lastTime = sql`CASE WHEN ${listings.type} = 'dining' THEN time '21:00' ELSE time '23:59' END`;
  return sql<boolean>`(
    ${listings.maxGuests} >= ${guests}
    AND (${listings.type} <> 'transfer' OR ${guests}::int <= ${maxPassengers}::int)
    AND (${listings.type} <> 'stay' OR ${nights} BETWEEN 1 AND 366)
    AND EXISTS (
      SELECT 1 FROM islands destination CROSS JOIN availability slot
      WHERE destination.id = ${listings.islandId} AND destination.is_active
        AND slot.listing_id = ${listings.id}
        AND ${window}
        AND slot.is_blocked = false AND slot.spots > 0
        AND slot.date::date >= ${localNow}::date
        AND CASE WHEN ${listings.type} IN ('transfer', 'dining') THEN
          slot.date::date + ${lastTime} > ${localNow} + coalesce(${listings.advanceNotice}, 0) * interval '1 hour'
        ELSE coalesce(${listings.advanceNotice}, 0) = 0
          OR slot.date::date >= ${localNow} + ${listings.advanceNotice} * interval '1 hour' END
        AND vakaygo_booking_dates_available(${listings.id}, slot.date::date::timestamp,
          CASE WHEN ${listings.type} = 'stay' THEN slot.date::date::timestamp + least(${nights}, 366) * interval '1 day' ELSE NULL END,
          ${guests}, NULL)
    )
  )`;
}

/** Mirror the paid path in /api/bookings. Table and custom price requests have no checkout. */
export function supportsPaidBooking() {
  return sql<boolean>`(
    ${listings.type} IN ('stay','tour','event','transport','guide','excursion','transfer','vip','spa')
    AND ${listings.priceAmount} > 0 AND ${listings.priceAmount}::text NOT IN ('NaN','Infinity')
    AND ${listings.operatorId} <> ${DEMO_OPERATOR_ID}
    AND coalesce(${listings.typeData}->>'demo','false') <> 'true'
    AND coalesce(${listings.typeData}->>'unclaimed','false') <> 'true'
    AND EXISTS (SELECT 1 FROM users owner_account WHERE owner_account.id = ${listings.operatorId}
      AND owner_account.email NOT ILIKE '%unclaimed%')
    AND NOT EXISTS (SELECT 1 FROM pricing_rules rule WHERE rule.listing_id = ${listings.id} AND rule.is_active)
  )`;
}

/** Extra discovery check only. Always guard it with launch and currentListingBookable() first. */
export function paidBookingWindow(guests = 1) {
  return sql<boolean>`(${supportsPaidBooking()} AND ${listingHasAvailability(guests)})`;
}

/**
 * Ownership verified through an approved claim. Only listings with an
 * onboarding row can be verified, so the full check runs for those few
 * rows instead of the whole directory.
 */
export function currentListingClaimVerified() {
  return sql<boolean>`CASE WHEN EXISTS (
    SELECT 1 FROM ${listingOnboarding}
    WHERE ${listingOnboarding.listingId} = ${listings.id}
  ) THEN vakaygo_listing_claim_verified(${listings.id}) ELSE false END`;
}
