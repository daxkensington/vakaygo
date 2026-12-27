// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BOOKABLE_PRICE_UNITS } from "@/lib/listing-price-units";
import { getOperatorPayoutListings } from "@/server/payout-profiles";

const query = vi.hoisted(() => vi.fn());
vi.mock("@neondatabase/serverless", () => ({ neon: () => ({ query }) }));

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "postgres://demo@example.invalid/db");
  query.mockReset().mockResolvedValue([]);
});
afterEach(() => { vi.unstubAllEnvs(); });

it("scopes price actions to current verified owners in the existing payout read", async () => {
  const row = { listing_id: "tour", claim_verified: true, price_action: "review" };
  query.mockResolvedValueOnce([row, { ...row, price_action: "edit" }, { ...row, price_action: null }, { ...row, claim_verified: false }]);
  const listings = await getOperatorPayoutListings("owner", 0);
  expect(query).toHaveBeenCalledExactlyOnceWith(expect.any(String), ["owner", 0, BOOKABLE_PRICE_UNITS]);
  const [sql] = query.mock.calls[0];
  for (const guard of [
    "WHERE l.operator_id = $1", "p.operator_id = l.operator_id", "n.operator_id = l.operator_id",
    "u.id=l.operator_id", "u.session_version=$2", "u.email_verified", "u.role IN ('operator','admin')",
    "p.status='pending_review'", "p.revoked_at IS NULL", "n.listing_id IS NOT NULL", "n.suspended_at IS NULL",
    "n.stripe_account_id IS NULL", "l.status='active'", "i.is_active", "NOT vakaygo_listing_price_current(l.id)",
    "l.price_amount>0", "l.price_currency ~ '^[A-Z]{3}$'", "l.price_unit=ANY($3::text[])",
  ]) expect(sql).toContain(guard);
  expect(listings.map(listing => listing.priceAction)).toEqual(["review", "edit", undefined, undefined]);
  expect(listings[2]).not.toHaveProperty("priceAction");
  expect(listings[3]).not.toHaveProperty("priceAction");
});

it.each([undefined, -1, NaN])("leaves profile reads unchanged without a valid session version (%s)", async version => {
  await getOperatorPayoutListings("owner", version);
  expect(query).toHaveBeenCalledExactlyOnceWith(expect.not.stringContaining("price_action"), ["owner"]);
});
