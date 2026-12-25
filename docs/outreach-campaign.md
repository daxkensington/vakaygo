# Listing invitation campaign

This release replaces the legacy invitation cron with a dedicated, default-paused
campaign. It does not activate bookings, approve claims, create availability,
change prices, or change provider accounts and DNS. All booking and payment paths
remain on VakayGo. Account and booking notification senders are separate.

## Release and activation

1. Review and apply migrations `0012_outreach_delivery_tracking` and
   `0013_outreach_campaign_controls` and `0014_sendcorex_outreach` before deploying this source. The singleton
   control starts paused. Check the actual serving database and migration hashes.
2. Reconcile historical invitation records and provider suppressions before any
   enablement or provider migration. This new ledger does not backfill the old
   mutable outreach notes or treat historical deliveries as current success.
   Import known bounced, complained, unsubscribed and provider-suppressed
   recipients into global suppression; reconcile delayed/unknown outcomes and
   exclude previously contacted recipients. Keep recipient addresses private.
3. Select a provider whose published policy permits the intended recipient basis.
   Resend requires explicit opt-in. No consent is inferred from a public email,
   website, listing, traveler interest or an unrelated inbound inquiry.
4. Configure a verified VakayGo sender, a real sender postal address, stable
   `AUTH_SECRET` (at least 32 characters), `RESEND_API_KEY`, and
   `RESEND_WEBHOOK_SECRET`. `OUTREACH_PROVIDER` defaults to `resend` and
   `OUTREACH_FROM_ADDRESS` defaults to `hello@vakaygo.com`.
5. Configure the enabled provider webhook at
   `https://vakaygo.com/api/webhooks/resend` for sent, delivered, delivery_delayed,
   bounced, complained, failed and suppressed events. Metadata validation checks
   the exact endpoint, event set and signing secret. Validate a signed event
   through the real deployment before enabling; local fixtures do not prove a
   live provider event reached the site.
6. Record the exact current listing recipient and permission evidence in the
   admin outreach panel. Review recipient jurisdiction and required lawful basis.
   Permissions are scoped to listing, address and provider. Revocation and global
   suppression always win; granting permission cannot clear a suppression.
7. Review the fresh health report and deliberately enable the campaign. Changing
   provider resets stage and health; further stages require separate review.

Mailforge and Infraforge policy records can be prepared while paused, including
country and documented policy review. This release has no transport or event
adapter for either provider and cannot enable them. Do not substitute their
credentials into the Resend adapter. Verify branded sender/DNS coexistence,
purchase terms, message identity, delivery evidence and reply routing before
implementing another adapter. Preserve existing inbound mail and website DNS.

### Sendcorex managed B2B transport

`OUTREACH_PROVIDER=sendcorex` selects a separate HTTPS marketing transport.
Sendcorex's published AUP permits unsolicited B2B, including selected public
business sources, subject to applicable law and prompt opt-out handling:
https://sendcorex.com/terms-condition#opt_aup . Record the relevant business,
source, recipient country, lawful basis and dated policy reference using
`business_outreach_permission`. A public address does not establish every
country's legal requirements. Resend still requires explicit opt-in.

Configure server-only `SENDCOREX_API_KEY`, `SENDCOREX_WEBHOOK_SECRET` (at least
32 characters), `SENDCOREX_WEBHOOK_ID` and `OUTREACH_FROM_ADDRESS`. Store the
key only in server-side configuration and the credential vault.
Register `https://vakaygo.com/api/webhooks/sendcorex` in the Sendcorex dashboard
for all events, then verify a real signed event against the deployed receiver
before enabling the campaign.
The receiver checks the HMAC-SHA256 of the original body, bounds the payload,
deduplicates events and binds their recipient hash and provider ID to an attempt.
Do not reuse a Resend signing secret or log any API/signing secret.

Sendcorex V4 Graph retired `GET https://graph.sendcorex.com/v3.0/webhooks`
(now returning `404`; webhooks are dashboard-managed). Live readiness therefore
verifies:
- A validated 2048-bit sender domain (DKIM, SPF, DMARC, return-path, and
  non-deprecated 2048-bit DKIM) via active V1 Graph
  `POST https://g.sendcorex.com/v1/domain` (`list_domains`).
