-- Only inquiries explicitly enrolled by the new application use this ledger.
-- Existing inquiries and legacy claim markers remain untouched.
ALTER TABLE "listing_inquiries" ADD COLUMN "traveler_email_delivery_v2" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
CREATE TABLE "inquiry_email_deliveries" (
  "inquiry_id" uuid NOT NULL REFERENCES "listing_inquiries"("id") ON DELETE CASCADE,
  "kind" varchar(8) NOT NULL,
  "first_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
  "lease_id" uuid NOT NULL,
  "lease_until" timestamp with time zone NOT NULL,
  "payload_sha256" varchar(64),
  "provider_email_id" varchar(100),
  "accepted_at" timestamp with time zone,
  "review_reason" varchar(24),
  PRIMARY KEY ("inquiry_id", "kind"),
  CONSTRAINT "inquiry_email_delivery_kind" CHECK ("kind" IN ('answer','followup')),
  CONSTRAINT "inquiry_email_payload_hash" CHECK ("payload_sha256" IS NULL OR "payload_sha256" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "inquiry_email_acceptance" CHECK (("provider_email_id" IS NULL) = ("accepted_at" IS NULL)),
  CONSTRAINT "inquiry_email_review_reason" CHECK ("review_reason" IS NULL OR "review_reason" IN ('payload_changed','provider_conflict'))
);
--> statement-breakpoint
-- Wrap the existing rule and deduplication logic. Enrollment is atomic with
-- creation and never applies to an inquiry returned as an existing duplicate.
CREATE FUNCTION vakaygo_create_listing_inquiry_with_delivery(uuid,varchar,date,date,integer,text)
RETURNS TABLE(inquiry_id uuid, created boolean) LANGUAGE plpgsql AS $$
DECLARE saved record;
BEGIN
  SELECT * INTO saved FROM vakaygo_create_listing_inquiry($1,$2,$3,$4,$5,$6);
  IF saved.created THEN
    UPDATE listing_inquiries SET traveler_email_delivery_v2=true WHERE id=saved.inquiry_id;
  END IF;
  RETURN QUERY SELECT saved.inquiry_id, saved.created;
END;
$$;
--> statement-breakpoint
INSERT INTO feature_flags(key,enabled,rollout_percent,description)
VALUES('inquiry_traveler_email_enabled',true,100,'Send recorded business answers and inquiry follow-up emails to travelers. Pausing prevents new provider requests and keeps all durable email claims and acceptance records.')
ON CONFLICT (key) DO NOTHING;
