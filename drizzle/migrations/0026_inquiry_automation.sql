-- Inquiry automation: a traveler inquiry on an unclaimed listing can complete
-- without a person in the loop. The business answers on a private page, the
-- traveler is emailed the answer, and a traveler who hears nothing gets one
-- follow-up with alternatives. Every column is additive and nullable or
-- defaulted, so code that predates this migration is unaffected.
ALTER TABLE "listing_inquiries"
 ADD COLUMN "answer_token_hash" varchar(64),
 ADD COLUMN "business_answer" varchar(16),
 ADD COLUMN "business_answer_details" text DEFAULT '' NOT NULL,
 ADD COLUMN "business_answer_contact" varchar(160) DEFAULT '' NOT NULL,
 ADD COLUMN "business_answered_at" timestamp with time zone,
 ADD COLUMN "traveler_answer_notified_at" timestamp with time zone,
 ADD COLUMN "business_notice_channel" varchar(16),
 ADD COLUMN "business_notice_status" varchar(48),
 ADD COLUMN "business_notice_at" timestamp with time zone,
 ADD COLUMN "traveler_followup_at" timestamp with time zone,
 ADD CONSTRAINT "listing_inquiries_answer_token_check" CHECK ("answer_token_hash" IS NULL OR "answer_token_hash" ~ '^[0-9a-f]{64}$'),
 ADD CONSTRAINT "listing_inquiries_business_answer_check" CHECK ("business_answer" IS NULL OR "business_answer" IN ('available','unavailable')),
 ADD CONSTRAINT "listing_inquiries_answer_time_check" CHECK (("business_answer" IS NULL) = ("business_answered_at" IS NULL)),
 ADD CONSTRAINT "listing_inquiries_answer_details_check" CHECK (length("business_answer_details") <= 600),
 ADD CONSTRAINT "listing_inquiries_notice_channel_check" CHECK ("business_notice_channel" IS NULL OR "business_notice_channel" IN ('sms','email'));
--> statement-breakpoint
-- Only the SHA-256 of the answer link's token is stored; the link itself is
-- derived from the inquiry id and a server secret each time it is needed.
CREATE UNIQUE INDEX "listing_inquiries_answer_token_idx" ON "listing_inquiries" ("answer_token_hash") WHERE "answer_token_hash" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "listing_inquiries_notice_status_idx" ON "listing_inquiries" ("business_notice_status","created_at") WHERE "business_notice_status" IS NOT NULL;
--> statement-breakpoint
-- One row per business phone number that was ever considered for an inquiry
-- text. It enforces "one text per number per 30 days" and holds opt-outs.
-- A suppression is never cleared by the application.
CREATE TABLE "inquiry_sms_recipients" (
 "phone" varchar(15) PRIMARY KEY,
 "last_inquiry_id" uuid REFERENCES "listing_inquiries"("id") ON DELETE SET NULL,
 "reserved_at" timestamp with time zone,
 "last_sent_at" timestamp with time zone,
 "sent_count" integer DEFAULT 0 NOT NULL,
 "suppressed_at" timestamp with time zone,
 "suppression_reason" varchar(48),
 "created_at" timestamp with time zone DEFAULT now() NOT NULL,
 "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
 CONSTRAINT "inquiry_sms_recipients_phone_check" CHECK ("phone" ~ '^[1-9][0-9]{7,14}$'),
 CONSTRAINT "inquiry_sms_recipients_count_check" CHECK ("sent_count" >= 0)
);
--> statement-breakpoint
-- Kill switch, visible and editable at /admin/feature-flags.
INSERT INTO feature_flags(key,enabled,rollout_percent,description)
VALUES('inquiry_sms_enabled',true,100,'Text an unclaimed business once when a traveler asks about availability and no email notice went out: dates and party size plus a private answer link. Listed Caribbean, Mexican and Belizean numbers only (never US or Canadian), local 09:00-18:00 Monday to Saturday, one text per number per 30 days, 25 texts a day.')
ON CONFLICT (key) DO NOTHING;
--> statement-breakpoint
INSERT INTO feature_flags(key,enabled,rollout_percent,description)
VALUES('inquiry_followup_enabled',true,100,'Email a traveler once when an availability inquiry has had no answer from the business after 48 hours (12 hours when the date is within two days), with up to three other listings of the same type at the destination.')
ON CONFLICT (key) DO NOTHING;
