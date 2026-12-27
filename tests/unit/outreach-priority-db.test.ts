// @vitest-environment node
import { neon } from "@neondatabase/serverless";
import { expect, it } from "vitest";
import { claimInvitationOrder } from "@/server/outreach-claim-priority";

it.skipIf(process.env.VAKAYGO_DISCOVERY_DB_TESTS !== "true")("keeps open inquiries first, then prioritizes unique inboxes and operator listings", async () => {
  const url = new URL(process.env.DATABASE_URL || "http://invalid");
  const local = url.hostname === "127.0.0.1" && url.port === "5498";
  const hosted = process.env.CI === "true" && process.env.VAKAYGO_CI_DATABASE_PROXY === "1"
    && ["127.0.0.1", "localhost"].includes(url.hostname) && url.port === "5432";
  if ((!local && !hosted) || url.pathname !== "/vakaygo_test" || url.username !== "audit")
    throw new Error("Owned audit or hosted disposable PostgreSQL required");
  // Synthetic directory. Rows 7–9 cannot receive an invitation, but their addresses
  // still matter for automatic verification. No sender or reservation is involved.
  const rows = await neon(url.href).query(`
    WITH users(id,email) AS (VALUES (1,'unclaimed@vakaygo.com'),(2,'owner@example.invalid')),
    listings AS (
      SELECT id, title, operator_id, status, 'tour' AS type, review_count, 4 AS avg_rating,
        json_build_object('email',email,'googleTypes',types::json,'duplicateOf',duplicate) AS type_data
      FROM (VALUES
        (1,'Ferry Terminal',1,'active','port@test.invalid',900,'[]',NULL),
        (2,'Island Diving',1,'active','shared@test.invalid',800,'[]',NULL),
        (3,'Reef Tours',1,'active','reef@test.invalid',200,'[]',NULL),
        (4,'Las Palmas',1,'active','palmas@test.invalid',300,'["tour_operator"]',NULL),
        (5,'Open inquiry',1,'active','shared@test.invalid',0,'[]',NULL),
        (6,'Bay Charters',1,'active','charter@test.invalid',700,'[]',NULL),
        (7,'Old Reef Tours',1,'paused','reef@test.invalid',1,'[]','3'),
        (8,'Other business',2,'paused',' CHARTER@test.invalid ',1,'[]','6'),
        (9,'Shared office',1,'active','SHARED@test.invalid',1,'[]',NULL)
      ) d(id,title,operator_id,status,email,review_count,types,duplicate)
    ),
    listing_inquiries(listing_id,created_at,status,start_date) AS (VALUES
      (5,now(),'new',current_date+5),(2,now(),'closed',current_date+4),(1,now(),'new',current_date-1)),
    candidates AS (SELECT id, type_data->>'email' AS recipient_email FROM listings WHERE id<=6)
    SELECT l.id FROM listings l JOIN candidates c ON c.id=l.id
    ${claimInvitationOrder}`, []);
  expect(rows.map(r => r.id)).toEqual([5, 4, 3, 1, 2, 6]);
});