- Active V1 Graph feedback feed availability and scope via
  `POST https://g.sendcorex.com/v1/feedback` (`list_feedback`, `limit: 1`).
- Required server configuration (`SENDCOREX_API_KEY`, `SENDCOREX_WEBHOOK_ID`,
  32+ character `SENDCOREX_WEBHOOK_SECRET`, and `OUTREACH_FROM_ADDRESS`) plus a
  durable signed-callback proof row in `outreach_webhook_proofs` for the
  configured webhook ID and signing-key hash. A configured secret alone cannot
  enable sending.

Any V1 Graph error, HTTP-200 command error, unverified domain, malformed
feedback response, or missing signed-callback proof fails closed. Telemetry
refreshes record the safe machine `SendcorexError.code` (for example,
`sendcorex_domain_unverified`, `sendcorex_live_webhook_unverified`,
`sendcorex_feedback_incomplete`, or `sendcorex_failure_review_required`) into
`outreach_campaign_control.health_reason` and hold alerts, falling back to
`provider_telemetry_unavailable` for non-`SendcorexError` failures without
logging secrets or PII. Never guess an undocumented endpoint or treat an
HTTP-200 command error as success.

Delivery logs (`POST https://g.sendcorex.com/v1/logs`) reconcile accepted IDs
and recipients. Because `get_logs` reports only a generic `bounced` status
without distinguishing hard vs. soft bounces, `parseSendcorexLog()`
conservatively maps `bounced` to `email.failed` so soft bounces never trigger
irreversible recipient-wide suppression while still marking the attempt
resolved; explicit `bounce_hard` feedback (or signed `bounced` webhooks)
records `email.bounced` and global suppression. As a conservative consequence,
an attempt observed via both `get_logs` (`bounced`) and hard-bounce feedback
sets both `bounced_at` and `failed_at` and counts toward both hold thresholds
until a coordinated migration updates the SQL hold gates. The feedback feed starts
at its 90-day retention boundary and pages through hard/soft bounces, blocks,
drops and complaints. Its database cursor advances with a compare-and-swap
only after all events are durable; interruptions replay safely. Five pages
per refresh bound work and hold sending while a backlog remains. Soft failures
and message policy blocks hold review without globally blacklisting a valid
address. Hard bounces, complaints and unsubscribes remain recipient-wide blocks
across provider changes. Historical suppressions still require reconciliation.

The send adapter never retries an uncertain result or switches to Resend/SMTP.
It records one returned ID only after confirming its exact recipient, and
includes VakayGo's own visible opt-out and RFC8058 one-click headers. A 5xx,
network failure or malformed success pauses the campaign for reconciliation.
The scheduled sender uses the same provider-specific permission helper as manual
reservation and final dispatch: reviewed B2B records are supported for Sendcorex,
while Resend candidates still require explicit opt-in.
Migration 0014 also pauses existing campaign controls, preserves stages and
permissions, and adds no prospect permissions or send jobs.

The owned-inbox test on 2026-10-21 reached Gmail Inbox with SPF, exact-domain
DKIM and strict DMARC passing. Its provider ID was
`12c5aa7d-d1f7-430f-ba47-ad98e5d3ee6c`. This proves that test's authentication
and placement; it does not validate live application callbacks, production
configuration, historical suppressions or a campaign audience. Keep sending
paused until those checks and a reviewed release are complete.

## Scheduling and holds

The cron runs every 10 minutes and attempts at most one eligible invitation. Sending
is limited to known destination time zones, Monday–Friday 09:00–17:00 local time.
Unknown destinations hold. Both scheduled and administrator sends use the same
reservation and final dispatch gates; `force` cannot bypass them.

The candidate query only reads destinations that are inside their sending window
right now and that the country policy allows, so a destination that cannot be sent
to cannot fill the candidate window and stall the rest. Every destination slug in
`lib/island-flags.ts` must have a time zone (`lib/outreach-timezone.ts`) and a
country code (`lib/outreach-country-policy.ts`); a unit test fails otherwise.

### Country policy

