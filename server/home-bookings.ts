import { and, asc, eq, isNotNull, sql } from "drizzle-orm";
import { islands, listingOnboarding, listings, media } from "@/drizzle/schema";
import { getImageUrl } from "@/lib/image-utils";
import { logger } from "@/lib/logger";
import { bookingLaunchEnabled } from "@/server/business-onboarding";
import { createDb, type Database } from "@/server/db";
import { paidBookingWindow } from "@/server/listing-bookability-sql";
import { publicDirectoryListings } from "@/server/public-listing-eligibility";

// One trip per destination before repeating a destination. Start from activated
// listings and never substitute directory entries for a short result.
export function homeBookingQuery(db: Database) {
  const priority = sql`${listings.avgRating} DESC NULLS LAST, ${listings.reviewCount} DESC NULLS LAST`;
  return db.select({
    title: listings.title,
    type: listings.type,
    slug: listings.slug,
    destination: islands.name,
    islandSlug: islands.slug,
    price: listings.priceAmount,
    currency: listings.priceCurrency,
    unit: listings.priceUnit,
    image: sql<string | null>`(SELECT ${media.url} FROM ${media}
      WHERE ${media.listingId} = ${listings.id} AND ${media.type} = 'image'
      ORDER BY ${media.isPrimary} DESC NULLS LAST, ${media.sortOrder}, ${media.id} LIMIT 1)`,
  })
    .from(listingOnboarding)
    .innerJoin(listings, eq(listingOnboarding.listingId, listings.id))
    .innerJoin(islands, eq(islands.id, listings.islandId))
    .where(and(
      isNotNull(listingOnboarding.activatedAt),
      publicDirectoryListings(),
      sql`CASE WHEN vakaygo_listing_bookable(${listings.id}) THEN ${paidBookingWindow()} ELSE false END`,
    ))
    .orderBy(
      sql`row_number() OVER (PARTITION BY ${islands.id} ORDER BY ${priority}, ${listings.id})`,
      priority, asc(listings.id),
    )
    .limit(4);
}

export async function homeBookings() {
  try {
    if (!await bookingLaunchEnabled()) return [];
    const rows = await homeBookingQuery(createDb());
    return rows.map(row => ({ ...row, image: getImageUrl(row.image) }));
  } catch {
    logger.warn("Homepage booking options unavailable");
    return [];
  }
}

export type HomeBooking = Awaited<ReturnType<typeof homeBookings>>[number];
