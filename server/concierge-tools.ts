import { createDb } from "@/server/db";
import { listings, islands, media, reviews, users } from "@/drizzle/schema";
import { eq, and, sql, gte, lte, ilike, desc, asc } from "drizzle-orm";
import { bookingLaunchEnabled, getListingBookingEligibility } from "@/server/business-onboarding";
import { getImageUrl } from "@/lib/image-utils";
import { publicDirectoryListings } from "@/server/public-listing-eligibility";
import { publicListingTypeData } from "@/lib/listing-public-data";
import { unconfirmedVisitorFacts } from "@/server/concierge-factual-status";
import { stripTemplatedDescription } from "@/lib/listing-seo";

// ─── Types ──────────────────────────────────────────────────────
type SearchParams = {
  type?: string;
  island?: string;
  q?: string;
  minPrice?: number;
  maxPrice?: number;
  minRating?: number;
  limit?: number;
};

type ListingDetailsParams = {
  slug: string;
  island: string;
};

type AvailabilityParams = {
  listingId: string;
  date: string;
};

type IslandInfoParams = {
  island: string;
};

type CompareParams = {
  slugs: string[];
  island: string;
};

// ─── Search Listings ────────────────────────────────────────────
export async function searchListings(params: SearchParams) {
  const db = createDb();
  const limit = Math.min(params.limit || 5, 10);

  const conditions = [publicDirectoryListings()];

  if (params.type) {
    conditions.push(eq(listings.type, params.type as typeof listings.type.enumValues[number]));
  }

  if (params.q) {
    conditions.push(
      sql`(${ilike(listings.title, `%${params.q}%`)} OR ${ilike(listings.description, `%${params.q}%`)})`
    );
  }

  if (params.minPrice !== undefined) {
    conditions.push(gte(listings.priceAmount, String(params.minPrice)));
  }

  if (params.maxPrice !== undefined) {
    conditions.push(lte(listings.priceAmount, String(params.maxPrice)));
  }

  if (params.minRating !== undefined) {
    conditions.push(gte(listings.avgRating, String(params.minRating)));
  }

  // Build a subquery for island filtering
  let islandCondition: ReturnType<typeof eq> | undefined;
  if (params.island) {
    islandCondition = eq(islands.slug, params.island);
  }

  const results = await db
    .select({
      id: listings.id,
      title: listings.title,
      slug: listings.slug,
      type: listings.type,
      headline: listings.headline,
      bookingEligible: await bookingLaunchEnabled() ? sql<boolean>`vakaygo_listing_bookable(${listings.id})` : sql<boolean>`false`,
      priceAmount: listings.priceAmount,
      priceCurrency: listings.priceCurrency,
      priceUnit: listings.priceUnit,
      avgRating: listings.avgRating,
      reviewCount: listings.reviewCount,
      parish: listings.parish,
      isFeatured: listings.isFeatured,
      isInstantBook: listings.isInstantBook,
      islandSlug: islands.slug,
      islandName: islands.name,
    })
    .from(listings)
    .innerJoin(islands, eq(listings.islandId, islands.id))
    .where(
      islandCondition
        ? and(...conditions, islandCondition)
        : and(...conditions)
    )
    .orderBy(desc(listings.isFeatured), desc(listings.avgRating))
    .limit(limit);

  // Fetch primary images for each listing
  const listingIds = results.map((r) => r.id);
  let imageMap: Record<string, string> = {};

  if (listingIds.length > 0) {
    const images = await db
      .select({
        listingId: media.listingId,
        url: media.url,
      })
      .from(media)
      .where(
        and(
          sql`${media.listingId} IN ${listingIds}`,
          eq(media.isPrimary, true)
        )
      );

    // Fallback: get first image for listings without a primary
    const withPrimary = new Set(images.map((i) => i.listingId));
    const missingIds = listingIds.filter((id) => !withPrimary.has(id));

    if (missingIds.length > 0) {
      const fallbackImages = await db
        .select({
          listingId: media.listingId,
          url: media.url,
        })
        .from(media)
        .where(sql`${media.listingId} IN ${missingIds}`)
        .orderBy(asc(media.sortOrder))
        .limit(missingIds.length);

      images.push(...fallbackImages);
    }

    imageMap = Object.fromEntries(images.map((i) => [i.listingId, i.url]));
  }

  return results.map((r) => ({
    title: r.title,
    slug: r.slug,
    island: r.islandSlug,
    islandName: r.islandName,
    type: r.type,
    visitorFacts: unconfirmedVisitorFacts(),
    price: r.bookingEligible === true && r.priceAmount ? parseFloat(r.priceAmount) : null,
    currency: r.priceCurrency || "XCD",
    priceUnit: r.priceUnit,
    rating: r.avgRating ? parseFloat(r.avgRating) : null,
    reviewCount: r.reviewCount || 0,
    parish: r.parish,
    headline: r.headline,
    image: getImageUrl(imageMap[r.id]) || null,
    url: `/${r.islandSlug}/${r.slug}`,
    isFeatured: r.isFeatured,
    bookingEligible: r.bookingEligible === true,
    isInstantBook: r.bookingEligible === true && r.isInstantBook === true,
  }));
}