Reviewed business permission (`business_outreach_permission`) is implied consent
from a published address. It is not used where the recipient's law requires prior
opt-in for marketing email to businesses:

- **Prior opt-in, never sent on business permission:** Greece, Spain, Italy,
  Croatia, Costa Rica. Changing this list is a code change in
  `lib/outreach-country-policy.ts` and migration SQL, after legal review.
- **Held until the owner releases them:** Martinique, Guadeloupe (French copy and
  a GDPR Art. 14 notice are still missing) and Colombia. Release with the
  environment variable `OUTREACH_RELEASED_COUNTRIES` (comma-separated ISO codes,
  for example `CO`). Only these three codes are accepted.
- Everything else is open. Puerto Rico and US Virgin Islands messages carry a
  solicitation line (CAN-SPAM).

A recipient's recorded explicit opt-in is honoured everywhere. The gate applies
when permission is recorded, in the cron candidate query, in the shared sender
before an attempt is reserved, and (prior opt-in list only) inside
`vakaygo_reserve_outreach_attempt`. An address that an earlier campaign already
emailed, or that opted out, for any listing is never invited again.

Daily stages are 18, 24, 32, 44 and 60 per rolling 24 hours, with at most 6 per hour and at
least 10 minutes between reservations. Reservations count even when a later send
fails. A unique campaign/address and campaign/listing reservation prevents
duplicates. Provider requests carry a stable idempotency key.

Any complaint in 7 days, uncertain transport, reservation older than 20 minutes,
unresolved delivery older than 24 hours, stale telemetry or missing prerequisites
holds sending. Provider rejection pauses the control. Never blindly retry an
uncertain outcome.

A bounce or a soft failure (soft bounce, block, rate limit) is first of all an
outcome for that one recipient, who is not written to again: an address gets one
attempt per campaign, and a hard bounce also suppresses it everywhere. The campaign
itself holds only when bad outcomes pass a limit:

| Outcome | Fewer than 50 accepted | 50 or more accepted |
|---|---|---|
| Bounces | 3 or more | 2% or more |
| Soft failures (Sendcorex) | 5 or more | 10% or more |

Counts run from the later of 7 days ago and the last recorded delivery review.
Recent bounces count even when the original acceptance is older than that. An
administrator who has looked at the bad addresses records a review in the campaign
panel ("Delivery holds and review", note required). That restarts the counts; it
does not enable sending, raise a stage, or remove anything from the report, and it
cannot clear a complaint, uncertain or unresolved-delivery hold. The limits are
constants in `lib/outreach-campaign-policy.ts` and are repeated in the dispatch
gate, the admin gate and `vakaygo_reserve_outreach_attempt` (migration 0020).

Promotion requires at least 72 hours in the stage and at least 50 accepted messages
from that stage in the last 7 days, each aged 24 hours and delivered or bounced.
There must be zero complaints, bounce rate below 2% and no failed delivery over the
full 7 days (a delivery review does not shorten this window), and complete fresh evidence.
Promotion is manual and advances only one stage. These are internal cautious
limits, not a promise of inbox placement or a replacement for provider policy.

## Evidence and opt-out

Attempts, deduplicated signed events, provider observations and sticky recipient
suppressions are separate records. Poll observations are labeled with their
observation time; they do not invent historical delivery timestamps. Provider
acceptance and receiving-server delivery do not prove a human read the message.

Signed invitation links record visits (including scanners) and carry a seven-day
first-party continuation cookie. An approved claim is associated only after the
normal authenticated ownership verification. The invitation grants no ownership
authority. Association does not prove causation or a booking conversion. Replies
continue to be reviewed in InboxHQ; they are not automatically counted here.

New and legacy opt-out links block the recipient globally and revoke permissions
across providers, including after listing deletion or address change. Do not
clear or bypass those blocks during a provider switch.

Opening an opt-out link (GET) only shows a confirmation page with an Unsubscribe
button; the opt-out is recorded on POST. Mail security scanners open every link in
a message, and would otherwise unsubscribe businesses that never asked. The mail
client's one-click request (RFC 8058, `List-Unsubscribe-Post`) is a POST and still
takes effect immediately.

