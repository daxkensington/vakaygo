// @vitest-environment node
import { neon, type NeonQueryFunction } from "@neondatabase/serverless";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/neon-http";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { listings } from "@/drizzle/schema";
vi.mock("@/server/admin-auth", () => ({ requireOperator: async () => ({ ok: true, userId: "owner", role: "operator" }), assertListingOwnership: async () => ({ ok: true }) }));
import { GET, POST } from "@/app/api/availability/route";
import { extendClaimedAvailability, spotsFollowGroupSize } from "@/server/listing-availability";

const enabled = process.env.VAKAYGO_AVAILABILITY_DB_TESTS === "true";
const listingId = "17000000-0000-4000-8000-000000000001";
const unclaimedId = "17000000-0000-4000-8000-000000000002";
const sizeId = "17000000-0000-4000-8000-000000000003";
const operatorId = "16000000-0000-4000-8000-000000000017";
let db: NeonQueryFunction<false, false>;

describe.skipIf(!enabled)("rolling availability against isolated PostgreSQL", () => {
  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL || "http://invalid");
    const local = url.hostname === "127.0.0.1" && url.port === "5498";
    const hosted = process.env.CI === "true" && process.env.VAKAYGO_CI_DATABASE_PROXY === "1"
      && ["127.0.0.1", "localhost"].includes(url.hostname) && url.port === "5432";
    if ((!local && !hosted) || url.pathname !== "/vakaygo_test" || url.username !== "audit") {
      throw new Error("Owned audit or hosted disposable PostgreSQL required");
    }
    db = neon(process.env.DATABASE_URL!);
    await db`INSERT INTO islands(id,slug,name,country) VALUES(995017,'rolling-availability-fixture','Rolling availability fixture','Grenada')`;
    await db`INSERT INTO users(id,email,role,email_verified) VALUES(${operatorId},'rolling-availability@example.invalid','operator',true)`;
    await db`INSERT INTO listings(id,operator_id,island_id,type,title,slug,status,price_amount,price_currency,price_unit,max_guests,cancellation_policy)
      VALUES(${listingId},${operatorId},995017,'tour','Rolling claimed fixture','rolling-claimed-fixture','active',50,'USD','person',4,'moderate'),
            (${unclaimedId},${operatorId},995017,'tour','Rolling unclaimed fixture','rolling-unclaimed-fixture','active',50,'USD','person',4,'moderate')`;
    await db`INSERT INTO listing_claims(id,listing_id,operator_id,status,contact_name,contact_phone)
      VALUES('30000000-0000-4000-8000-000000000017',${listingId},${operatorId},'approved','Synthetic owner','+14735550117')`;
    await db`INSERT INTO listing_claim_verifications(id,listing_id,operator_id,claim_id,target_phone,service_sid,provider_account_id,provider_verification_id,status,provider_approved_at,verified_at)
      VALUES('40000000-0000-4000-8000-000000000017',${listingId},${operatorId},'30000000-0000-4000-8000-000000000017','+14735550117','VA_rolling','AC_rolling','VE_rolling','verified',now(),now())`;
    await db`INSERT INTO listing_onboarding(listing_id,operator_id,verified_claim_id) VALUES(${listingId},${operatorId},'40000000-0000-4000-8000-000000000017')`;
    await db`INSERT INTO availability(listing_id,date,spots,spots_remaining,price_override,is_blocked)
      VALUES(${listingId},(current_date+1)::timestamp,4,4,null,false),(${listingId},(current_date+2)::timestamp,7,3,123.45,true)`;
    await db`DELETE FROM availability WHERE listing_id=${listingId} AND date::date=current_date+1`;
  });

  afterAll(async () => {
    if (!db) return;
    await db`DELETE FROM listings WHERE id IN (${listingId},${unclaimedId},${sizeId})`;
    await db`DELETE FROM users WHERE id=${operatorId}`;
    await db`DELETE FROM islands WHERE id=995017`;
  });

  it("extends only claimed tails and preserves every existing calendar choice", async () => {
    const first = await extendClaimedAvailability();
    expect(first.candidates).toBeGreaterThanOrEqual(1);
    expect(first.opened).toBeGreaterThanOrEqual(87);
    const rows = await db`SELECT date::date AS day,spots,spots_remaining,price_override,is_blocked FROM availability WHERE listing_id=${listingId} ORDER BY date`;
    expect(rows).toHaveLength(88);
    expect(rows[0].spots).toBe(7);
    expect(rows[0].spotsRemaining ?? rows[0].spots_remaining).toBe(3);
    expect(rows[0].priceOverride ?? rows[0].price_override).toBe("123.45");
    expect(rows[0].isBlocked ?? rows[0].is_blocked).toBe(true);
    expect(await db`SELECT 1 FROM availability WHERE listing_id=${listingId} AND date::date=current_date+1`).toEqual([]);
    expect(await db`SELECT spots FROM availability WHERE listing_id=${listingId} AND date::date=current_date+3`).toEqual([{ spots: 4 }]);
    expect(await db`SELECT 1 FROM availability WHERE listing_id=${listingId} AND date::date=current_date+89`).toHaveLength(1);
    expect(await db`SELECT 1 FROM availability WHERE listing_id=${listingId} AND date::date=current_date+90`).toEqual([]);
    expect(await db`SELECT 1 FROM availability WHERE listing_id=${unclaimedId}`).toEqual([]);
    await extendClaimedAvailability();
    expect(await db`SELECT count(*)::int AS count FROM availability WHERE listing_id=${listingId}`).toEqual([{ count: 88 }]);
  });

  it("keeps opening new days when one is blocked further ahead", async () => {
    // The last days of the window are not there yet, and the owner closed for a day half a year from now.
    await db`DELETE FROM availability WHERE listing_id=${listingId} AND date::date>current_date+80`;
    await db`INSERT INTO availability(listing_id,date,spots,spots_remaining,is_blocked) VALUES(${listingId},(current_date+180)::timestamp,4,4,true)`;
    await extendClaimedAvailability();
    expect(await db`SELECT count(*)::int AS count FROM availability WHERE listing_id=${listingId} AND date::date BETWEEN current_date+81 AND current_date+89 AND is_blocked=false`).toEqual([{ count: 9 }]);
    expect(await db`SELECT 1 FROM availability WHERE listing_id=${listingId} AND date::date BETWEEN current_date+90 AND current_date+179`).toEqual([]);
    // Inside the window a gap the owner left before a later day stays closed, as before.
    expect(await db`SELECT 1 FROM availability WHERE listing_id=${listingId} AND date::date=current_date+1`).toEqual([]);
    await db`DELETE FROM availability WHERE listing_id=${listingId} AND date::date>current_date+100`;
  });

  it("gives the owner back every day as it was saved while the listing cannot be booked, blocked days included", async () => {
    const [{ day, month }] = await db`SELECT (current_date+40)::text AS day, to_char(current_date+40,'YYYY-MM') AS month` as { day: string; month: string }[];
    const read = async () => (await (await GET(new Request(`https://vakaygo.com/api/availability?listingId=${listingId}&month=${month}&mode=manage`))).json()).availability.find((row: { date: string }) => row.date === day);
    const save = async (entry: Record<string, unknown>) => (await POST(new Request("https://vakaygo.com/api/availability", { method: "POST", body: JSON.stringify({ listingId, dates: [{ date: day, ...entry }] }) }))).status;
    expect((await GET(new Request(`https://vakaygo.com/api/availability?listingId=${listingId}&month=${month}`))).status).toBe(409);
    expect(await read()).toMatchObject({ spots: 4, spotsRemaining: 4, isBlocked: false });
    expect(await save({ spots: 4, isBlocked: true })).toBe(200);
    expect(await read()).toEqual({ date: day, spots: 4, spotsRemaining: 4, priceOverride: null, isBlocked: true });
    expect(await save({ spots: 4, priceOverride: "75", isBlocked: false })).toBe(200);
    expect(await read()).toMatchObject({ priceOverride: "75.00", isBlocked: false });
  });

  it("moves days with the automatic number to a new group size and leaves the owner's own numbers, the past and stays alone", async () => {
    const connection = drizzle(neon(process.env.DATABASE_URL!));
    await db`INSERT INTO listings(id,operator_id,island_id,type,title,slug,status,price_amount,price_currency,price_unit,cancellation_policy)
      VALUES(${sizeId},${operatorId},995017,'transport','Group size fixture','group-size-fixture','active',50,'USD','day','moderate')`;
    // Yesterday, two days with a guess (1 for a car, 10 for a tour), and a day the owner set to 7.
    await db`INSERT INTO availability(listing_id,date,spots,spots_remaining,is_blocked)
      SELECT ${sizeId},(current_date+d)::timestamp,s,s,false FROM (VALUES(-1,1),(0,1),(1,10),(2,7)) AS v(d,s)`;
    const spots = async () => (await db`SELECT spots,spots_remaining FROM availability WHERE listing_id=${sizeId} ORDER BY date`).map(row => [row.spots, row.spots_remaining]);
    const save = async (size: number, owner = operatorId) => {
      const unchanged = and(eq(listings.id, sizeId), eq(listings.operatorId, owner));
      return (await connection.batch([spotsFollowGroupSize(connection, sizeId, size, unchanged), connection.update(listings).set({ maxGuests: size }).where(unchanged).returning({ id: listings.id })]))[1];
    };
    expect(await save(4, "16000000-0000-4000-8000-000000000099")).toEqual([]);
    expect(await spots()).toEqual([[1, 1], [1, 1], [10, 10], [7, 7]]);
    expect(await save(4)).toEqual([{ id: sizeId }]);
    expect(await spots()).toEqual([[1, 1], [4, 4], [4, 4], [7, 7]]);
    await save(7); expect(await spots()).toEqual([[1, 1], [7, 7], [7, 7], [7, 7]]);
    await db`UPDATE listings SET type='stay' WHERE id=${sizeId}`;
    await save(2); expect(await spots()).toEqual([[1, 1], [7, 7], [7, 7], [7, 7]]);
    // For a tour only 10 can be a guess: a day set to 1 is the owner's own number.
    await db`UPDATE listings SET type='tour',max_guests=NULL WHERE id=${sizeId}`;
    await db`UPDATE availability SET spots=CASE WHEN date::date=current_date THEN 1 ELSE 10 END WHERE listing_id=${sizeId} AND date::date>=current_date`;
    await save(6); expect((await spots()).map(row => row[0])).toEqual([1, 1, 6, 6]);
  });
});
