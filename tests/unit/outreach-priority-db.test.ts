// @vitest-environment node
import { neon } from "@neondatabase/serverless";
import { expect, it } from "vitest";
import { claimInvitationOrder } from "@/server/outreach-claim-priority";

it.skipIf(process.env.VAKAYGO_DISCOVERY_DB_TESTS !== "true")("orders eligible listings by upcoming inquiries, other open requests, recent replies and existing tie breakers", async () => {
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
        (9,'Shared office',1,'active','SHARED@test.invalid',1,'[]',NULL),
        (10,'Today Tours',1,'active','today@test.invalid',25,'[]',NULL),
        (11,'This Week Tours',1,'active','week@test.invalid',30,'[]',NULL),
        (12,'Next Week Tours',1,'active','later@test.invalid',600,'[]',NULL),
        (13,'Flexible Tours',1,'active','flexible@test.invalid',700,'[]',NULL),
        (14,'Available Tours',1,'active','yes@test.invalid',900,'[]',NULL),
        (15,'Unavailable Tours',1,'active','no@test.invalid',800,'[]',NULL)
      ) d(id,title,operator_id,status,email,review_count,types,duplicate)
    ),
    listing_inquiries(listing_id,created_at,status,start_date,business_answer,business_answered_at) AS (VALUES
      (5,now(),'new',current_date+5,NULL,NULL),
      (5,now()-interval '1 day','closed',current_date+2,'available',now()),
      (10,now(),'new',current_date,NULL,NULL),
      (11,now(),'reviewing',current_date+6,NULL,NULL),
      (12,now(),'new',current_date+7,NULL,NULL),
      (13,now(),'new',NULL,NULL,NULL),
      (14,now()-interval '2 days','closed',current_date+1,'available',now()-interval '1 day'),
      (15,now()-interval '29 days','closed',NULL,'unavailable',now()),
      -- None of these lift a listing above the normal directory order.
      (1,now(),'new',current_date-1,NULL,NULL),
      (1,now()-interval '31 days','new',current_date+2,NULL,NULL),
      (2,now(),'closed',current_date+4,NULL,NULL),
      (2,now()-interval '31 days','closed',NULL,'available',now()),
      (2,now(),'closed',NULL,'unavailable',now()+interval '1 hour'),
      (6,now()+interval '1 day','new',current_date+3,NULL,NULL),
      (6,now(),'closed',NULL,'available',now()-interval '1 day'),
      (6,now(),'closed',NULL,'unknown',now()),
      (9,now(),'new',current_date,NULL,NULL)),
    candidates AS (SELECT id, type_data->>'email' AS recipient_email FROM listings WHERE id NOT IN (7,8,9))
    SELECT l.id FROM listings l JOIN candidates c ON c.id=l.id
    ${claimInvitationOrder}`, []);
  expect(rows.map(r => r.id)).toEqual([
    11, 10, 5, // Today through day six, including an otherwise low-ranked shared inbox.
    13, 12,    // Flexible dates and day seven.
    14, 15,    // Either genuine reply, including a negative answer.
    4, 3, 1, 2, 6, // Original inbox, operator evidence and review ordering.
  ]);
});