Legacy records: migration 0020 turns the do-not-contact rows of the October 2026
per-listing run into address-level suppressions. The addresses that bounced or were
provider-suppressed in that run are only known to the mail provider; import them
once with `node scripts/import-legacy-outreach-suppressions.mjs` (dry run by
default, `--apply` to write). The provider keeps about 30 days of history, so run
it before mid-November 2026.

## Rollback

Pause through the current admin control first and inspect outstanding attempts.
Retain all evidence and suppression tables. Do not redeploy the legacy invitation
cron as a rollback while its schedule remains active: that older code does not
honor this release's campaign pause. Any provider/DNS cutover needs its own
reviewed rollback plan and preserved original records.

## Traveler inquiries on unclaimed listings

A traveler's availability inquiry (`listing_inquiries`) completes without a person:
the business gets one automatic notice with a private answer link, its answer is
emailed to the traveler, and a traveler who hears nothing gets one follow-up with
other listings to ask. The team inbox is copied on each step and does not need to
act. Nothing sent to the business carries the traveler's address or free-text
message. Schema: migration `0026_inquiry_automation`.

### The answer page

`https://vakaygo.com/answer/<token>` (`app/answer/[token]/route.ts`, copy in
`lib/inquiry-answer.ts`, en/es/fr by destination). It shows the listing name, the
dates and the party size, and asks "Yes, we can take them" (optional details up to
600 characters, and one phone number or email address the business wants passed
on) or "Not available".

- The token is 16 URL-safe characters (96 bits) of an HMAC of the inquiry id under
  the session secret. Only its SHA-256 is stored (`answer_token_hash`), and it stops
  working when the inquiry is no longer open (`openInquirySql`: 30 days, not closed,
  date not passed). Unknown and expired links get the same page.
- Never cached or indexed: `Cache-Control: private, no-store`, `X-Robots-Tag:
  noindex, nofollow`, `/answer` disallowed in `robots.txt`, no referrer. The route
  is outside `/api`, so it applies the shared rate limit itself; recording is
  refused when the shared limiter is unavailable.
- Opening the link records nothing (mail scanners open every link). The answer is
  recorded on POST, once: the first answer wins, closes the inquiry
  (`status='closed'`), and later visits show what was recorded plus the free claim
  link.
- The traveler is emailed the answer straight away (`sendInquiryAnswerToTraveler`):
  the business's words escaped and quoted as unverified, "This is not a booking,
  nothing is reserved, and no payment was taken". "Not available" includes up to
  three other listings. If that email fails, the cron below retries it for 7 days.

### How the business is told (one notice per inquiry)

1. **Email, when the listing has a reviewed address.** The inquiry route asks for
   the listing's one claim invitation after the response is sent, through
   `sendBusinessInterestOutreachEmail` and every gate above: reviewed permission for
   that listing, address and provider, suppression, country policy, local business
   hours, one message per address. An inquiry never widens a gate; it changes the
   copy (subject "A traveler asked about …", requested dates and party size, the
   answer link) and puts the listing first in the invitation queue. Every legal line
   stays, and replying to the message still works: replies arrive at
   `support@vakaygo.com` and are passed on by a person.
