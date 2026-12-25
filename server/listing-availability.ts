import { neon } from "@neondatabase/serverless";
import { and, eq, gte, sql as sqlText, type SQL } from "drizzle-orm";
import type { NeonHttpDatabase } from "drizzle-orm/neon-http";
import { availability, listings } from "@/drizzle/schema";

/**
 * Open the next 90 days for a listing that has no future availability yet.
 *
 * This is the same default the admin listing approval applies. A newly claimed
 * business is then bookable the moment it finishes onboarding and blocks the
 * dates it cannot take in the calendar, instead of opening dates one by one on
 * a page nothing linked to. Idempotent: a listing with any future availability
 * row is left exactly as it is. Returns the number of days opened.
 */
export const DEFAULT_OPEN_DAYS = 90;

export async function ensureDefaultAvailability(listingId: string): Promise<number> {
  if (!process.env.DATABASE_URL) return 0;
  const sql = neon(process.env.DATABASE_URL);
  const rows = await sql.query(
    `WITH target AS (
       SELECT l.id,
              GREATEST(1, coalesce(l.max_guests, CASE WHEN l.type IN ('stay','transport','transfer') THEN 1 ELSE 10 END)) AS spots
         FROM listings l
        WHERE l.id=$1::uuid
          AND NOT EXISTS (SELECT 1 FROM availability a WHERE a.listing_id=l.id AND a.date>=current_date)
     )
     INSERT INTO availability(listing_id,date,spots,spots_remaining,is_blocked)
     SELECT t.id,(current_date + offs * interval '1 day')::timestamp,t.spots,t.spots,false
       FROM target t, generate_series(0,$2::int - 1) AS offs
     RETURNING date`,
    [listingId, DEFAULT_OPEN_DAYS]
  ) as { date: string }[];
  return rows.length;
}

/**
 * Open days carry a number of spots taken from the group size when they were
 * opened, or a guess when there was none yet: 1 or 10 for a car, 10 for the rest.
 * When the owner sets or changes the group size, the days that still have that
 * automatic number follow it; a day the owner gave its own number keeps it.
 * Without this a taxi for four people kept "1 left" on every day.
 *
 * Returned as a statement so it is saved in ONE transaction with the listing
 * (`db.batch`), and must run first: it reads the group size being replaced.
 * `unchanged` is the same condition the listing save checks, so a save that is
 * refused leaves the calendar alone too. Stays take one booking a night
 * whatever the group size, so they are not touched.
 */
export function spotsFollowGroupSize(db: NeonHttpDatabase, listingId: string, groupSize: number, unchanged: SQL | undefined) {
  return db.update(availability).set({ spots: groupSize, spotsRemaining: groupSize }).where(and(
    eq(availability.listingId, listingId),
    gte(availability.date, sqlText`current_date`),
    sqlText`exists (select 1 from ${listings} where ${unchanged} and ${listings.type} <> 'stay' and ${listings.maxGuests} is distinct from ${groupSize}
      and case when ${listings.maxGuests} is null then ${availability.spots} = 10 or (${availability.spots} = 1 and ${listings.type} in ('transport', 'transfer'))
        else ${availability.spots} = ${listings.maxGuests} end)`,
  ));
}

/**
 * Keep the next 90 days open for every claimed listing: adds the days after the
 * last one it has inside that window. A day set further ahead (a seasonal
 * closure, a booking from an imported calendar) does not hold back the days
 * before it.
 */
export async function extendClaimedAvailability(): Promise<{ candidates: number; opened: number }> {
  if (!process.env.DATABASE_URL) return { candidates: 0, opened: 0 };
  const sql = neon(process.env.DATABASE_URL);
  const results = await sql.transaction(tx => [
    tx.query("SELECT pg_advisory_xact_lock(hashtextextended('vakaygo-rolling-availability',0))"),
    tx.query(`WITH target AS (
       SELECT l.id,
              GREATEST(1, coalesce(l.max_guests, CASE WHEN l.type IN ('stay','transport','transfer') THEN 1 ELSE 10 END)) AS spots,
              GREATEST(current_date, coalesce(max(a.date) FILTER (WHERE a.date < current_date + $1::int)::date + 1, current_date)) AS start_date
         FROM listing_onboarding n
         JOIN listings l ON l.id=n.listing_id
         LEFT JOIN availability a ON a.listing_id=l.id
        GROUP BY l.id
     ), inserted AS (
       INSERT INTO availability(listing_id,date,spots,spots_remaining,is_blocked)
       SELECT t.id,d.date,t.spots,t.spots,false
         FROM target t
         CROSS JOIN LATERAL generate_series(t.start_date::timestamp,(current_date + ($1::int - 1))::timestamp,interval '1 day') AS d(date)
        WHERE NOT EXISTS (SELECT 1 FROM availability a WHERE a.listing_id=t.id AND a.date::date=d.date::date)
       RETURNING listing_id
     )
     SELECT (SELECT count(*) FROM target)::int AS candidates,(SELECT count(*) FROM inserted)::int AS opened`, [DEFAULT_OPEN_DAYS]),
  ], { isolationLevel: "ReadCommitted" });
  const result = results[1][0] as { candidates: number; opened: number } | undefined;
  return result || { candidates: 0, opened: 0 };
}
