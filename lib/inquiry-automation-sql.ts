/**
 * Every SQL statement of the inquiry automation (answer page, business texts,
 * traveler follow-up), in one file with no imports.
 *
 * They are kept apart from the code that runs them so that CI can execute the
 * exact strings against a real PostgreSQL with the migrations applied
 * (tests/sql/render-inquiry-automation.cjs). Unit tests mock the database, and
 * a mock cannot tell whether a statement is valid.
 *
 * The two numbers below repeat OPEN_INQUIRY_DAYS (lib/inquiry-relay.ts) and
 * INQUIRY_SMS_REPEAT_DAYS (lib/inquiry-sms.ts); a unit test holds them equal.
 */
export const SQL_OPEN_INQUIRY_DAYS = 30;
export const SQL_SMS_REPEAT_DAYS = 30;

/** Same predicate as openInquirySql("q") in lib/inquiry-relay.ts. */
const OPEN_Q = `q.created_at>now()-interval '${SQL_OPEN_INQUIRY_DAYS} days' AND q.status<>'closed' AND (q.start_date IS NULL OR q.start_date>=current_date)`;
const OPEN = `created_at>now()-interval '${SQL_OPEN_INQUIRY_DAYS} days' AND status<>'closed' AND (start_date IS NULL OR start_date>=current_date)`;

// ─── Answer page ──────────────────────────────────────────────────

/** $1 inquiry id, $2 token hash. Records the hash once; returns the row only while the inquiry can still be answered. */
export const ISSUE_ANSWER_LINK_SQL = `UPDATE listing_inquiries SET answer_token_hash=$2
  WHERE id=$1::uuid AND (answer_token_hash IS NULL OR answer_token_hash=$2) AND business_answered_at IS NULL AND ${OPEN}
  RETURNING id`;

/** $1 token hash. Reads nothing about the traveler. */
export const ANSWER_CONTEXT_SQL = `SELECT q.id, q.listing_id AS "listingId", q.start_date::text AS "startDate", q.end_date::text AS "endDate",
    q.party_size AS "partySize", q.business_answer AS "answer", q.business_answer_details AS "details",
    q.business_answer_contact AS "contact", (${OPEN_Q}) AS "answerable",
    l.title, i.slug AS "islandSlug"
  FROM listing_inquiries q JOIN listings l ON l.id=q.listing_id JOIN islands i ON i.id=l.island_id
  WHERE q.answer_token_hash=$1 LIMIT 1`;

/** $1 token hash, $2 answer, $3 details, $4 contact. The first answer wins and closes the inquiry. */
export const RECORD_ANSWER_SQL = `UPDATE listing_inquiries SET business_answer=$2, business_answer_details=$3, business_answer_contact=$4,
    business_answered_at=now(), status='closed'
  WHERE answer_token_hash=$1 AND business_answered_at IS NULL AND ${OPEN}
  RETURNING id`;

/** $1 island id, $2 listing type, $3 the inquired listing, $4 the demo operator. Claimed businesses first, then best rated. */
export const ALTERNATIVES_SQL = `SELECT a.title, a.slug, a.avg_rating::float AS rating, coalesce(a.review_count,0)::int AS reviews
  FROM listings a
  WHERE a.island_id=$1::int AND a.type::text=$2 AND a.status='active' AND a.id<>$3::uuid AND a.operator_id<>$4::uuid
    AND coalesce(a.type_data->>'demo','')<>'true'
  ORDER BY vakaygo_listing_claim_verified(a.id) DESC, a.avg_rating DESC NULLS LAST, a.review_count DESC NULLS LAST, a.title
  LIMIT 3`;

const ANSWER_DUE = "q.business_answered_at>now()-interval '7 days'";
const FOLLOWUP_DUE = `q.business_answered_at IS NULL AND ${OPEN_Q}
  AND (q.created_at<now()-interval '48 hours'
    OR (q.start_date IS NOT NULL AND q.start_date<=current_date+2 AND q.created_at<now()-interval '12 hours'))`;
const TRAVELER_EMAIL_ENABLED = "EXISTS (SELECT 1 FROM feature_flags WHERE key='inquiry_traveler_email_enabled' AND enabled)";

