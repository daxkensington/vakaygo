// @vitest-environment node
import { neon } from "@neondatabase/serverless";
import { sql, type SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it, vi } from "vitest";
import { OUTREACH_CAMPAIGN_KEY } from "@/lib/outreach-campaign-policy";
import { inviteMetrics, onboardingSnapshot, paidMetrics } from "@/server/admin-onboarding";
import { inquiryOnboardingQuery, summarizeInquiries } from "@/server/inquiry-onboarding";

vi.mock("@/server/business-onboarding", () => ({ bookingLaunchEnabled: vi.fn() }));

async function select(statement: SQL) {
  const url = new URL(process.env.DATABASE_URL || "http://invalid");
  const local = url.hostname === "127.0.0.1" && url.port === "5498";
  const hosted = process.env.CI === "true" && process.env.VAKAYGO_CI_DATABASE_PROXY === "1"
    && ["127.0.0.1", "localhost"].includes(url.hostname) && url.port === "5432";
  if ((!local && !hosted) || url.pathname !== "/vakaygo_test" || url.username !== "audit")
    throw new Error("Owned audit or hosted disposable PostgreSQL required");
  const query = new PgDialect().sqlToQuery(statement);
  return neon(process.env.DATABASE_URL!).query(query.sql, query.params);
}

describe.skipIf(process.env.VAKAYGO_DISCOVERY_DB_TESTS !== "true")("onboarding report SQL", () => {
  it("reads only listing-level inquiry metrics from the migrated schema", async () => {
    const rows = await select(inquiryOnboardingQuery());
    for (const row of rows) {
      expect(row.open).toBeGreaterThanOrEqual(row.soon);
      expect(row.soon).toBeGreaterThanOrEqual(row.today);
      expect(Object.keys(row)).not.toContain("traveler_email");
    }
  });

  it("separates upcoming dates, replies, old markers and accepted deliveries without multiplying requests", async () => {
    const rows = await select(sql`
      WITH islands(id,slug,name,is_active) AS (VALUES (8,'test-island','Example',true)),
      listings(id,island_id,operator_id,status,title,slug,type_data) AS (VALUES (
        '44444444-6666-4111-8111-000000000001'::uuid,8,'44444444-6666-4111-8111-000000000002'::uuid,
        'active','Test tour','test-tour','{}'::jsonb)),
      listing_inquiries AS (
        SELECT l.id AS listing_id,q.* FROM listings l CROSS JOIN (VALUES
          (1,now()-interval '3 days','new',current_date,NULL,NULL::timestamptz,'sent',true,now()),
          (2,now()-interval '1 day','new',current_date+6,NULL,NULL,'skipped:destination_not_allowed',true,NULL),
          (3,now()-interval '2 days','new',current_date+7,NULL,NULL,NULL,true,NULL),
          (4,now()-interval '2 days','closed',current_date,'unavailable',now(),'sent',true,NULL),
          (5,now()-interval '4 days','closed',current_date,NULL,NULL,'sent',true,NULL),
          (6,now()-interval '3 days','new',current_date-1,NULL,NULL,'sent',true,NULL),
          (7,now()-interval '3 days','new',NULL,NULL,NULL,'queued',false,now()),
          (8,now()-interval '31 days','new',current_date,NULL,NULL,'sent',true,NULL)
        ) q(id,created_at,status,start_date,business_answer,business_answered_at,business_notice_status,traveler_email_delivery_v2,traveler_followup_at)
      ), inquiry_email_deliveries(inquiry_id,kind,accepted_at) AS (VALUES
        (1,'followup',now()), (4,'followup',now()), (4,'answer',now()), (2,'followup',NULL))
      SELECT * FROM (${inquiryOnboardingQuery()}) report`);
    expect(rows).toHaveLength(1);
    const { listings } = summarizeInquiries(rows as Parameters<typeof summarizeInquiries>[0]);
    expect(listings[0]).toMatchObject({
      title: "Test tour", inquiries: 7, open: 4, soon: 2, today: 1, replies: 1, answersAccepted: 1,
      sent: 1, restricted: 1, unrecorded: 1, queued: 1, other: 0, followupsAccepted: 1, legacyFollowups: 1,
      verifiedAfterReply: false, verifiedAfterInquiry: false,
    });
  });

  it("loads the snapshot against the migrated schema and keeps the public launch gate", async () => {
    const [report] = await select(onboardingSnapshot(false));
    expect(report.verified).toBeInstanceOf(Array);
    expect(report.verified).not.toContainEqual(expect.objectContaining({ bookable: true }));
    expect(report.invitations.sent).toBeGreaterThanOrEqual(report.invitations.delivered);
  });

  it("counts only claims and deliveries from the same 30-day invitation cohort", async () => {
    const rows = await select(sql`
      WITH outreach_email_attempts(id,listing_id,campaign_key,accepted_at,delivered_at) AS (VALUES
        (1,1,${OUTREACH_CAMPAIGN_KEY},now(),now()),
        (2,2,${OUTREACH_CAMPAIGN_KEY},now(),now()),
        (3,3,${OUTREACH_CAMPAIGN_KEY},now(),NULL),
        (4,4,${OUTREACH_CAMPAIGN_KEY},now()-interval '31 days',now()),
        (5,5,'other',now(),now()),
        (6,6,${OUTREACH_CAMPAIGN_KEY},NULL,NULL)
      ), outreach_claim_attributions(attempt_id,listing_id,claimed_at) AS (VALUES
        (1,1,now()), (2,2,NULL), (4,4,now()), (5,5,now())
      )
      SELECT row_to_json(m) AS report FROM (${inviteMetrics}) m`);
    expect(rows).toEqual([{ report: { sent: 3, delivered: 2, attributedClaims: 1 } }]);
  });

  it("separates currencies, declines to guess unknown earnings and omits refunds and cancellations", async () => {
    const rows = await select(sql`
      WITH bookings(currency,status,paid_at,total_amount,operator_earnings_cents,cancellation_requested_at,
        cancellation_refund_cents,refund_id,refund_status) AS (VALUES
        ('USD','confirmed',now(),10.01,851,NULL::timestamp,NULL::int,NULL::text,NULL::text),
        ('USD','completed',now(),2.01,201,NULL,NULL,NULL,NULL),
        ('EUR','completed',now(),1.23,NULL,NULL,NULL,NULL,NULL),
        ('EUR','completed',now(),2.34,200,NULL,NULL,NULL,NULL),
        ('USD','refunded',now(),80,100,NULL,NULL,NULL,NULL),
        ('USD','confirmed',now(),80,100,NULL,50,NULL,NULL),
        ('USD','confirmed',now(),80,100,NULL,NULL,'refund','succeeded'),
        ('USD','confirmed',now(),80,100,now(),NULL,NULL,NULL),
        ('USD','cancelled',now(),80,100,NULL,NULL,NULL,NULL),
        ('USD','completed',now()-interval '31 days',80,100,NULL,NULL,NULL,NULL),
        ('USD','confirmed',NULL,80,100,NULL,NULL,NULL,NULL),
        ('USD','requested',now(),80,100,NULL,NULL,NULL,NULL)
      )
      SELECT row_to_json(m) AS report FROM (${paidMetrics}) m ORDER BY m.currency`);
    expect(rows).toEqual([
      { report: { currency: "EUR", bookings: 2, grossCents: 357, platformCents: null } },
      { report: { currency: "USD", bookings: 2, grossCents: 1202, platformCents: 150 } },
    ]);
  });
});