2. **Text message, when no email went out** (`server/inquiry-sms.ts`, policy and
   copy in `lib/inquiry-sms.ts`). One transactional text in a single 160-character
   segment: "VakayGo: a traveler asks if <business> can take <n> people on <dates>.
   Answer: <link> Reply STOP to opt out" (Spanish at Spanish-speaking destinations).
   No claim pitch, nothing about the traveler. Every gate must pass:
   - flag `inquiry_sms_enabled` (kill switch at `/admin/feature-flags`);
   - the inquiry is open and unanswered, the listing active and **unclaimed**, and
     the business has not opted out of outreach;
   - the listing phone resolves to an international number without guessing a
     country code (`internationalPhoneDigits`);
   - the number is in `INQUIRY_SMS_DESTINATIONS`: Antigua and Barbuda, Aruba, The
     Bahamas, Barbados, Belize, Bonaire, British Virgin Islands, Cayman Islands,
     Curaçao, Dominica, Dominican Republic, Grenada, Jamaica, Mexico, St. Kitts and
     Nevis, St. Lucia, St. Vincent and the Grenadines, Trinidad and Tobago, Turks and
     Caicos. Never the United States or Canada (including Puerto Rico and the US
     Virgin Islands: any +1 number whose area code is not listed is treated as one),
     never a prior-opt-in country (Greece, Spain, Italy, Croatia, Costa Rica), never
     a held one (Martinique, Guadeloupe, Colombia). The list is code, not a setting;
   - Monday to Saturday, 09:00 to 18:00 at the destination. Outside that the
     inquiry stays `queued` and the cron sends it in the next window;
   - one text per inquiry, and one per phone number per 30 days
     (`inquiry_sms_recipients`);
   - the number is not suppressed. Twilio refusals 21610 (the recipient replied
     STOP), 21211 (invalid number) and 21614 (not a mobile) suppress it for good.
     There is no inbound webhook: a STOP reply is handled by Twilio, and we learn of
     it from 21610 on the next attempt, 30 days or more later;
   - the durable daily budget `inquiry_sms` (25 a day, `lib/usage-budget-policy.ts`).
     When it is spent the inquiry goes back to the queue for the next day.

   The outcome is on the inquiry: `business_notice_channel` (`sms`/`email`),
   `business_notice_status` (`queued`, `sending`, `sent`, `skipped:<gate>`,
   `failed:<reason>`) and `business_notice_at`. A text that fails or is skipped
   never fails the traveler's request. A timeout is recorded as `failed:uncertain`
   and never retried, because the text may have been delivered. The cron also
   marks a send claim older than 45 minutes as `failed:uncertain`, retaining its
   phone reservation. A dry run reports the number of these claims. Only inquiries made
   after this release are ever queued; older ones are never texted.
3. **WhatsApp, one tap, for the team.** The team alert still carries a `wa.me` link
   with the request written in the destination's language, now including the answer
   link. Nothing is sent until a person presses send.

Delivery needs `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` and `TWILIO_PHONE_NUMBER`,
SMS geo permissions enabled in the Twilio console for each destination country
above (a disabled country is recorded as `failed:twilio_21408` and tried again once a
day while the inquiry is open, as is `skipped:phone_not_international`), and a sender number
that can send international SMS.

### The traveler follow-up

`/api/cron/inquiry-automation` (every 30 minutes, `?dryRun=1` counts only) sends
queued texts, retries answer emails, and emails a traveler **once** when an open
inquiry has had no answer after 48 hours, or after 12 hours when the requested date
is within two days (`server/inquiry-followup.ts`, kill switch
`inquiry_followup_enabled`). The email says we have not heard back and lists up to
three other active listings of the same type at the same destination: claimed
businesses first, then the best rated. Apply migration 0027 before deploying the
email delivery code. The new inquiry creation function enrolls new inquiries in
the delivery ledger. Existing inquiries retain their previous markers and are
excluded from automatic answer and follow-up delivery. Review their provider
records before contacting a traveler about an older inquiry.

The ledger retains the first attempt, provider acceptance, and the outbound
payload's SHA-256. It does not store a copy of the email. A claim can be retried
after 45 minutes with the original Resend idempotency key, within 22 hours of the
first attempt and only with an unchanged payload. An expired claim or a payload
conflict requires manual review. A stored provider acceptance records that the
provider accepted the message. Check provider events for delivery or bounce.

The admin flag `inquiry_traveler_email_enabled` pauses both direct answer email
and scheduled answer and follow-up email. Business answers are still recorded.
The pause blocks new claims and provider authorization, preserves existing
claims, and allows an already authorized result to be recorded. It leaves the
separate follow-up and SMS controls in place. Dry runs still count due rows.
Before changing releases with delivery paused, allow requests already
authorized to finish. Keep migration 0027 and the delivery ledger on rollback.

When the provider refuses the health check, `outreach_campaign_control.health_reason`
now records `sendcorex_rejected_<status>[_<provider error code>]` (for example
`sendcorex_rejected_401_invalid_api_key`) instead of the bare
`sendcorex_request_rejected`. The attempt ledger keeps the stable code.
