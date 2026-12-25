import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { neon } from "@neondatabase/serverless";
import { put } from "@vercel/blob";
import { logger } from "@/lib/logger";
import { recordValue, textValue } from "@/lib/value-guards";
import { revalidateListing } from "@/lib/revalidate-listing";
import { IMPORT_FIELDS, IMPORTS_PER_MONTH, IMPORTS_PER_RUN, buildImportedListing, isImportType } from "@/lib/listing-import-copy";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const PLACES = "https://maps.googleapis.com/maps/api/place";
const PROVIDER_REFUSALS = new Set(["OVER_QUERY_LIMIT", "OVER_DAILY_LIMIT", "REQUEST_DENIED"]);
const DEAD_PLACE_IDS = new Set(["NOT_FOUND", "INVALID_REQUEST", "ZERO_RESULTS"]);
const MIN_PHOTO_BYTES = 8_000;
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const FLAG = "daily_listing_import_enabled";

/**
 * Takes the next businesses and counts them against the month BEFORE any
 * lookup, so a crash cannot spend more than the allowance. Overlapping runs take
 * different businesses; the most they could overshoot is one run, which the
 * margin under Google's limit covers. A failed business goes behind untried ones.
 */
const RESERVE_SQL = `WITH next AS (
    SELECT c.place_id FROM listing_import_candidates c JOIN islands i ON i.id=c.island_id AND i.is_active=true
     WHERE c.status='waiting' AND (c.attempted_at IS NULL OR c.attempted_at < now()-interval '20 hours')
     ORDER BY (c.attempted_at IS NOT NULL), c.position
     LIMIT (SELECT greatest(0, least($1::int, $2::int - count(*)::int)) FROM listing_import_candidates WHERE attempted_at >= date_trunc('month', now()))
     FOR UPDATE OF c SKIP LOCKED
  ) UPDATE listing_import_candidates c SET attempted_at=now() FROM next n, islands i
     WHERE c.place_id=n.place_id AND i.id=c.island_id
     RETURNING c.place_id AS "placeId", c.island_id AS "islandId", c.type::text AS type, c.position, i.name AS island`;

const LISTED_SQL = `SELECT 1 FROM listings WHERE type_data->>'googlePlaceId'=$1::text OR type_data->>'placeId'=$1::text
  OR (island_id=$2::int AND slug=$3::text) LIMIT 1`;

/** The page, its photo and the queue row change together, so a listing is never public without its photo. */
const PUBLISH_SQL = `WITH added AS (
    INSERT INTO listings(id,operator_id,island_id,type,status,title,slug,headline,description,address,latitude,longitude,parish,avg_rating,review_count,type_data,is_featured,is_instant_book)
    SELECT $1::uuid,u.id,$2::int,$3::listing_type,'active',$4::text,$5::text,$6::text,$7::text,$8::text,$9::numeric,$10::numeric,$11::text,$12::numeric,$13::int,$14::json,false,false
      FROM users u WHERE u.email='unclaimed@vakaygo.com'
    ON CONFLICT DO NOTHING RETURNING id
  ), photo AS (
    INSERT INTO media(listing_id,url,alt,type,sort_order,is_primary) SELECT id,$15::text,$4::text,'image',0,true FROM added
  ) UPDATE listing_import_candidates SET status='added',listing_id=added.id FROM added WHERE place_id=$16::text RETURNING added.id`;

type Candidate = { placeId: string; islandId: number; type: string; position: number; island: string };

function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  const header = request.headers.get("authorization");
  if (!secret || !header) return false;
  const actual = Buffer.from(header);
  const expected = Buffer.from(`Bearer ${secret}`);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/**
 * GET — Daily cron: add a few well-rated businesses from the queue
 * (listing_import_candidates), checking each one is still open first.
 *
 * Stays inside Google's free monthly allowance (see IMPORTS_PER_MONTH). New
 * pages carry no email address, so nothing is sent to the businesses.
 *
 * Kill switch: feature flag `daily_listing_import_enabled` set to off
 * (/admin/feature-flags). On when the flag does not exist.
 */
