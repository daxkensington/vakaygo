// @vitest-environment node
import { randomInt, randomUUID } from "node:crypto";
import { neon } from "@neondatabase/serverless";
import { expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ ok: true, userId: "", sessionVersion: 0, role: "operator" }));
vi.mock("@/server/admin-auth", () => ({ requireOperator: async () => session }));
vi.mock("@/lib/revalidate-listing", () => ({ revalidateListing: vi.fn() }));
import { GET, POST } from "@/app/api/operator/listings/[listingId]/price-confirmation/route";
import { GET as review, PATCH as update } from "@/app/api/operator/listings/[listingId]/calendar-capacity/route";
import { revalidateListing } from "@/lib/revalidate-listing";

const dbTest = it.skipIf(process.env.VAKAYGO_TERMS_DB_TESTS !== "true");

function fixtureDb() {
  const url = new URL(process.env.DATABASE_URL!);
  if (!["localhost", "127.0.0.1"].includes(url.hostname) || url.pathname !== "/vakaygo_test" || url.username !== "audit") {
    throw new Error("Disposable fixture database required");
  }
  return neon(process.env.DATABASE_URL!);
}

dbTest("requires a current owner and an exact saved price, then returns the receipt and history", async () => {
  const db = fixtureDb();
  const owner = randomUUID(), listingId = randomUUID();
  const context = { params: Promise.resolve({ listingId }) };
  const read = () => GET(new Request("https://example.invalid"), context);
  const post = (version: string) => POST(new Request("https://example.invalid", {
    method: "POST", body: JSON.stringify({ version, priceAmount: "0.01", operatorId: owner }),
  }), context);
  try {
    await db`INSERT INTO users(id,email,role,email_verified) VALUES(${owner},${owner+"@example.invalid"},'operator',true)`;
    await db`INSERT INTO listings(id,operator_id,island_id,type,title,slug,status,price_amount,price_currency,price_unit)
      VALUES(${listingId},${owner},900001,'tour','Price review test',${listingId},'draft',85,'USD','person')`;
    session.userId = owner;
    const first = await (await read()).json();
    expect(first).toMatchObject({ current: false, priceAmount: "85.00", history: [], confirmedAt: null, overrides: [], transferCapacity: null });
    expect((await review(new Request("https://example.invalid"), context)).status).toBe(404);
    session.userId = randomUUID();
    expect((await read()).status).toBe(404);
    expect((await post(first.version)).status).toBe(404);
    session.userId = owner;
    session.sessionVersion++;
    expect((await post(first.version)).status).toBe(404);
    session.sessionVersion--;
    await db`INSERT INTO availability(listing_id,date,spots,spots_remaining,price_override)
      VALUES(${listingId},current_date+12,5,5,95)`;
    expect((await post(first.version)).status).toBe(409);
    const latest = await (await read()).json();
    expect(latest.overrides).toMatchObject([{ price: "95.00" }]);
    expect((await post(latest.version)).status).toBe(200);
    expect(revalidateListing).toHaveBeenCalledWith(listingId);
    const confirmed = await (await read()).json();
    expect(confirmed).toMatchObject({ current: true, history: [{ priceAmount: "85.00", priceUnit: "person", priceCurrency: "USD" }] });
    expect(Date.parse(confirmed.expiresAt) - Date.parse(confirmed.confirmedAt)).toBe(90 * 86400_000);
  } finally {
    await db`DELETE FROM availability WHERE listing_id=${listingId}`;
    await db`DELETE FROM listings WHERE id=${listingId}`;
    await db`DELETE FROM users WHERE id=${owner}`;
  }
});

