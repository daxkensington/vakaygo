# Southeast Asia business registration

Use [the destination picker](https://vakaygo.com/for-businesses/southeast-asia) for private setup requests. It defaults to Krabi. Use a destination link when the market is already known.

| Destination | Path | Local language | Local working hours |
| --- | --- | --- | --- |
| Phuket | /for-businesses/phuket?lang=th | Thai | Existing pilot rules |
| Krabi | /for-businesses/southeast-asia?market=krabi&lang=th | Thai | Bangkok |
| Koh Samui | /for-businesses/southeast-asia?market=koh-samui&lang=th | Thai | Bangkok |
| Bangkok | /for-businesses/southeast-asia?market=bangkok&lang=th | Thai | Bangkok |
| Bali | /for-businesses/southeast-asia?market=bali&lang=id | Indonesian | Makassar |
| Da Nang | /for-businesses/southeast-asia?market=da-nang&lang=vi | Vietnamese | Ho Chi Minh City |

Use `lang=en` for English. Add `&via=partner` or `&via=referral` for that source. Keep contact details out of URLs and guide questions.

The sitemap lists the two public registration pages. Applications and service drafts stay private. After registration the business can copy a referral link for its market and language. This opens a blank form for the next business, which chooses whether to register and consent.

## Follow a request

- Phuket keeps its tours and transfers pilot with private service drafts.
- The other five destinations collect interest only. A contact consents to setup email for that destination. A duplicate normalized email within one destination leaves the original request intact. The same contact can register in another destination.
- Staff can open [regional requests](https://www.vakaygo.com/admin/onboarding/southeast-asia) and select the destination. Suppressed addresses are excluded. Contact and business names and email are visible only during the local working window from 09:00 to 17:00, subject to the existing rest day and sending rules. Registration triggers no outbound message.
- Registration does not establish ownership, publish a listing or enable checkout. Use the existing verification and activation process. Owners save rate edits and separately confirm the latest price summary. AI guidance cannot confirm prices on their behalf.

## Release checks

Run `npm run db:migrate` on the intended database with only migration 0034 pending before enabling this route. Check `npm run db:check` and verify the unique index on market and email. The new table is independent of the Phuket waitlist. An application rollback can leave registrations intact.

Exercise signups, suppression and time boundaries with synthetic records in a test database. In production, verify public links, language switching and anonymous access denial on the staff endpoint without submitting registrations.