export async function GET(request: Request) {
  if (!authorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const key = process.env.GOOGLE_PLACES_API_KEY;
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!key || !token || !process.env.DATABASE_URL) return NextResponse.json({ error: "Listing import is not configured" }, { status: 503 });

  const result = { taken: 0, added: 0, skipped: 0, failed: 0 };
  try {
    const db = neon(process.env.DATABASE_URL);
    const [flag] = await db.query("SELECT enabled FROM feature_flags WHERE key=$1", [FLAG]);
    if (flag?.enabled === false) return NextResponse.json({ ok: true, state: "off", ...result });

    const candidates = (await db.query(RESERVE_SQL, [IMPORTS_PER_RUN, IMPORTS_PER_MONTH]) as Candidate[]).sort((a, b) => a.position - b.position);
    result.taken = candidates.length;
    if (candidates.length === 0) return NextResponse.json({ ok: true, state: "nothing_due", ...result });

    const skip = async (candidate: Candidate, reason: string) => {
      await db.query("UPDATE listing_import_candidates SET status='skipped',skip_reason=$2 WHERE place_id=$1", [candidate.placeId, reason]);
      result.skipped++;
    };

    for (const candidate of candidates) {
      try {
        if (!isImportType(candidate.type)) { await skip(candidate, "type"); continue; }
        // Asked before the lookup, so a business listed since the queue was built costs nothing.
        if ((await db.query(LISTED_SQL, [candidate.placeId, candidate.islandId, ""])).length > 0) { await skip(candidate, "already_listed"); continue; }

        const response = await fetch(`${PLACES}/details/json?${new URLSearchParams({ place_id: candidate.placeId, language: "en", fields: IMPORT_FIELDS, key })}`, { signal: AbortSignal.timeout(15_000) });
        const details = recordValue(await response.json());
        const status = textValue(details.status) ?? "UNKNOWN";
        if (PROVIDER_REFUSALS.has(status)) {
          logger.error("Listing import stopped: Google refused the lookup", null, { status, ...result });
          return NextResponse.json({ error: "Google refused the lookup", status, ...result }, { status: 502 });
        }
        if (DEAD_PLACE_IDS.has(status)) { await skip(candidate, "dead_place_id"); continue; }
        if (status !== "OK") { result.failed++; continue; }

        const built = buildImportedListing({ type: candidate.type, placeId: candidate.placeId, island: candidate.island, result: details.result, now: new Date() });
        if ("skip" in built) { await skip(candidate, built.skip); continue; }
        const { listing } = built;
        if ((await db.query(LISTED_SQL, [candidate.placeId, candidate.islandId, listing.slug])).length > 0) { await skip(candidate, "already_listed"); continue; }

        const photo = await fetch(`${PLACES}/photo?${new URLSearchParams({ maxwidth: "1200", photo_reference: listing.photoReference, key })}`, { signal: AbortSignal.timeout(20_000) });
        const contentType = photo.headers.get("content-type") ?? "";
        if (!photo.ok || !contentType.startsWith("image/")) { result.failed++; continue; }
        const bytes = Buffer.from(await photo.arrayBuffer());
        if (bytes.length < MIN_PHOTO_BYTES || bytes.length > MAX_PHOTO_BYTES) { await skip(candidate, "no_photo"); continue; }

        const id = crypto.randomUUID();
        const extension = contentType.includes("png") ? "png" : contentType.includes("webp") ? "webp" : "jpg";
        const blob = await put(`places/${id}-0.${extension}`, bytes, { access: "public", contentType, addRandomSuffix: false, token });
        const published = await db.query(PUBLISH_SQL, [
          id, candidate.islandId, candidate.type, listing.title, listing.slug, listing.headline, listing.description, listing.address,
          listing.latitude, listing.longitude, listing.parish, listing.avgRating, listing.reviewCount, JSON.stringify(listing.typeData), blob.url, candidate.placeId,
        ]);
        if (published.length === 0) { result.failed++; continue; }
        await revalidateListing(id);
        result.added++;
      } catch (error) {
        result.failed++;
        // The request address carries the key, so only the kind of failure is logged.
        logger.error("Listing import failed for one business", null, { placeId: candidate.placeId, errorName: error instanceof Error ? error.name : "unknown" });
      }
    }
    logger.info("Listing import complete", result);
    if (result.added === 0 && result.failed > 0) {
      logger.error("Listing import added nothing", null, result);
      return NextResponse.json({ error: "Nothing could be added", ...result }, { status: 502 });
    }
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    logger.error("Listing import failed", error);
    return NextResponse.json({ error: "Listing import failed", ...result }, { status: 500 });
  }
}
