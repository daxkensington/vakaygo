-- A price reminder belongs to the latest confirmation, or to the listing itself
-- for the first confirmation. Prior onboarding reminders retain their existing stage.
ALTER TABLE "operator_onboarding_nudges" ADD COLUMN "price_cycle_id" uuid;
--> statement-breakpoint
ALTER TABLE "operator_onboarding_nudges" DROP CONSTRAINT "operator_onboarding_nudges_stage_check";
--> statement-breakpoint
ALTER TABLE "operator_onboarding_nudges" ADD CONSTRAINT "operator_onboarding_nudges_stage_check"
 CHECK (stage IN ('business_details','agreement_update','listing_setup','payout_setup','payout_rejected','activate','admin_review','price_confirmation'));
--> statement-breakpoint
ALTER TABLE "operator_onboarding_nudges" ADD CONSTRAINT "operator_onboarding_nudges_price_cycle_check"
 CHECK ((stage='price_confirmation') = (price_cycle_id IS NOT NULL));
--> statement-breakpoint
CREATE UNIQUE INDEX "operator_onboarding_nudges_price_cycle_unique"
 ON "operator_onboarding_nudges" ("listing_id","operator_id","price_cycle_id");
