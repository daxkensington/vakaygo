import { TRANSFER_VEHICLE_TYPES } from "@/lib/transfer-pricing";

export const maxPassengers = Math.max(...Object.values(TRANSFER_VEHICLE_TYPES).map(v => v.maxPassengers));
export const reviewDays = 90;

// The group size limits one reservation. The calendar limits passengers across
// all reservations that day. Smaller daily limits can be intentional.
const transfer = `l.type='transfer' AND l.status='active' AND l.max_guests BETWEEN 2 AND ${maxPassengers}`;
const reviewable = `i.is_active AND n.suspended_at IS NULL AND vakaygo_listing_claim_verified(l.id)`;
const today = "(now() AT TIME ZONE coalesce(nullif(i.timezone,''),'America/Puerto_Rico'))::date";

// Group before filtering. A duplicate (even a blocked one) makes the date
// ambiguous. Never infer available space from the absence of a booking alone.
const days = `
  SELECT d.id,d.day,d.spots FROM (
    SELECT min(a.id) AS id,a.date::date AS day,min(a.spots) AS spots
    FROM availability a
    WHERE a.listing_id=l.id AND a.date>=${today} AND a.date<${today}+${reviewDays}
    GROUP BY a.date::date
    HAVING count(*)=1 AND bool_and(a.is_blocked IS FALSE AND a.spots BETWEEN 1 AND l.max_guests-1
      AND a.spots_remaining=a.spots)
  ) d
  WHERE NOT EXISTS (
    SELECT 1 FROM bookings b WHERE b.listing_id=l.id AND b.status IN ('pending','confirmed','completed')
      AND b.start_date::date<=d.day AND coalesce(b.end_date,b.start_date)::date>=d.day
  )`;

// Embedded only in the private owner price read, with "l" the owner's listing.
export const transferCapacitySummary = `CASE WHEN ${transfer} THEN (
  SELECT json_build_object('maxGuests',l.max_guests,'days',count(*),'lowestSpots',min(d.spots))
  FROM islands i JOIN listing_onboarding n ON n.listing_id=l.id AND n.operator_id=l.operator_id
  CROSS JOIN LATERAL (${days}) d
  WHERE i.id=l.island_id AND ${reviewable}
  HAVING count(*)>0
) END`;

// $1 listing, $2 signed-in owner, $3 session version. A staff role alone
// cannot change another business's availability.
const fromOwner = `FROM listings l
  JOIN users u ON u.id=l.operator_id
  JOIN listing_onboarding n ON n.listing_id=l.id AND n.operator_id=l.operator_id
  JOIN islands i ON i.id=l.island_id`;
const currentOwner = `l.id=$1 AND u.id=$2 AND u.session_version=$3 AND u.email_verified
  AND u.role IN ('operator','admin') AND ${transfer} AND ${reviewable}`;

export const readTransferCapacity = `
  SELECT l.id AS "listingId",l.max_guests AS "maxGuests",
    coalesce((SELECT json_agg(json_build_object('date',to_char(d.day,'YYYY-MM-DD'),'spots',d.spots) ORDER BY d.day)
      FROM (${days}) d),'[]'::json) AS days
  ${fromOwner} WHERE ${currentOwner}`;

// Take the booking and availability triggers' listing lock first. The next
// statement in the read-committed transaction then sees any competing changes.
export const lockTransferCapacity = `SELECT l.id ${fromOwner} WHERE ${currentOwner}
  FOR UPDATE OF l FOR SHARE OF u,n,i`;

// $4 is the reviewed group size. Every selected day must still match the
// preview. Leave other days, closures, rates and the listing itself untouched.
export const updateTransferCapacity = `
  WITH requested AS MATERIALIZED (
    SELECT * FROM jsonb_to_recordset($5::jsonb) AS r(date date,spots integer)
  ), matched AS MATERIALIZED (
    SELECT d.id,l.max_guests ${fromOwner}
    CROSS JOIN LATERAL (${days}) d
    JOIN requested r ON r.date=d.day AND r.spots=d.spots
    WHERE ${currentOwner} AND l.max_guests=$4
  )
  UPDATE availability a SET spots=m.max_guests,spots_remaining=m.max_guests
  FROM matched m WHERE a.id=m.id AND (SELECT count(*) FROM matched)=(SELECT count(*) FROM requested)
  RETURNING a.id`;
