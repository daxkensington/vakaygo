# Phuket operator setup pilot

## Scope

The English and Thai form lets a business register interest and optionally prepare a private service profile. Operators can complete every step online. Registration creates no account, live listing, booking, payment or permission for a wider campaign. No welcome email is needed.

Use these links for businesses who want to sign up.

| Audience | Path |
| --- | --- |
| A business arriving directly | `/for-businesses/phuket` |
| A partner sharing with Thai-speaking members | `/for-businesses/phuket?via=partner&lang=th` |
| A partner sharing with English-speaking members | `/for-businesses/phuket?via=partner&lang=en` |
| A peer referral | `/for-businesses/phuket?via=referral` |

The source describes how someone found the form. It does not identify the referrer or establish marketing permission. Never add a contact address to the link.

## Self-service workflow

1. The operator describes a service or enters it manually. The AI can extract a service title, explicit THB price, unit and guest capacity. The software checks the draft against the description. The operator reviews the fields, corrects them and confirms accuracy separately from the pilot email consent. They can skip the profile.
2. The setup guide answers common questions in English and Thai. AI selects a topic and VakayGo supplies reviewed instructions. The guide sends only the question or service description, language and market to the configured model. It filters common sensitive details before processing. Keep private information out of free text. The guide uses the shared concierge budget. Topic buttons and manual entry remain available without the model.
3. The form stores the first request per normalized email, including any confirmed profile. Draft text and questions are not stored in the waitlist. Repeat submissions preserve the existing registration. For corrections or opt-outs, use the published support address. Check ownership before any changes. Use **Business outreach → Record an opt-out received by reply or phone** to suppress further contact.
4. **Business onboarding → Phuket registrations** groups service information by completeness. This is a private intake list. The admin view excludes suppressed addresses and hides contact details and service fields outside 09:00–17:00 Bangkok time on weekdays. A pilot registration alone never triggers a follow-up or enables a listing.

## Release checks

Apply migration `0033_pilot_service_profile` before publishing. It adds a nullable JSON field on the waitlist for a reviewed service. Existing records remain unchanged. The form version, language, service category and referral channel stay in the source field. A registration is limited to email contact about the Phuket pilot during the stated hours.

Before offering sales, verify ownership, local prices and actual availability, provider eligibility, refunds, reconciliation and settlement. AI has no authority to approve ownership, accept terms, set active prices or move funds.

For existing destinations, use the guide on the operator dashboard or setup page. Owners can fill blank fields from another eligible listing under the same account. They review the company name, country, address and representative and accept terms for the target listing. Existing reminders and opt-out rules still apply.
