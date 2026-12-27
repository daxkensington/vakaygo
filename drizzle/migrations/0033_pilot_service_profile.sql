-- Private service drafts belong to a waitlist registration. No listing, calendar,
-- price confirmation, consent or payout records change when this column is added.
ALTER TABLE "waitlist" ADD COLUMN "operator_profile" json;