// Resend keeps keys for 24 hours. The two-hour margin exceeds a hosted invocation.
const RETRYABLE_DELIVERY = `d.accepted_at IS NULL AND d.review_reason IS NULL
  AND d.lease_until<=now() AND d.first_attempt_at>now()-interval '22 hours'`;
const emailEligible = (legacyMarker: string) => `q.traveler_email_delivery_v2
  AND ((d.inquiry_id IS NULL AND q.${legacyMarker} IS NULL) OR (${RETRYABLE_DELIVERY}))`;

const emailCandidates = (kind: "answer" | "followup", due: string, legacyMarker: string) =>
  `FROM listing_inquiries q LEFT JOIN inquiry_email_deliveries d ON d.inquiry_id=q.id AND d.kind='${kind}'
   WHERE ${due} AND ${emailEligible(legacyMarker)}`;

/** $1 inquiry id, $2 attempt UUID. Keep the old claim marker as a latch for a rolled-back worker. */
function claimEmail(kind: "answer" | "followup", due: string, legacyMarker: string, extra: string) {
  return `WITH eligible AS (
    SELECT q.id ${emailCandidates(kind, due, legacyMarker)} AND q.id=$1::uuid AND ${TRAVELER_EMAIL_ENABLED} FOR UPDATE OF q
  ), claimed AS (
    INSERT INTO inquiry_email_deliveries AS d (inquiry_id, kind, lease_id, lease_until)
      SELECT id, '${kind}', $2::uuid, now()+interval '45 minutes' FROM eligible
    ON CONFLICT (inquiry_id, kind) DO UPDATE SET lease_id=excluded.lease_id, lease_until=excluded.lease_until
      WHERE ${RETRYABLE_DELIVERY}
    RETURNING inquiry_id
  ), gated AS (
    UPDATE listing_inquiries q SET ${legacyMarker}=coalesce(q.${legacyMarker},now())
    FROM claimed WHERE q.id=claimed.inquiry_id RETURNING q.*
  ) SELECT q.traveler_email AS "travelerEmail", q.start_date::text AS "startDate", q.end_date::text AS "endDate",
    q.party_size AS "partySize", ${extra}
    l.id AS "listingId", l.title, l.slug, l.type::text AS type, l.island_id AS "islandId",
    i.slug AS "islandSlug", i.name AS "islandName"
    FROM gated q JOIN listings l ON l.id=q.listing_id JOIN islands i ON i.id=l.island_id`;
}

export const CLAIM_ANSWER_DELIVERY_SQL = claimEmail("answer", ANSWER_DUE, "traveler_answer_notified_at", `
    q.business_answer AS "answer", q.business_answer_details AS "details", q.business_answer_contact AS "contact",`);

export const PENDING_ANSWER_DELIVERIES_SQL = `SELECT q.id ${emailCandidates("answer", ANSWER_DUE, "traveler_answer_notified_at")}
  ORDER BY q.business_answered_at LIMIT 20`;

/**
 * $1 inquiry id, $2 kind, $3 attempt UUID, $4 hash of the exact provider payload.
 * Returns a row only when this attempt owns a fresh lease and can still send this payload.
 */
export const AUTHORIZE_INQUIRY_EMAIL_SQL = `UPDATE inquiry_email_deliveries d SET payload_sha256=coalesce(d.payload_sha256,$4)
  WHERE d.inquiry_id=$1::uuid AND d.kind=$2 AND d.lease_id=$3::uuid AND d.lease_until>now()
    AND ${TRAVELER_EMAIL_ENABLED}
    AND d.first_attempt_at>now()-interval '22 hours' AND d.accepted_at IS NULL AND d.review_reason IS NULL
    AND (d.payload_sha256 IS NULL OR d.payload_sha256=$4)
    AND EXISTS (SELECT 1 FROM listing_inquiries q WHERE q.id=d.inquiry_id AND q.traveler_email_delivery_v2
      AND (CASE d.kind WHEN 'answer' THEN (${ANSWER_DUE}) ELSE (${FOLLOWUP_DUE}) END))
  RETURNING d.inquiry_id`;

