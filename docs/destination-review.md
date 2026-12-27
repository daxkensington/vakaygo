# Reviewing a new destination batch

Prepare a local JSON file outside the repository and run the following command from the checkout with `DATABASE_URL` in the environment. The script reads the directory and import queue in one read-only transaction. It makes no provider requests and writes no records.

```sh
npx tsx scripts/review-destinations.ts Directory-review.json
```

The file contains proposed destinations and two lists of businesses. Put a business in `candidates` only when there is a single place ID to check. Put missing or ambiguous matches in `unresolved`. Use the operating business's website as the source. Do not include raw contacts, credentials, guest information or prices.

```json
{
  "asOf": "2026-12-27",
  "mode": "private_review",
  "marketStatus": "inactive",
  "outreach": false,
  "bookings": false,
  "markets": [
    {
      "slug": "phuket",
      "name": "Phuket",
      "country": "Thailand",
      "iso": "TH",
      "region": "Southeast Asia",
      "timezone": "Asia/Bangkok",
      "currency": "THB",
      "is_active": false
    }
  ],
  "candidates": [],
  "unresolved": [
    {
      "destination_slug": "phuket",
      "name": "Example Tours",
      "type": "tour",
      "source": "https://example.org/",
      "reason": "Needs a place match"
    }
  ]
}
```

For a single match, replace the unresolved item's `reason` with `place_id`, a positive unique `position`, and `status` set to `review`. Move that item to `candidates`. Positions express a proposed local order only. The database queue uses its own global positions.

## Interpreting the report

- Exit 0 means the comparison found no conflicts or unresolved items. A match still needs identity, geographic and operating status checks.
- Exit 2 means a destination, business or place match needs review. The report identifies possible duplicates by position. A shared domain may belong to several legitimate branches. Check both records before proceeding.
- Exit 1 means the file, connection or query failed. Database and provider credentials are never needed in the file.
- The minimum run count assumes each candidate without a conflict takes one slot. Allow for existing markets, retries and the monthly cap.

## After the review

1. Match the official business and branch to the place, verify the local service area and category, and check current operating status, source attribution and a usable image. Keep uncertain matches out of the import queue.
2. Validate destination content, travel routes, local time and currency. Verify country and permission handling separately before considering invitations. Keep contacts opted out or suppressed where applicable. Follow the existing local weekday campaign window.
3. Follow the established directory import and claim process. Only publish when the destination has usable local inventory. Adding a region to the directory view does not activate a market.
4. Owners confirm current rates, inclusions and availability. Check identity, payouts, fees, refunds and settlement before enabling paid bookings. The AI guide has no approval authority.