dbTest("only raises selected, unchanged transfer dates and preserves the confirmed price and overrides", async () => {
  const db = fixtureDb();
  const owner = randomUUID(), traveler = randomUUID(), listingId = randomUUID();
  const island = randomInt(1_650_000_000, 1_660_000_000), claim = randomUUID(), proof = randomUUID();
  const context = { params: Promise.resolve({ listingId }) };
  const prices = async () => (await GET(new Request("https://example.invalid"), context)).json();
  const preview = () => review(new Request("https://example.invalid"), context);
  const save = (days: { date: string; spots: number }[], maxGuests = 4) => update(new Request("https://example.invalid", {
    method: "PATCH", body: JSON.stringify({ maxGuests, days }),
  }), context);
  const inventory = () => db`SELECT date::date::text AS date, spots, spots_remaining, is_blocked, price_override
    FROM availability WHERE listing_id=${listingId} ORDER BY date,id`;
  try {
    // Choose a destination whose local day differs from the database session's day.
    const [market] = await db`INSERT INTO islands(id,slug,name,country,timezone,is_active)
      VALUES(${island},${listingId},'Capacity test','Canada',
        CASE WHEN (now() AT TIME ZONE 'Pacific/Kiritimati')::date=current_date THEN 'Pacific/Pago_Pago' ELSE 'Pacific/Kiritimati' END,true)
      RETURNING (now() AT TIME ZONE timezone)::date::text AS today`;
    const day = (offset: number, spots = 1) => ({
      date: new Date(Date.parse(market.today) + offset * 86_400_000).toISOString().slice(0, 10), spots,
    });
    await db`INSERT INTO users(id,email,role,email_verified) VALUES
      (${owner},${owner+"@example.invalid"},'operator',true),(${traveler},${traveler+"@example.invalid"},'traveler',true)`;
    await db`INSERT INTO listings(id,operator_id,island_id,type,title,slug,status,price_amount,price_currency,price_unit,max_guests,cancellation_policy)
      VALUES(${listingId},${owner},${island},'transfer','Capacity test',${listingId},'active',85,'USD','trip',4,'moderate')`;
    await db`INSERT INTO listing_trusted_contacts(listing_id,original_operator_id,phone,source,source_reference)
      VALUES(${listingId},${owner},'+14735550123','synthetic','transfer-capacity')`;
    await db`INSERT INTO listing_claims(id,listing_id,operator_id,status,contact_name,contact_phone)
      VALUES(${claim},${listingId},${owner},'approved','Synthetic owner','+14735550123')`;
    await db`INSERT INTO listing_claim_verifications(id,listing_id,operator_id,claim_id,target_phone,service_sid,provider_account_id,provider_verification_id,status,provider_approved_at,verified_at)
      VALUES(${proof},${listingId},${owner},${claim},'+14735550123','VA_capacity','AC_capacity',${"VE_"+proof},'verified',now(),now())`;
    await db`INSERT INTO listing_onboarding(listing_id,operator_id,verified_claim_id,business_legal_name,business_country,business_address,representative_name,
      authority_accepted_at,terms_version,terms_accepted_at,stripe_account_id,provider_environment,platform_account_id,provider_country,
      charges_enabled,payouts_enabled,details_submitted,card_payments_active,transfers_active,provider_checked_at,activated_at)
      SELECT ${listingId},${owner},${proof},'Synthetic transfer','CA','123 Synthetic Road','Synthetic owner',now(),vakaygo_operator_terms_version(),
        now(),${"acct_"+proof.replaceAll("-","")},environment,platform_account_id,'CA',true,true,true,true,true,now(),now()
      FROM booking_provider_config WHERE id=true`;
    // One of the two rows for day 3 is blocked. Day 7 has depleted inventory without a booking.
    await db`INSERT INTO availability(listing_id,date,spots,spots_remaining,is_blocked,price_override)
      SELECT ${listingId},${market.today}::date+d,n,CASE WHEN d=7 THEN 1 ELSE n END,d=2 OR (d=3 AND n=2),CASE WHEN d=10 THEN 95 END
      FROM (VALUES (-1,1),(0,1),(2,1),(3,1),(3,2),(4,2),(5,4),(6,0),(7,2),(8,1),(10,2),(89,3),(90,1)) AS calendar(d,n)`;
    await db`SELECT vakaygo_confirm_listing_price(id,operator_id,price_version) FROM listings WHERE id=${listingId}`;
    await db`INSERT INTO bookings(booking_number,traveler_id,operator_id,listing_id,start_date,guest_count,subtotal,service_fee,total_amount,currency,payment_method,transfer_vehicle_type,transfer_round_trip)
      VALUES(${"cap-"+listingId.slice(0,10)},${traveler},${owner},${listingId},${day(4).date},1,85,0,85,'USD','card','sedan',false)`;

    session.userId = owner;
    const before = await inventory();
    const receipt = await prices();
    expect(receipt).toMatchObject({ current: true, overrides: [{ price: "95.00" }],
      transferCapacity: { maxGuests: 4, days: 4, lowestSpots: 1 } });
    const selected = [day(10, 2), day(89, 3)];
    const remaining = [day(0), day(8)];
    expect(await (await preview()).json()).toEqual({ listingId, maxGuests: 4, days: [...remaining, ...selected] });

    const unavailable = async () => {
      expect((await preview()).status).toBe(404);
      expect((await save(selected)).status).toBe(404);
    };
    session.userId = randomUUID();
    await unavailable();
    session.userId = owner;
    session.sessionVersion++;
    await unavailable();
    session.sessionVersion--;
    await db`UPDATE listing_onboarding SET suspended_at=now() WHERE listing_id=${listingId}`;
    await unavailable();
    expect((await prices()).transferCapacity).toBeNull();
    await db`UPDATE listing_onboarding SET suspended_at=NULL WHERE listing_id=${listingId}`;
    await db`UPDATE islands SET is_active=false WHERE id=${island}`;
    await unavailable();
    await db`UPDATE islands SET is_active=true WHERE id=${island}`;

    expect((await save([day(8), day(8)])).status).toBe(400);
    expect((await save(selected, 5)).status).toBe(409);
    for (const invalid of [day(-1), day(2), day(3), day(4, 2), day(7, 2), day(8, 2), day(90)]) {
      expect((await save([day(10, 2), invalid])).status, invalid.date).toBe(409);
    }
    expect(await inventory()).toEqual(before);
    expect(await (await save(selected)).json()).toEqual({ listingId, maxGuests: 4, days: remaining, updated: 2 });
    expect((await save(selected)).status).toBe(409);
    expect(await inventory()).toEqual(before.map(row => selected.some(d => d.date === row.date)
      ? { ...row, spots: 4, spots_remaining: 4 } : row));
    expect(await prices()).toEqual({ ...receipt, transferCapacity: { maxGuests: 4, days: 2, lowestSpots: 1 } });

    // Both clients saw the same preview. Only one can raise that date.
    const simultaneous = await Promise.all([save([day(8)]), save([day(8)])]);
    expect(simultaneous.map(r => r.status).sort()).toEqual([200, 409]);
    expect((await prices()).transferCapacity).toEqual({ maxGuests: 4, days: 1, lowestSpots: 1 });

    await db`UPDATE listing_claim_verifications SET revoked_at=now() WHERE id=${proof}`;
    await unavailable();
    expect((await prices()).transferCapacity).toBeNull();
  } finally {
    session.sessionVersion = 0;
    await db`DELETE FROM booking_mail_outbox WHERE booking_id IN (SELECT id FROM bookings WHERE listing_id=${listingId})`;
    await db`DELETE FROM bookings WHERE listing_id=${listingId}`;
    await db`DELETE FROM availability WHERE listing_id=${listingId}`;
    await db`DELETE FROM listings WHERE id=${listingId}`;
    await db`DELETE FROM users WHERE id IN (${owner},${traveler})`;
    await db`DELETE FROM islands WHERE id=${island} AND slug=${listingId}`;
  }
}, 30_000);
