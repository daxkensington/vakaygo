import { NextResponse } from "next/server";
import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { listings, islands } from "@/drizzle/schema";
import { eq, and, or, asc, sql } from "drizzle-orm";

import { logger } from "@/lib/logger";
import { publicDirectoryListings, publicDestinations } from "@/server/public-listing-eligibility";
import { foldAccents, likeEscape } from "@/lib/search-terms";
import { currentListingBookable, currentListingClaimVerified } from "@/server/listing-bookability-sql";

const ACCENT_FROM = "áàâäãåéèêëíìîïóòôöõøúùûüñç";
const ACCENT_TO = "aaaaaaeeeeiiiioooooouuuunc";

function foldSql(expr: ReturnType<typeof sql>) {
  return sql`translate(lower(coalesce(${expr}, '')), ${ACCENT_FROM}, ${ACCENT_TO})`;
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const q = searchParams.get("q")?.trim();

    if (!q || q.length < 2) {
      return NextResponse.json({ listings: [], islands: [] });
    }

    const db = drizzle(neon(process.env.DATABASE_URL!));
    const folded = foldAccents(q).toLowerCase().slice(0, 100);
    const pattern = `%${likeEscape(folded)}%`;
    const prefixPattern = `${likeEscape(folded)}%`;

    const [listingResults, islandResults] = await Promise.all([
      db
        .select({
          title: listings.title,
          slug: listings.slug,
          island: islands.name,
          islandSlug: islands.slug,
          type: listings.type,
        })
        .from(listings)
        .innerJoin(islands, eq(listings.islandId, islands.id))
        .where(
          and(
            publicDirectoryListings(),
            or(
              sql`${foldSql(sql`${listings.title}`)} LIKE ${pattern}`,
              sql`${foldSql(sql`${listings.headline}`)} LIKE ${pattern}`,
              sql`${foldSql(sql`${listings.parish}`)} LIKE ${pattern}`,
              sql`${foldSql(sql`${islands.name}`)} LIKE ${pattern}`
            )
          )
        )
        .orderBy(
          sql`CASE WHEN ${foldSql(sql`${listings.title}`)} LIKE ${prefixPattern} THEN 0 WHEN ${foldSql(sql`${listings.title}`)} LIKE ${pattern} THEN 1 ELSE 2 END`,
          sql`(${currentListingBookable()}) DESC`,
          sql`(${currentListingClaimVerified()}) DESC`,
          sql`${listings.reviewCount} DESC NULLS LAST`,
          sql`${listings.avgRating} DESC NULLS LAST`,
          asc(listings.id)
        )
        .limit(8),
      db
        .select({
          name: islands.name,
          slug: islands.slug,
        })
        .from(islands)
        .where(
          and(publicDestinations(), sql`${foldSql(sql`${islands.name}`)} LIKE ${pattern}`)
        )
        .orderBy(
          sql`CASE WHEN ${foldSql(sql`${islands.name}`)} LIKE ${prefixPattern} THEN 0 ELSE 1 END`,
          asc(islands.name)
        )
        .limit(4),
    ]);

    return NextResponse.json({
      listings: listingResults.map((r) => ({
        title: r.title,
        slug: r.slug,
        island: r.island,
        islandSlug: r.islandSlug,
        type: r.type,
      })),
      islands: islandResults.map((r) => ({
        name: r.name,
        slug: r.slug,
      })),
    });
  } catch (error) {
    logger.error("Autocomplete error", error);
    return NextResponse.json({ listings: [], islands: [] });
  }
}
