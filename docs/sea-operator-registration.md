# Southeast Asia business registration

Start at the [country picker](https://vakaygo.com/for-businesses/southeast-asia). It covers 11 countries. A missing or unknown `market` leaves the form unselected. Choose the business’s specific destination when listed. Elsewhere in Indonesia, choose the time zone where the service operates so the local contact hours match.

## Registration links

English is the default. The links below open the local language where available. Use `lang=en` for English. An unsupported language falls back to English.

| Country or time zone | Registration form | Local time zone |
| --- | --- | --- |
| Brunei | [English](https://vakaygo.com/for-businesses/southeast-asia?market=brunei&lang=en) | Asia/Brunei |
| Cambodia | [English](https://vakaygo.com/for-businesses/southeast-asia?market=cambodia&lang=en) | Asia/Phnom_Penh |
| Western Indonesia (WIB) | [Indonesian](https://vakaygo.com/for-businesses/southeast-asia?market=indonesia-west&lang=id) | Asia/Jakarta |
| Central Indonesia (WITA) | [Indonesian](https://vakaygo.com/for-businesses/southeast-asia?market=indonesia-central&lang=id) | Asia/Makassar |
| Eastern Indonesia (WIT) | [Indonesian](https://vakaygo.com/for-businesses/southeast-asia?market=indonesia-east&lang=id) | Asia/Jayapura |
| Laos | [English](https://vakaygo.com/for-businesses/southeast-asia?market=laos&lang=en) | Asia/Vientiane |
| Malaysia | [English](https://vakaygo.com/for-businesses/southeast-asia?market=malaysia&lang=en) | Asia/Kuala_Lumpur |
| Myanmar | [English](https://vakaygo.com/for-businesses/southeast-asia?market=myanmar&lang=en) | Asia/Yangon |
| Philippines | [English](https://vakaygo.com/for-businesses/southeast-asia?market=philippines&lang=en) | Asia/Manila |
| Singapore | [English](https://vakaygo.com/for-businesses/southeast-asia?market=singapore&lang=en) | Asia/Singapore |
| Thailand | [Thai](https://vakaygo.com/for-businesses/southeast-asia?market=thailand&lang=th) | Asia/Bangkok |
| Timor-Leste | [English](https://vakaygo.com/for-businesses/southeast-asia?market=timor-leste&lang=en) | Asia/Dili |
| Vietnam | [Vietnamese](https://vakaygo.com/for-businesses/southeast-asia?market=vietnam&lang=vi) | Asia/Ho_Chi_Minh |

The existing destination links keep their original registration records and consent scope.

| Destination | Registration form | Local time zone |
| --- | --- | --- |
| Phuket | [Thai pilot](https://vakaygo.com/for-businesses/phuket?lang=th) | Separate pilot rules |
| Krabi | [Thai](https://vakaygo.com/for-businesses/southeast-asia?market=krabi&lang=th) | Asia/Bangkok |
| Koh Samui | [Thai](https://vakaygo.com/for-businesses/southeast-asia?market=koh-samui&lang=th) | Asia/Bangkok |
| Bangkok | [Thai](https://vakaygo.com/for-businesses/southeast-asia?market=bangkok&lang=th) | Asia/Bangkok |
| Bali | [Indonesian](https://vakaygo.com/for-businesses/southeast-asia?market=bali&lang=id) | Asia/Makassar |
| Da Nang | [Vietnamese](https://vakaygo.com/for-businesses/southeast-asia?market=da-nang&lang=vi) | Asia/Ho_Chi_Minh |

Append `&via=partner` or `&via=referral` only when that source applies. Keep contact details out of URLs and guide questions. Social previews omit attribution and private fields. The sitemap lists the regional picker and the separate Phuket pilot.

## Follow a request

- Phuket keeps its tours and transfers pilot with private service drafts.
- The 18 regional choices collect private interest only. Each request covers setup email for the chosen market. Registration triggers no outbound message and grants no permission for a newsletter, claim invitation or another market.
- A duplicate normalized email within a market leaves the original request intact. A business operating in multiple markets can register separately for each. A Bali request does not imply consent for Central Indonesia or vice versa.
- After registration, an operator can copy a referral link for the same market and language. It opens a blank form. The other business decides whether to register and consent.
- Staff can open [regional requests](https://www.vakaygo.com/admin/onboarding/southeast-asia) and select the market. Suppressed addresses are excluded. Contact and business names and email are visible only Monday through Friday from 09:00 to 17:00 local time, subject to the existing rest day and sending rules.
- Registration does not establish ownership, publish a listing or enable checkout. Use the existing verification and activation process. Owners save rate edits and separately confirm the latest price summary. AI guidance cannot confirm prices on their behalf.

## Release checks

The expansion reuses the `regional_interest` table from migration 0034 and its unique index on market and email. It needs no additional migration. Verify the schema with `npm run db:check`. The Phuket waitlist remains separate.

Run `npm test -- run tests/unit/regional-metadata.test.ts tests/unit/regional-registration.test.tsx tests/unit/regional-interest.test.ts`. Exercise duplicate signups, suppression and time boundaries with synthetic records in a test database. Check each Indonesian time zone separately. In production, verify public links, language switching and anonymous access denial on the staff endpoint without submitting registrations.
