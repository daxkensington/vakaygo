-- Businesses found on Google that are not listed yet. The daily add-listings job
-- takes a few at a time; attempted_at is also the month's usage count.
CREATE TABLE IF NOT EXISTS "listing_import_candidates" (
	"place_id" varchar(256) PRIMARY KEY NOT NULL,
	"island_id" integer NOT NULL REFERENCES "public"."islands"("id"),
	"type" "listing_type" NOT NULL,
	"position" integer NOT NULL,
	"status" varchar(16) DEFAULT 'waiting' NOT NULL,
	"skip_reason" varchar(32),
	"listing_id" uuid REFERENCES "public"."listings"("id") ON DELETE set null,
	"attempted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "listing_import_candidates_queue_idx" ON "listing_import_candidates" USING btree ("status","position");
