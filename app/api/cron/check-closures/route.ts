import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { sql } from "drizzle-orm";
import { logger } from "@/lib/logger";
import { recordValue, textValue } from "@/lib/value-guards";
import { revalidateListing } from "@/lib/revalidate-listing";
import { CLOSURE_NEEDS_REVIEW, closedBusinessAction, closureCheckAllowance, hasOpenTwin, type PlaceSearchResult } from "@/lib/listing-import-guards";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const PARALLEL = 5;
const PLACES = "https://maps.googleapis.com/maps/api/place";
/** The key, quota or billing is the problem, not the listing: stop and try again tomorrow. */
const PROVIDER_REFUSALS = new Set(["OVER_QUERY_LIMIT", "OVER_DAILY_LIMIT", "REQUEST_DENIED"]);
/** Google no longer knows this place ID. Recorded so it cannot block the queue; the listing stays. */
const DEAD_PLACE_IDS = new Set(["NOT_FOUND", "INVALID_REQUEST", "ZERO_RESULTS"]);

type Row = { id: string; title: string; island: string; placeId: string; businessStatus: string | null };

function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  const header = request.headers.get("authorization");
  if (!secret || !header) return false;
  const actual = Buffer.from(header);
  const expected = Buffer.from(`Bearer ${secret}`);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/**
 * GET — Daily cron: ask Google whether listed businesses are still open.
 *
 * The enrich-listings job only visits listings with missing details, so a
 * complete listing was never checked again and closed businesses stayed on the
 * site. This job visits every unclaimed listing, the longest-unchecked first,
 * and stays inside Google's free monthly lookups (see closureCheckAllowance).
 *
 *  - Permanently closed: hidden, unless an open business with the same name is
 *    found, which is recorded as NEEDS_REVIEW and left listed.
 *  - Temporarily closed (many places close for winter): recorded, left listed.
 *  - Claimed listings are never read or changed.
 */
export async function GET(request: Request) {
  if (!authorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const key = process.env.GOOGLE_PLACES_API_KEY;
  if (!key || !process.env.DATABASE_URL) return NextResponse.json({ error: "Closure check is not configured" }, { status: 503 });

  try {
    const db = drizzle(neon(process.env.DATABASE_URL));
    const used = await db.execute<{ used: number }>(sql`
      SELECT count(*)::int AS used FROM listings
      WHERE (type_data->>'businessStatusCheckedAt')::timestamptz >= date_trunc('month', now())
    `);
    const allowance = closureCheckAllowance(Number(used.rows[0]?.used));
    if (allowance === 0) return NextResponse.json({ ok: true, state: "monthly_allowance_used", checked: 0 });

    const due = await db.execute<Row>(sql`
      SELECT l.id, l.title, i.name AS island, l.type_data->>'googlePlaceId' AS "placeId",
        l.type_data->>'businessStatus' AS "businessStatus"
      FROM listings l JOIN islands i ON i.id = l.island_id
      WHERE l.status = 'active'
        AND l.type_data->>'unclaimed' = 'true'
        AND COALESCE(l.type_data->>'googlePlaceId', '') <> ''
        AND NOT EXISTS (SELECT 1 FROM listing_claims c WHERE c.listing_id = l.id)
      ORDER BY (l.type_data->>'businessStatusCheckedAt')::timestamptz ASC NULLS FIRST, l.id
      LIMIT ${allowance}
    `);

    const google = async (path: string, params: Record<string, string>) => {
      const response = await fetch(`${PLACES}/${path}/json?${new URLSearchParams({ ...params, key })}`, { signal: AbortSignal.timeout(15_000) });
      return recordValue(await response.json());
    };
    const record = (id: string, values: Record<string, string>) => db.execute(sql`
      UPDATE listings
      SET type_data = (type_data::jsonb || ${JSON.stringify(values)}::jsonb)::json
      WHERE id = ${id}::uuid AND status = 'active'
    `);

    const result = { checked: 0, paused: 0, needsReview: 0, deadPlaceIds: 0, failed: 0 };
    const queue = [...due.rows];
    let refusal: string | null = null;

    const check = async (row: Row) => {
      const details = await google("details", { place_id: row.placeId, fields: "business_status" });
      const lookup = textValue(details.status) ?? "UNKNOWN";
      if (PROVIDER_REFUSALS.has(lookup)) { refusal = lookup; return; }
      const checkedAt = new Date().toISOString();
      if (DEAD_PLACE_IDS.has(lookup)) {
        await record(row.id, { placeLookupStatus: lookup, placeLookupAt: checkedAt, businessStatusCheckedAt: checkedAt });
        result.deadPlaceIds++;
        return;
      }
      if (lookup !== "OK") { result.failed++; return; }

      const status = textValue(recordValue(details.result).business_status);
      const closure = closedBusinessAction(status, true);
      if (!closure) {
        await record(row.id, { businessStatusCheckedAt: checkedAt, ...(status ? { businessStatus: status } : {}) });
        result.checked++;
        return;
      }

      let review = row.businessStatus === CLOSURE_NEEDS_REVIEW;
      if (!review) {
        const search = await google("textsearch", { query: `${row.title} ${row.island}` });
        const found = textValue(search.status) ?? "UNKNOWN";
        // Without the second look the listing is left alone and asked about again tomorrow.
        if (PROVIDER_REFUSALS.has(found)) { refusal = found; return; }
        if (found !== "OK" && found !== "ZERO_RESULTS") { result.failed++; return; }
        review = hasOpenTwin(row.title, row.placeId, Array.isArray(search.results) ? search.results as PlaceSearchResult[] : []);
      }
      if (review) {
        await record(row.id, { businessStatus: CLOSURE_NEEDS_REVIEW, businessStatusCheckedAt: checkedAt });
        logger.warn("Closure needs review", { listingId: row.id });
        result.needsReview++;
      } else {
        // The claim condition is repeated: the business may have claimed the page since it was read.
        const updated = await db.execute(sql`
          UPDATE listings l
          SET status = 'paused', updated_at = now(),
            type_data = (l.type_data::jsonb || ${JSON.stringify({ businessStatus: status, businessStatusCheckedAt: checkedAt, pausedReason: closure.reason, pausedAt: checkedAt })}::jsonb)::json
          WHERE l.id = ${row.id}::uuid AND l.status = 'active' AND l.type_data->>'unclaimed' = 'true'
            AND NOT EXISTS (SELECT 1 FROM listing_claims c WHERE c.listing_id = l.id)
          RETURNING l.id
        `);
        if (updated.rows.length > 0) {
          await revalidateListing(row.id);
          result.paused++;
        }
      }
      result.checked++;
    };

    await Promise.all(Array.from({ length: PARALLEL }, async () => {
      for (let row = queue.shift(); row && !refusal; row = queue.shift()) {
        try {
          await check(row);
        } catch (error) {
          result.failed++;
          // The request address carries the key, so only the kind of failure is logged.
          logger.error("Closure check failed for a listing", null, { listingId: row.id, errorName: error instanceof Error ? error.name : "unknown" });
        }
      }
    }));

    if (refusal) {
      logger.error("Closure check stopped: Google refused the lookup", null, { refusal, ...result });
      return NextResponse.json({ error: "Google refused the lookup", refusal, ...result }, { status: 502 });
    }
    logger.info("Closure check complete", result);
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    logger.error("Closure check failed", error);
    return NextResponse.json({ error: "Closure check failed" }, { status: 500 });
  }
}