/** $1 inquiry id, $2 kind, $3 attempt UUID, $4 payload hash that did not get authorization. */
export const HOLD_CHANGED_INQUIRY_EMAIL_SQL = `UPDATE inquiry_email_deliveries SET review_reason='payload_changed'
  WHERE inquiry_id=$1::uuid AND kind=$2 AND lease_id=$3::uuid AND lease_until>now() AND accepted_at IS NULL
    AND ${TRAVELER_EMAIL_ENABLED} AND payload_sha256<>$4 AND review_reason IS NULL`;

/** $1 inquiry id, $2 kind, $3 attempt UUID. Provider reported the key already has another payload. */
export const HOLD_CONFLICTED_INQUIRY_EMAIL_SQL = `UPDATE inquiry_email_deliveries SET review_reason='provider_conflict'
  WHERE inquiry_id=$1::uuid AND kind=$2 AND lease_id=$3::uuid AND accepted_at IS NULL AND review_reason IS NULL`;

/** $1 inquiry id, $2 kind, $3 attempt UUID, $4 provider email id. A stale owner cannot finalize a new claim. */
export const FINISH_INQUIRY_EMAIL_SQL = `UPDATE inquiry_email_deliveries SET provider_email_id=$4, accepted_at=now()
  WHERE inquiry_id=$1::uuid AND kind=$2 AND lease_id=$3::uuid AND payload_sha256 IS NOT NULL
    AND accepted_at IS NULL AND review_reason IS NULL RETURNING inquiry_id`;

// ─── Business text ────────────────────────────────────────────────

/** $1 inquiry id. Everything the text gates need, and nothing about the traveler. */
export const SMS_LOAD_SQL = `SELECT q.id, q.start_date::text AS "startDate", q.end_date::text AS "endDate", q.party_size AS "partySize",
    q.business_notice_status AS "noticeStatus", (q.business_answered_at IS NOT NULL) AS answered,
    (${OPEN_Q}) AS open,
    l.title, l.status::text AS "listingStatus", l.type_data->>'phone' AS phone,
    i.slug AS "islandSlug", i.is_active AS "islandActive",
    vakaygo_listing_claim_verified(l.id) AS "claimVerified",
    EXISTS(SELECT 1 FROM business_outreach o WHERE o.listing_id=l.id AND o.contacted_at>=q.created_at) AS "emailedSince",
    EXISTS(SELECT 1 FROM business_outreach o WHERE o.listing_id=l.id AND o.status='do_not_contact') AS "doNotContact"
  FROM listing_inquiries q JOIN listings l ON l.id=q.listing_id JOIN islands i ON i.id=l.island_id
  WHERE q.id=$1::uuid`;

/** $1 inquiry id, $2 new status, $3 channel or null, $4 the status it must still have. */
export const SMS_FINISH_SQL = `UPDATE listing_inquiries SET business_notice_status=$2,
    business_notice_channel=coalesce($3,business_notice_channel), business_notice_at=now()
  WHERE id=$1::uuid AND business_notice_status=$4`;

/** $1 inquiry id. One worker per inquiry. */
export const SMS_CLAIM_SQL = `UPDATE listing_inquiries SET business_notice_status='sending', business_notice_at=now()
  WHERE id=$1::uuid AND business_notice_status='queued' RETURNING id`;

/** $1 inquiry id. The daily limit was spent after the claim: back to the queue. */
export const SMS_REQUEUE_SQL = `UPDATE listing_inquiries SET business_notice_status='queued'
  WHERE id=$1::uuid AND business_notice_status='sending'`;

/**
 * $1 phone digits, $2 inquiry id. Returns the row only when this number may be
 * texted now: not suppressed, and neither texted nor reserved in the last 30 days.
 */
export const SMS_RESERVE_PHONE_SQL = `INSERT INTO inquiry_sms_recipients(phone,last_inquiry_id,reserved_at) VALUES($1,$2::uuid,now())
  ON CONFLICT (phone) DO UPDATE SET reserved_at=now(), last_inquiry_id=excluded.last_inquiry_id, updated_at=now()
    WHERE inquiry_sms_recipients.suppressed_at IS NULL
      AND (inquiry_sms_recipients.last_sent_at IS NULL OR inquiry_sms_recipients.last_sent_at<now()-interval '${SQL_SMS_REPEAT_DAYS} days')
      AND (inquiry_sms_recipients.reserved_at IS NULL OR inquiry_sms_recipients.reserved_at<now()-interval '${SQL_SMS_REPEAT_DAYS} days')
  RETURNING phone`;

