# Operator price confirmation

A paid booking requires the business to confirm its saved rate in **Listings → Edit → Pricing**, on the Listings page, or during setup. Confirmation covers the amount, currency, unit, listing type and calendar prices. A verified business claim alone supplies no evidence of price approval.

- A confirmation lasts 90 days. A change to the owner, listing type, price, unit, currency or a calendar price invalidates it immediately. Changes to capacity and ordinary open or blocked dates leave it in place.
- An otherwise eligible listing without a current confirmation accepts price inquiries through VakayGo messages. A message creates no reservation, hold or payment.
- A renewal applies to new bookings. A checkout started under an expired or replaced confirmation cannot become payable again. Confirmed reservations retain their original terms.
- Custom pricing rules and free dining requests continue to use their existing approval flow once the price is confirmed.

## Operations

Apply migrations 0031 and 0032 together before deploying. Every existing listing starts without a confirmation. Preserve the confirmation records and let each owner confirm the actual rate. A support edit to the amount also requires owner review.

The existing onboarding reminder job checks otherwise eligible listings every four hours. It sends one reminder per missing or expired confirmation cycle during the recipient's working hours, subject to the existing opt-out and spacing rules. The authenticated dry run at `/api/cron/onboarding-nudges?dryRun=1` previews eligible recipients without sending. The stage is `price_confirmation`.

The database stores each confirmation in `listing_price_confirmations` and links pending bookings to the specific confirmation. For troubleshooting, check `vakaygo_listing_ready_except_price(id)`, `vakaygo_listing_price_current(id)`, then `vakaygo_listing_bookable(id)`. Payment provider readiness and the platform launch setting still apply.