// ─── Get Listing Details ────────────────────────────────────────
export async function getListingDetails(params: ListingDetailsParams) {
  const db = createDb();

  const results = await db
    .select({
      id: listings.id,
      title: listings.title,
      slug: listings.slug,
      type: listings.type,
      headline: listings.headline,
      description: listings.description,
      address: listings.address,
      parish: listings.parish,
      bookingEligible: await bookingLaunchEnabled() ? sql<boolean>`vakaygo_listing_bookable(${listings.id})` : sql<boolean>`false`,
      priceAmount: listings.priceAmount,
      priceCurrency: listings.priceCurrency,
      priceUnit: listings.priceUnit,
      avgRating: listings.avgRating,
      reviewCount: listings.reviewCount,
      isFeatured: listings.isFeatured,
      isInstantBook: listings.isInstantBook,
      typeData: listings.typeData,
      cancellationPolicy: listings.cancellationPolicy,
      maxGuests: listings.maxGuests,
      islandSlug: islands.slug,
      islandName: islands.name,
      operatorName: users.name,
    })
    .from(listings)
    .innerJoin(islands, eq(listings.islandId, islands.id))
    .innerJoin(users, eq(listings.operatorId, users.id))
    .where(
      and(
        eq(listings.slug, params.slug),
        eq(islands.slug, params.island),
        publicDirectoryListings()
      )
    )
    .limit(1);

  if (results.length === 0) {
    return { error: "Listing not found" };
  }

  const listing = results[0];

  // Get images
  const images = await db
    .select({ url: media.url, alt: media.alt })
    .from(media)
    .where(eq(media.listingId, listing.id))
    .orderBy(asc(media.sortOrder))
    .limit(5);

  // Get recent reviews
  const recentReviews = await db
    .select({
      rating: reviews.rating,
      title: reviews.title,
      comment: reviews.comment,
      createdAt: reviews.createdAt,
    })
    .from(reviews)
    .where(and(eq(reviews.listingId, listing.id), eq(reviews.isPublished, true)))
    .orderBy(desc(reviews.createdAt))
    .limit(3);

  return {
    title: listing.title,
    slug: listing.slug,
    type: listing.type,
    headline: listing.headline,
    description: stripTemplatedDescription(listing.description) || null,
    address: listing.address,
    parish: listing.parish,
    visitorFacts: unconfirmedVisitorFacts(),
    price: listing.bookingEligible === true && listing.priceAmount ? parseFloat(listing.priceAmount) : null,
    currency: listing.priceCurrency || "XCD",
    priceUnit: listing.priceUnit,
    rating: listing.avgRating ? parseFloat(listing.avgRating) : null,
    reviewCount: listing.reviewCount || 0,
    island: listing.islandSlug,
    islandName: listing.islandName,
    operatorName: listing.operatorName,
    isFeatured: listing.isFeatured,
    bookingEligible: listing.bookingEligible === true,
    isInstantBook: listing.bookingEligible === true && listing.isInstantBook === true,
    cancellationPolicy: listing.cancellationPolicy,
    maxGuests: listing.maxGuests,
    typeData: publicListingTypeData(listing.typeData),
    images: images.map((i) => getImageUrl(i.url)).filter(Boolean),
    url: `/${listing.islandSlug}/${listing.slug}`,
    recentReviews: recentReviews.map((r) => ({
      rating: r.rating,
      title: r.title,
      comment: r.comment,
      date: r.createdAt.toISOString().split("T")[0],
    })),
  };
}

// ─── Check Availability ─────────────────────────────────────────
export async function checkAvailability(params: AvailabilityParams) {
  const eligibility = await getListingBookingEligibility(params.listingId);
  if (!eligibility.eligible) return { available: false, bookingEligible: false, visitorFacts: unconfirmedVisitorFacts(), message: "Information only. Bookings and reservation requests are unavailable for this listing." };
  const targetDate = new Date(params.date);
  if (!Number.isFinite(targetDate.getTime())) return { available: false, bookingEligible: false, visitorFacts: unconfirmedVisitorFacts(), message: "A valid date is required." };
  const date = targetDate.toISOString();
  const db = createDb();
  const [result] = await db.select({
    available: sql<boolean>`vakaygo_listing_bookable(${listings.id}) AND vakaygo_booking_dates_available(${listings.id}, ${date}::timestamp, CASE WHEN ${listings.type}='stay' THEN ${date}::timestamp + interval '1 day' ELSE NULL END, 1, NULL)`,
  }).from(listings).where(eq(listings.id, params.listingId)).limit(1);
  const available = result?.available === true;
  return { available, bookingEligible: available, visitorFacts: unconfirmedVisitorFacts(), message: available ? "The operator has published availability for this date. Final availability is checked when booking." : "This date is unavailable or has not been published by the operator." };
}