export const SMS_PHONE_SUPPRESSED_SQL = `SELECT (suppressed_at IS NOT NULL) AS suppressed FROM inquiry_sms_recipients WHERE phone=$1`;
export const SMS_RELEASE_PHONE_SQL = `UPDATE inquiry_sms_recipients SET reserved_at=NULL, updated_at=now() WHERE phone=$1`;
/** $1 phone digits, $2 reason. A suppression is never cleared. */
export const SMS_SUPPRESS_PHONE_SQL = `UPDATE inquiry_sms_recipients SET suppressed_at=now(), suppression_reason=$2, reserved_at=NULL, updated_at=now()
  WHERE phone=$1 AND suppressed_at IS NULL`;
export const SMS_SENT_PHONE_SQL = `UPDATE inquiry_sms_recipients SET last_sent_at=now(), sent_count=sent_count+1, reserved_at=NULL, updated_at=now() WHERE phone=$1`;

/** $1 inquiry id. An email went out: that is the business's one notice. */
export const NOTICE_EMAILED_SQL = `UPDATE listing_inquiries SET business_notice_status='sent', business_notice_channel='email', business_notice_at=now()
  WHERE id=$1::uuid AND business_notice_status IS NULL`;

/** $1 inquiry id. Only an inquiry that was never considered can enter the queue. */
export const SMS_QUEUE_SQL = `UPDATE listing_inquiries SET business_notice_status='queued'
  WHERE id=$1::uuid AND business_notice_status IS NULL RETURNING id`;

/**
 * Notices that certainly never left and may work now: Twilio had the country
 * switched off (21408), or the number was not understood at the time. Each goes
 * back to the queue at most once in 20 hours, and passes every gate again.
 */
export const SMS_RETRY_BLOCKED_SQL = `UPDATE listing_inquiries q SET business_notice_status='queued'
  WHERE q.business_notice_status IN ('failed:twilio_21408','skipped:phone_not_international')
    AND q.business_notice_at<now()-interval '20 hours' AND q.business_answered_at IS NULL AND ${OPEN_Q}`;

/** $1 batch size. */
export const SMS_QUEUED_SQL = `SELECT q.id FROM listing_inquiries q
  WHERE q.business_notice_status='queued' AND q.business_answered_at IS NULL AND ${OPEN_Q}
  ORDER BY q.start_date NULLS LAST, q.created_at LIMIT $1::int`;

/** A queued inquiry that closed, was answered or passed its date will never be texted. */
export const SMS_EXPIRE_QUEUED_SQL = `UPDATE listing_inquiries q SET business_notice_status='skipped:inquiry_closed', business_notice_at=now()
  WHERE q.business_notice_status='queued' AND NOT (q.business_answered_at IS NULL AND ${OPEN_Q})`;

// Outlast the maximum hosted invocation, including a request's after() work.
const SMS_STALE_CLAIM = `business_notice_status='sending' AND business_notice_at<now()-interval '45 minutes'`;

export const SMS_COUNT_STALE_CLAIMS_SQL = `SELECT count(*)::int AS count FROM listing_inquiries WHERE ${SMS_STALE_CLAIM}`;

/** The provider outcome is unknown. Keep the original claim timestamp and phone reservation. */
export const SMS_MARK_STALE_UNCERTAIN_SQL = `WITH marked AS (
    UPDATE listing_inquiries SET business_notice_status='failed:uncertain'
    WHERE ${SMS_STALE_CLAIM} RETURNING id
  ) SELECT count(*)::int AS count FROM marked`;

export const FLAG_SQL = `SELECT enabled FROM feature_flags WHERE key=$1`;

// ─── Traveler follow-up ───────────────────────────────────────────

/** $1 batch size. Only newly enrolled inquiries and retryable ledger entries. */
export const FOLLOWUP_DUE_SQL = `SELECT q.id ${emailCandidates("followup", FOLLOWUP_DUE, "traveler_followup_at")}
  ORDER BY q.start_date NULLS LAST, q.created_at LIMIT $1::int`;

export const FOLLOWUP_CLAIM_SQL = claimEmail("followup", FOLLOWUP_DUE, "traveler_followup_at",
  `(q.business_notice_status='sent') IS TRUE AS "businessNotified",`);
