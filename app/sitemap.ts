import type { MetadataRoute } from "next";
import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { islands, listings, blogPosts } from "@/drizzle/schema";
import { eq, and, sql } from "drizzle-orm";
import { publicDirectoryListings, publicDestinations } from "@/server/public-listing-eligibility";
import { getGrenadaExperiences } from "@/server/grenada-experiences";
import { grenadaExperiencePath } from "@/lib/grenada-experience-routes";
import { exploreFacetOwnedByHub } from "@/lib/listing-filters";

const BASE_URL = "https://vakaygo.com";

// Refresh catalogue metadata without requiring a new application deployment.
export const revalidate = 3600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  // Static pages
  const staticPages: MetadataRoute.Sitemap = [
    { url: BASE_URL, changeFrequency: "daily", priority: 1.0 },
    { url: `${BASE_URL}/explore`, changeFrequency: "daily", priority: 0.9 },
    { url: `${BASE_URL}/islands`, changeFrequency: "weekly", priority: 0.8 },
    { url: `${BASE_URL}/about`, changeFrequency: "monthly", priority: 0.7 },
    { url: `${BASE_URL}/services`, changeFrequency: "monthly", priority: 0.7 },
    { url: `${BASE_URL}/for-businesses`, changeFrequency: "monthly", priority: 0.7 },
    { url: `${BASE_URL}/for-businesses/phuket`, changeFrequency: "monthly", priority: 0.6 },
    { url: `${BASE_URL}/for-businesses/southeast-asia`, changeFrequency: "monthly", priority: 0.6 },
    { url: `${BASE_URL}/for-restaurants`, changeFrequency: "monthly", priority: 0.7 },
    { url: `${BASE_URL}/terms`, changeFrequency: "yearly", priority: 0.2 },
    { url: `${BASE_URL}/privacy`, changeFrequency: "yearly", priority: 0.2 },
    // Sign-in and account workflows are omitted from the discovery sitemap.
    { url: `${BASE_URL}/guides`, changeFrequency: "daily", priority: 0.8 },
    { url: `${BASE_URL}/map`, changeFrequency: "weekly", priority: 0.8 },
    { url: `${BASE_URL}/faq`, changeFrequency: "monthly", priority: 0.5 },
    { url: `${BASE_URL}/contact`, changeFrequency: "monthly", priority: 0.5 },
  ];

  // A sitemap is discovery metadata, not a page anyone waits on, so it must not
  // be able to fail a build. Preview deployments carry no DATABASE_URL, and
  // `neon()` throws on an empty connection string during prerender of
  // /sitemap.xml -- which took the whole build down ("Export encountered an
  // error on /sitemap.xml/route, exiting the build") and meant every preview in
  // this project failed. Production has the variable and still emits the full
  // sitemap; without it we serve the static routes rather than nothing.
  if (!process.env.DATABASE_URL) {
    console.warn(
      "[sitemap] No DATABASE_URL — emitting static routes only. " +
        "Expected in preview and local builds; in production this means the " +
        "sitemap is incomplete.",
    );
    return staticPages;
  }

  const db = drizzle(neon(process.env.DATABASE_URL));

  // Island pages
  const allIslands = await db
    .select({ slug: islands.slug, isActive: islands.isActive })
    .from(islands).where(publicDestinations());

  const islandPages: MetadataRoute.Sitemap = allIslands.filter(island => island.isActive).map((island) => ({
    url: `${BASE_URL}/${island.slug}`,

    changeFrequency: "weekly" as const,
    priority: 0.8,
  }));

  // Programmatic SEO pages — things-to-do for all active islands
  const activeIslands = allIslands.filter((i) => i.isActive);
  const grenadaExperiences: MetadataRoute.Sitemap = [];
  if (activeIslands.some(island => island.slug === "grenada")) {
    const directory = await getGrenadaExperiences();
    if (directory.totalCount > 0) {
      grenadaExperiences.push({ url: `${BASE_URL}${grenadaExperiencePath()}`, changeFrequency: "daily", priority: 0.8 });
    }
    for (const topic of directory.topics) {
      if (topic.count > 0) grenadaExperiences.push({ url: `${BASE_URL}${grenadaExperiencePath(topic.slug)}`, changeFrequency: "daily", priority: 0.7 });
    }
  }

  const thingsToDoPages: MetadataRoute.Sitemap = activeIslands.map((island) => ({
    url: `${BASE_URL}/things-to-do-in-${island.slug}`,

    changeFrequency: "weekly" as const,
    priority: 0.8,
  }));

  // Islands with dining listings
  const diningIslands = await db
    .selectDistinct({ slug: islands.slug })
    .from(islands)
    .innerJoin(listings, eq(listings.islandId, islands.id))
    .where(
      and(
        eq(islands.isActive, true),
        eq(listings.type, "dining"),
        publicDirectoryListings()
      )
    );

  const restaurantPages: MetadataRoute.Sitemap = diningIslands.map((island) => ({
    url: `${BASE_URL}/best-restaurants-${island.slug}`,

    changeFrequency: "weekly" as const,
    priority: 0.7,
  }));

  // Islands with stay listings
  const stayIslands = await db
    .selectDistinct({ slug: islands.slug })
    .from(islands)
    .innerJoin(listings, eq(listings.islandId, islands.id))
    .where(
      and(
        eq(islands.isActive, true),
        eq(listings.type, "stay"),
        publicDirectoryListings()
      )
    );

  const hotelPages: MetadataRoute.Sitemap = stayIslands.map((island) => ({
    url: `${BASE_URL}/best-hotels-${island.slug}`,

    changeFrequency: "weekly" as const,
    priority: 0.7,
  }));

  // Listing pages (active only)
  const allListings = await db
    .select({
      slug: listings.slug,
      islandSlug: islands.slug,
      updatedAt: listings.updatedAt,
    })
    .from(listings)
    .innerJoin(islands, eq(listings.islandId, islands.id))
    .where(publicDirectoryListings());

  const listingPages: MetadataRoute.Sitemap = allListings.map((listing) => ({
    url: `${BASE_URL}/${listing.islandSlug}/${listing.slug}`,
    lastModified: listing.updatedAt,
    changeFrequency: "weekly" as const,
    priority: 0.6,
  }));

  // Blog posts (published only) — wrapped in try/catch since table may not exist yet
  let blogPages: MetadataRoute.Sitemap = [];
  try {
    const allBlogPosts = await db
      .select({
        slug: blogPosts.slug,
        updatedAt: blogPosts.updatedAt,
      })
      .from(blogPosts)
      .where(eq(blogPosts.status, "published"));

    blogPages = allBlogPosts.map((post) => ({
      url: `${BASE_URL}/guides/${post.slug}`,
      lastModified: post.updatedAt,
      changeFrequency: "weekly" as const,
      priority: 0.7,
    }));
  } catch {
    // blog_posts table may not exist yet — skip
  }

  // Explore landings: /explore?island=x and /explore?island=x&type=y for
  // every combination that has active listings. These are ISR pages
  // (next.config rewrites them to /explore/f/...) with their own title,
  // description and canonical.
  const facetCounts = await db
    .select({ slug: islands.slug, type: listings.type, n: sql<number>`count(*)::int` })
    .from(listings)
    .innerJoin(islands, eq(listings.islandId, islands.id))
    .where(publicDirectoryListings())
    .groupBy(islands.slug, listings.type);
  // Destination-wide, stay and dining grids defer to /X, /best-hotels-X and
  // /best-restaurants-X (noindex there), so only the other category landings are listed.
  const explorePages: MetadataRoute.Sitemap = facetCounts
    .filter((r) => r.n >= 3 && !exploreFacetOwnedByHub({ island: r.slug, type: r.type }))
    .map((r) => ({
      // Next does not XML-escape <loc>; a raw & would invalidate the whole sitemap.
      url: `${BASE_URL}/explore?island=${r.slug}&amp;type=${r.type}`,
      changeFrequency: "daily" as const,
      priority: 0.6,
    }));


  return [
    ...staticPages,
    ...islandPages,
    ...grenadaExperiences,
    ...explorePages,
    ...thingsToDoPages,
    ...restaurantPages,
    ...hotelPages,
    ...listingPages,
    ...blogPages,
  ];
}
