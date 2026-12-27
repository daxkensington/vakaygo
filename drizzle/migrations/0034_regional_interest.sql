-- Private destination registrations. The original waitlist and live inventory stay unchanged.
CREATE TABLE "regional_interest" (
  "id" serial PRIMARY KEY NOT NULL,
  "market" varchar(64) NOT NULL,
  "email" varchar(254) NOT NULL,
  "name" varchar(120) NOT NULL,
  "business_name" varchar(200) NOT NULL,
  "language" varchar(8) NOT NULL,
  "service" varchar(32) NOT NULL,
  "source" varchar(16) NOT NULL,
  "consent_version" varchar(32) NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "regional_interest_normalized_email" CHECK ("email" = lower(btrim("email")))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "regional_interest_market_email_idx" ON "regional_interest" ("market", "email");
