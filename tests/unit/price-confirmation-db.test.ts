// @vitest-environment node
import { randomUUID } from "node:crypto";
import { neon } from "@neondatabase/serverless";
import { expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ ok: true, userId: "", sessionVersion: 0, role: "operator" }));
vi.mock("@/server/admin-auth", () => ({ requireOperator: async () => session }));
vi.mock("@/lib/revalidate-listing", () => ({ revalidateListing: vi.fn() }));
import { GET, POST } from "@/app/api/operator/listings/[listingId]/price-confirmation/route";
import { revalidateListing } from "@/lib/revalidate-listing";

it.skipIf(process.env.VAKAYGO_TERMS_DB_TESTS !== "true")("requires a current owner and an exact saved price, then returns the receipt and history", async () => {
  const url = new URL(process.env.DATABASE_URL!);
  if (!["localhost", "127.0.0.1"].includes(url.hostname) || url.pathname !== "/vakaygo_test" || url.username !== "audit") {
    throw new Error("Disposable fixture database required");
  }
  const db = neon(process.env.DATABASE_URL!);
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
    expect(first).toMatchObject({ current: false, priceAmount: "85.00", history: [], confirmedAt: null, overrides: [] });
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
