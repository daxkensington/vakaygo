import { OPEN_INQUIRY_DAYS, openInquirySql } from "@/lib/inquiry-relay";

// Sorting hints for listings that already passed the campaign gates. Ownership
// is checked independently when someone claims a listing. Uses aliases l and c.
export const claimInvitationOrder = `
ORDER BY coalesce((
    -- One indexed scan per listing. Use its strongest signal, regardless of inquiry count.
    SELECT min(CASE
      WHEN ${openInquirySql("q")} THEN CASE WHEN q.start_date < current_date + 7 THEN 0 ELSE 1 END
      WHEN q.business_answer IN ('available','unavailable')
        AND q.business_answered_at BETWEEN q.created_at AND now() THEN 2
    END)
    FROM listing_inquiries q WHERE q.listing_id=l.id
      AND q.created_at>now()-interval '${OPEN_INQUIRY_DAYS} days' AND q.created_at<=now()
  ), 3),
  CASE WHEN l.type IN ('tour','excursion','vip','transfer','spa') THEN 0 ELSE 1 END,
  -- Group the whole directory, including listings outside this campaign.
  -- An unclaimed, paused duplicate counts with its original.
  CASE WHEN c.recipient_email IN (
    SELECT lower(btrim(other.type_data->>'email'))
      FROM listings other
      JOIN users owner_account ON owner_account.id=other.operator_id
     WHERE nullif(btrim(other.type_data->>'email'),'') IS NOT NULL
     GROUP BY lower(btrim(other.type_data->>'email'))
    HAVING count(DISTINCT CASE WHEN other.status='paused' AND lower(owner_account.email)='unclaimed@vakaygo.com'
      THEN coalesce(nullif(other.type_data->>'duplicateOf',''),other.id::text)
      ELSE other.id::text END)>1
  ) THEN 1 ELSE 0 END,
  CASE WHEN coalesce(l.type_data->>'website','') ILIKE '%'||split_part(lower(btrim(l.type_data->>'email')),'@',2)||'%' THEN 0 ELSE 1 END,
  -- Some directory tours are places or infrastructure. Prefer evidence
  -- of an operator without excluding a museum or a small local business.
  CASE WHEN l.type NOT IN ('tour','excursion')
    OR (l.type_data->'googleTypes')::jsonb ?| ARRAY['travel_agency','tour_agency','tour_operator','amusement_park','dive_shop','boat_tour_agency']
    OR l.title ~* '(tours?[[:>:]]|charter|cruise|snorkel|div(e|ing)|scuba|excursi|adventur|aventur|kayak|sailing|transfer|safari|ziplin|boat|water[ -]?sport|paseo|buceo|plongée|croisière)'
    THEN 0 ELSE 1 END,
  l.review_count DESC NULLS LAST, l.avg_rating DESC NULLS LAST, l.id`;
