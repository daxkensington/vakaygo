# Phuket operator setup pilot

## Scope

The English and Thai form accepts requests for a 15-minute call. The pilot has no public inventory, booking dates or payment route. Submitting the form does not create an account, prove ownership, schedule an appointment, send an email or grant campaign permission.

Once the page is published, use these links for people who want to sign up.

| Audience | Path |
| --- | --- |
| A business arriving directly | `/for-businesses/phuket` |
| A partner sharing with Thai-speaking members | `/for-businesses/phuket?via=partner&lang=th` |
| A partner sharing with English-speaking members | `/for-businesses/phuket?via=partner&lang=en` |
| A peer referral | `/for-businesses/phuket?via=referral` |

The source describes how someone found the form. It does not identify the referrer or establish marketing permission. Never add a contact address to the link.

## Review a request

1. Open **Business onboarding → Phuket setup requests** in admin. Refresh before contacting anyone. The oldest entries appear first. The view excludes suppressed addresses and hides contact names and email addresses outside 09:00–17:00 Monday through Friday in Bangkok.
2. Review prior replies and the team's follow-up records. A request is self-reported. Check that the person represents the business. Arrange a daytime call in the requested language if available. Use email only for the setup request.
3. Confirm one service with the owner. Ask for the current THB amount, unit, mandatory fees, two available dates, party size, pickup and cancellation terms. Keep financial information out of email. Do not promise sales, settlement or a launch date.
4. Record progress in the private tracker. This view lists registrations and does not track completed calls. If someone asks to stop, use **Business outreach → Record an opt-out received by reply or phone**. Refresh before any further review.

## Data and launch checks

The public route stores the first registration per normalized email in the existing waitlist table. The operator type, Phuket destination and versioned source distinguish pilot requests. The source records the form version, language, service and channel. Version 1 asks for email contact about the Phuket pilot only, during the daytime window above. The database creation time records when the request was received. Repeat submissions leave prior registrations intact, including other waitlist entries. Support handles corrections after checking ownership. No database migration or new credentials are needed.

Before offering sales, validate the destination and time zone, owner-confirmed local prices and calendar, payment currency, settlement eligibility, refunds and reconciliation. The currency display can retain a THB label when conversion is unavailable. This does not enable THB checkout or payouts.

For existing destinations, the operator dashboard offers a draft email for setup help and a shareable business link. On the short setup form, an authorized owner can fill blank company fields from another eligible listing under the same account. Only the legal name, registration country, address and representative can be reused. The owner must review the details and accept the terms on the target listing.
