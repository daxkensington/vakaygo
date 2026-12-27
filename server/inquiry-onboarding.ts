import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { sql } from "drizzle-orm";
import { openInquirySql, OPEN_INQUIRY_DAYS } from "@/lib/inquiry-relay";
import { DEMO_OPERATOR_ID } from "@/lib/booking-validation";
import { publicDirectoryListings } from "@/server/public-listing-eligibility";

// The time of an ownership proof shows sequence, not which invitation or inquiry led to it.
// Aggregate by listing before joining the current proof. No contact fields or private links.
export function inquiryOnboardingQuery() {
  return sql`
    WITH recent AS (
      SELECT q.listing_id, q.start_date, q.created_at,
        (${sql.raw(openInquirySql("q"))} AND q.business_answered_at IS NULL) AS actionable,
        CASE WHEN q.business_answer IN ('available','unavailable')
          AND q.business_answered_at BETWEEN q.created_at AND now() THEN q.business_answered_at END AS reply_at,
        q.business_notice_status AS notice,
        f.accepted_at IS NOT NULL AS followup_accepted,
        NOT q.traveler_email_delivery_v2 AND q.traveler_followup_at IS NOT NULL AS legacy_followup,
        d.accepted_at IS NOT NULL AS answer_accepted
      FROM listing_inquiries q
      LEFT JOIN inquiry_email_deliveries f ON f.inquiry_id=q.id AND f.kind='followup'
      LEFT JOIN inquiry_email_deliveries d ON d.inquiry_id=q.id AND d.kind='answer'
      WHERE q.created_at > now()-${OPEN_INQUIRY_DAYS}::int * interval '1 day' AND q.created_at<=now()
    ), grouped AS (
      SELECT listing_id, count(*)::int AS inquiries, min(created_at) AS first_request,
        min(reply_at) AS first_reply, count(reply_at)::int AS replies,
        count(*) FILTER (WHERE reply_at IS NOT NULL AND answer_accepted)::int AS answers_accepted,
        count(*) FILTER (WHERE actionable)::int AS open,
        count(*) FILTER (WHERE actionable AND start_date<current_date+7)::int AS soon,
        count(*) FILTER (WHERE actionable AND start_date=current_date)::int AS today,
        count(*) FILTER (WHERE actionable AND notice='sent')::int AS sent,
        count(*) FILTER (WHERE actionable AND notice IN ('queued','sending'))::int AS queued,
        count(*) FILTER (WHERE actionable AND notice='skipped:destination_not_allowed')::int AS restricted,
        count(*) FILTER (WHERE actionable AND notice IS NULL)::int AS unrecorded,
        count(*) FILTER (WHERE actionable AND followup_accepted)::int AS accepted,
        count(*) FILTER (WHERE actionable AND legacy_followup AND NOT followup_accepted)::int AS legacy
      FROM recent GROUP BY listing_id
    )
    SELECT now() AS observed, islands.name AS market, listings.title, listings.slug, islands.slug AS destination,
      ${publicDirectoryListings()} AS visible, g.inquiries,g.replies,g.answers_accepted,g.open,g.soon,g.today,
      g.sent,g.queued,g.restricted,g.unrecorded,g.accepted,g.legacy,
      vakaygo_listing_claim_verified(listings.id) AS verified,
      coalesce(v.verified_at>g.first_request AND v.verified_at<=now(),false) AS after_request,
      coalesce(v.verified_at>g.first_reply AND v.verified_at<=now(),false) AS after_reply
    FROM grouped g
    JOIN listings ON listings.id=g.listing_id
    JOIN islands ON islands.id=listings.island_id
    LEFT JOIN listing_onboarding n ON n.listing_id=listings.id AND n.operator_id=listings.operator_id
    LEFT JOIN listing_claim_verifications v ON v.id=n.verified_claim_id
      AND v.operator_id=n.operator_id AND v.listing_id=n.listing_id
    WHERE listings.operator_id<>${DEMO_OPERATOR_ID} AND coalesce(listings.type_data->>'demo','false')<>'true'
    ORDER BY g.today DESC,g.soon DESC,g.open DESC,g.replies DESC,islands.name,listings.title,listings.id`;
}

type Row = {
  observed: string; market: string; title: string; slug: string; destination: string; visible: boolean;
  inquiries: number; replies: number; answers_accepted: number; open: number; soon: number; today: number;
  sent: number; queued: number; restricted: number; unrecorded: number; accepted: number; legacy: number;
  verified: boolean; after_request: boolean; after_reply: boolean;
};

export function summarizeInquiries(rows: Row[]) {
  const listings = rows.map(row => ({
    market: row.market, title: row.visible ? row.title : "Unpublished listing",
    href: row.visible && /^[a-z0-9-]+$/.test(row.destination) && /^[a-z0-9-]+$/.test(row.slug)
      ? `/${row.destination}/${row.slug}` : null,
    inquiries: row.inquiries, replies: row.replies, answersAccepted: row.answers_accepted,
    open: row.open, soon: row.soon, today: row.today,
    sent: row.sent, queued: row.queued, restricted: row.restricted, unrecorded: row.unrecorded,
    other: row.open - row.sent - row.queued - row.restricted - row.unrecorded,
    followupsAccepted: row.accepted, legacyFollowups: row.legacy,
    verified: row.verified,
    verifiedAfterInquiry: row.verified && row.after_request,
    verifiedAfterReply: row.verified && row.after_reply,
  }));
  return { asOf: new Date(rows[0]?.observed ?? Date.now()).toISOString(), days: OPEN_INQUIRY_DAYS, listings };
}

export async function getInquiryOnboarding() {
  const db = drizzle(neon(process.env.DATABASE_URL!));
  const result = await db.execute<Row>(inquiryOnboardingQuery());
  return summarizeInquiries(result.rows);
}

export type InquiryDashboard = ReturnType<typeof summarizeInquiries>;
