import { and, asc, eq, isNotNull, sql } from "drizzle-orm";
import { islands, listingOnboarding, listings } from "@/drizzle/schema";
import { bookingLaunchEnabled } from "@/server/business-onboarding";
import { createDb, type Database } from "@/server/db";
import { publicDirectoryListings } from "@/server/public-listing-eligibility";

// Start with activated supply as Explore does. Never fill spare slots with
// directory-only listings or inventory from a different destination.
export function destinationBookingQuery(db: Database, islandId: number) {
  return db
    .select({
      title: listings.title,
      slug: listings.slug,
      islandSlug: islands.slug,
    })
    .from(listingOnboarding)
    .innerJoin(listings, eq(listingOnboarding.listingId, listings.id))
    .innerJoin(islands, eq(listings.islandId, islands.id))
    .where(and(
      eq(listings.islandId, islandId),
      isNotNull(listingOnboarding.activatedAt),
      publicDirectoryListings(),
      sql`vakaygo_listing_bookable(${listings.id})`,
    ))
    .orderBy(
      sql`${listings.avgRating} DESC NULLS LAST`,
      sql`${listings.reviewCount} DESC NULLS LAST`,
      asc(listings.id),
    )
    .limit(3);
}

export async function getDestinationBookingOptions(islandId: number) {
  if (!(await bookingLaunchEnabled())) return [];
  return destinationBookingQuery(createDb(), islandId);
}