// ─── Get Island Info ────────────────────────────────────────────
export async function getIslandInfo(params: IslandInfoParams) {
  const db = createDb();

  const islandResults = await db
    .select({
      id: islands.id,
      name: islands.name,
      slug: islands.slug,
      country: islands.country,
      description: islands.description,
      heroImage: islands.heroImage,
      currency: islands.currency,
      timezone: islands.timezone,
    })
    .from(islands)
    .where(and(eq(islands.slug, params.island), eq(islands.isActive, true),
      sql`${islands.name} ~ '[^[:space:]]'`, sql`${islands.slug} ~ '[^[:space:]]'`))
    .limit(1);

  if (islandResults.length === 0) {
    return { error: `Island "${params.island}" not found.` };
  }

  const island = islandResults[0];

  // Count listings by type
  const typeCounts = await db
    .select({
      type: listings.type,
      count: sql<number>`count(*)::int`,
    })
    .from(listings)
    .innerJoin(islands, eq(listings.islandId, islands.id))
    .where(
      and(eq(listings.islandId, island.id), publicDirectoryListings())
    )
    .groupBy(listings.type);

  // Top rated listings
  const topRated = await db
    .select({
      title: listings.title,
      slug: listings.slug,
      type: listings.type,
      avgRating: listings.avgRating,
      reviewCount: listings.reviewCount,
      bookingEligible: await bookingLaunchEnabled() ? sql<boolean>`vakaygo_listing_bookable(${listings.id})` : sql<boolean>`false`,
      priceAmount: listings.priceAmount,
      priceCurrency: listings.priceCurrency,
      priceUnit: listings.priceUnit,
    })
    .from(listings)
    .innerJoin(islands, eq(listings.islandId, islands.id))
    .where(
      and(
        eq(listings.islandId, island.id),
        publicDirectoryListings(),
        gte(listings.reviewCount, 1)
      )
    )
    .orderBy(desc(listings.avgRating))
    .limit(5);

  const totalListings = typeCounts.reduce((sum, t) => sum + t.count, 0);

  return {
    name: island.name,
    slug: island.slug,
    visitorFacts: unconfirmedVisitorFacts(),
    country: island.country,
    description: island.description,
    currency: island.currency,
    timezone: island.timezone,
    heroImage: island.heroImage,
    totalListings,
    listingsByType: Object.fromEntries(
      typeCounts.map((t) => [t.type, t.count])
    ),
    topRated: topRated.map((l) => ({
      title: l.title,
      slug: l.slug,
      type: l.type,
      rating: l.avgRating ? parseFloat(l.avgRating) : null,
      reviewCount: l.reviewCount || 0,
      bookingEligible: l.bookingEligible === true,
      visitorFacts: unconfirmedVisitorFacts(),
      price: l.bookingEligible === true && l.priceAmount ? parseFloat(l.priceAmount) : null,
      currency: l.priceCurrency,
      priceUnit: l.priceUnit,
      url: `/${island.slug}/${l.slug}`,
    })),
  };
}

// ─── Compare Listings ───────────────────────────────────────────
export async function compareListings(params: CompareParams) {
  const db = createDb();

  const slugList = params.slugs.slice(0, 3); // max 3

  const results = await db
    .select({
      title: listings.title,
      slug: listings.slug,
      type: listings.type,
      headline: listings.headline,
      bookingEligible: await bookingLaunchEnabled() ? sql<boolean>`vakaygo_listing_bookable(${listings.id})` : sql<boolean>`false`,
      priceAmount: listings.priceAmount,
      priceCurrency: listings.priceCurrency,
      priceUnit: listings.priceUnit,
      avgRating: listings.avgRating,
      reviewCount: listings.reviewCount,
      parish: listings.parish,
      isFeatured: listings.isFeatured,
      isInstantBook: listings.isInstantBook,
      cancellationPolicy: listings.cancellationPolicy,
      maxGuests: listings.maxGuests,
      typeData: listings.typeData,
      islandSlug: islands.slug,
      islandName: islands.name,
    })
    .from(listings)
    .innerJoin(islands, eq(listings.islandId, islands.id))
    .where(
      and(
        sql`${listings.slug} IN ${slugList}`,
        eq(islands.slug, params.island),
        publicDirectoryListings()
      )
    );

  return results.map((r) => ({
    title: r.title,
    slug: r.slug,
    type: r.type,
    headline: r.headline,
    visitorFacts: unconfirmedVisitorFacts(),
    price: r.bookingEligible === true && r.priceAmount ? parseFloat(r.priceAmount) : null,
    currency: r.priceCurrency || "XCD",
    priceUnit: r.priceUnit,
    rating: r.avgRating ? parseFloat(r.avgRating) : null,
    reviewCount: r.reviewCount || 0,
    parish: r.parish,
    island: r.islandSlug,
    islandName: r.islandName,
    isFeatured: r.isFeatured,
    bookingEligible: r.bookingEligible === true,
    isInstantBook: r.bookingEligible === true && r.isInstantBook === true,
    cancellationPolicy: r.cancellationPolicy,
    maxGuests: r.maxGuests,
    typeData: publicListingTypeData(r.typeData),
    url: `/${r.islandSlug}/${r.slug}`,
  }));
}
