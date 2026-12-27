// @vitest-environment node
import { randomInt, randomUUID } from "node:crypto";
import { neon, type NeonQueryFunction } from "@neondatabase/serverless";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { OPERATOR_TERMS_VERSION } from "@/lib/operator-terms";
import { isRestDay } from "@/lib/outreach-timezone";

const state = vi.hoisted(() => ({ later: [] as (() => Promise<void>)[], adminId: "", send: vi.fn<(mail: { to: string; subject: string; html: string }) => Promise<void>>(async () => undefined) }));
vi.mock("next/server", async original => ({ ...await original<typeof import("next/server")>(), after: (task: () => Promise<void>) => { state.later.push(task); } }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/server/admin-auth", () => ({ requireAdmin: async () => ({ ok: true, userId: state.adminId }), requireUser: vi.fn() }));
vi.mock("@/server/mail-client", () => ({ sendEmail: state.send }));
// Every step below also holds while an open payment link cannot be closed.
vi.mock("@/server/booking-checkout-safety", async original => ({ ...await original<typeof import("@/server/booking-checkout-safety")>(), expireListingPendingCheckouts: async () => { throw new Error("synthetic provider timeout"); } }));
vi.mock("@/server/stripe", () => ({ createConnectAccount: vi.fn(), createAccountLink: vi.fn(), getAccountStatus: vi.fn(), retrieveCheckoutSession: vi.fn(), expireCheckoutSession: vi.fn() }));
import { GET, PATCH } from "@/app/api/admin/payout-profiles/route";
import { getOnboardingStatus } from "@/server/business-onboarding";
import { runOnboardingNudges } from "@/server/onboarding-nudges";
import { getOperatorPayoutListings, upsertOperatorPayoutProfile } from "@/server/payout-profiles";

const enabled = process.env.VAKAYGO_TERMS_DB_TESTS === "true";
const ownerId = randomUUID(), adminId = randomUUID(), listingId = randomUUID(), secondListingId = randomUUID();
const islandId = randomInt(1_700_000_000, 1_800_000_000), slug = `payout-review-${randomUUID()}`, phone = "+12465557811";
let db: NeonQueryFunction<false, false> | undefined;
/** A listing the owner has claimed; company details are for the caller to add. */
const claimedListing = async (id: string, title: string) => {
  const claimId = randomUUID(), proofId = randomUUID();
  await db!`INSERT INTO listings(id,operator_id,island_id,type,title,slug,status,price_amount,price_currency,price_unit,max_guests,cancellation_policy)
    VALUES(${id},${ownerId},${islandId},'tour',${title},${`${slug}-${id}`},'active',100,'USD','person',8,'moderate')`;
  await db!`SELECT vakaygo_confirm_listing_price(id,operator_id,price_version) FROM listings WHERE id=${id}`;
  await db!`INSERT INTO listing_trusted_contacts(listing_id,original_operator_id,phone,source,source_reference) VALUES(${id},${ownerId},${phone},'synthetic','payout-review-integration')`;
  await db!`INSERT INTO listing_claims(id,listing_id,operator_id,status,contact_name,contact_phone) VALUES(${claimId},${id},${ownerId},'approved','Synthetic owner',${phone})`;
  await db!`INSERT INTO listing_claim_verifications(id,listing_id,operator_id,claim_id,target_phone,service_sid,provider_account_id,provider_verification_id,status,provider_approved_at,verified_at)
    VALUES(${proofId},${id},${ownerId},${claimId},${phone},'VA_payout','AC_payout',${`VE_${proofId.replaceAll("-", "")}`},'verified',now(),now())`;
  await db!`INSERT INTO listing_onboarding(listing_id,operator_id,verified_claim_id) VALUES(${id},${ownerId},${proofId})`;
};
const details = { listingId, payoutMethod: "wise", payoutCurrency: "USD", bankAccountHolder: "Synthetic Ltd", wiseRecipientEmail: "first@example.invalid", taxCountry: "GD", taxId: "synthetic", taxDetailsConfirmed: true };
/** Runs what the site does after answering, and returns the emails it sent. */
const mails = async () => { state.send.mockClear(); for (const task of state.later.splice(0)) await task(); return state.send.mock.calls.map(([mail]) => mail); };
const onScreen = async () => (await (await GET()).json()).profiles.find((profile: { listingId: string }) => profile.listingId === listingId) as { id: string; version: string; status: string };
const decide = (body: Record<string, unknown>) => PATCH(new Request("https://audit.invalid/api/admin/payout-profiles", { method: "PATCH", body: JSON.stringify({ action: "review_profile", ...body }) }));

describe.skipIf(!enabled).sequential("payout details from the owner to a decision, against isolated PostgreSQL", () => {
  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL || "http://invalid");
    if (process.env.CI !== "true" || process.env.VAKAYGO_CI_DATABASE_PROXY !== "1" || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) || url.pathname !== "/vakaygo_test") {
      throw new Error("A loopback disposable PostgreSQL database is required before fixture writes");
    }
    db = neon(process.env.DATABASE_URL!); state.adminId = adminId;
    const [configuration] = await db`SELECT platform_account_id,allowed_countries FROM booking_provider_config WHERE id=true`;
    vi.stubEnv("BOOKINGS_ENABLED", "true"); vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_synthetic_payout_review");
    vi.stubEnv("STRIPE_PLATFORM_ACCOUNT_ID", configuration.platform_account_id); vi.stubEnv("STRIPE_CONNECT_COUNTRIES", configuration.allowed_countries.join(","));
    await db`INSERT INTO islands(id,slug,name,country) VALUES(${islandId},${slug},'Payout review island','Grenada')`;
    await db`INSERT INTO users(id,email,name,role,email_verified) VALUES
      (${ownerId},${`${ownerId}@example.invalid`},'Synthetic owner','operator',true),(${adminId},${`${adminId}@example.invalid`},'Synthetic admin','admin',true)`;
    await claimedListing(listingId, "Payout review tour");
    await db`UPDATE listing_onboarding SET business_legal_name='Synthetic Ltd',business_country='GD',business_address='1 Example Road',representative_name='Synthetic Owner',
      authority_accepted_at=now(),terms_version=${OPERATOR_TERMS_VERSION},terms_accepted_at=now() WHERE listing_id=${listingId}`;
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    if (!db) return;
    await db`DELETE FROM audit_log WHERE admin_id=${adminId}`;
    await db`DELETE FROM listings WHERE id IN (${listingId},${secondListingId})`;
    await db`DELETE FROM users WHERE id IN (${ownerId},${adminId})`;
    await db`DELETE FROM islands WHERE id=${islandId}`;
  });

  it("tells only the team about first details, and the owner too when they are replaced", async () => {
    await upsertOperatorPayoutProfile(ownerId, details);
    expect((await mails()).map(mail => mail.to)).toEqual(["support@vakaygo.com"]);
    const before = await onScreen();
    expect(before).toMatchObject({ setup: {
      suspended: false, company: true, terms: true, listing: true, priceCurrent: true,
    } });
    await upsertOperatorPayoutProfile(ownerId, { ...details, wiseRecipientEmail: "second@example.invalid" });
    const sent = await mails();
    expect(sent.map(mail => mail.to)).toEqual(["support@vakaygo.com", `${ownerId}@example.invalid`]);
    expect(sent[1].subject).toBe("Your payout details for Payout review tour were changed");
    expect(JSON.stringify(sent)).not.toMatch(/second@example|first@example/);
    // The reviewer still has the first details on screen.
    expect((await decide({ profileId: before.id, version: before.version, decision: "verified" })).status).toBe(409);
    expect((await onScreen()).status).toBe("pending_review"); expect(state.later).toHaveLength(0);
  });

  it("allows an owner to review a changed price while payout approval and checkout stay pending", async () => {
    const [owner] = await db!`SELECT session_version FROM users WHERE id=${ownerId}`;
    const hint = async (version: number) => (await getOperatorPayoutListings(ownerId, version))
      .find(row => row.listingId === listingId)?.priceAction;
    const before = await onScreen();
    await db!`UPDATE listings SET price_amount=101 WHERE id=${listingId}`;
    expect(await onScreen()).toMatchObject({ status: "pending_review", setup: { listing: true, priceCurrent: false } });
    // New destinations are private by default. Show the shortcut only in an active market.
    expect(await hint(owner.session_version)).toBeUndefined();
    await db!`UPDATE islands SET is_active=true WHERE id=${islandId}`;
    expect(await hint(owner.session_version)).toBe("review");
    expect(await hint(owner.session_version + 1)).toBeUndefined();
    await db!`SELECT vakaygo_confirm_listing_price(id,operator_id,price_version) FROM listings WHERE id=${listingId}`;
    expect(await hint(owner.session_version)).toBeUndefined();
    expect(await onScreen()).toMatchObject({ version: before.version, status: "pending_review", setup: { priceCurrent: true } });
    expect(await db!`SELECT vakaygo_listing_bookable(${listingId}::uuid) AS bookable`).toEqual([{ bookable: false }]);
    expect(state.later).toHaveLength(0);
  });

  it("sends the details back with the reason, which the owner then sees on the setup page", async () => {
    const { id, version } = await onScreen();
    expect((await decide({ profileId: id, version, decision: "rejected", adminNotes: "The account name is not the company's." })).status).toBe(200);
    expect((await mails())[0]).toMatchObject({ to: `${ownerId}@example.invalid`, subject: "Please check your payout details for Payout review tour" });
    expect((await getOnboardingStatus(listingId, ownerId)).payoutProfile).toMatchObject({ status: "rejected", note: "The account name is not the company's." });
  });

  it("opens the listing on approval and says so only because it can really be booked", async () => {
    await upsertOperatorPayoutProfile(ownerId, details); await mails();
    expect((await getOnboardingStatus(listingId, ownerId)).payoutProfile).toMatchObject({ status: "pending_review", note: null });
    const view = await onScreen();
    expect(view).toMatchObject({ status: "pending_review", setup: { listing: true, priceCurrent: true } });
    const { id, version } = view;
    expect(await (await decide({ profileId: id, version, decision: "verified" })).json()).toMatchObject({ success: true, listingActivated: true });
    expect(await db!`SELECT vakaygo_listing_bookable(${listingId}::uuid) AS bookable`).toEqual([{ bookable: true }]);
    expect((await mails())[0]).toMatchObject({ to: `${ownerId}@example.invalid`, subject: "Payout review tour is open for bookings" });
  });

  it("reads what the owner's next listing still needs for its reminder, and that the first one is open", async () => {
    await claimedListing(secondListingId, "Second tour");
    await db!`INSERT INTO availability(listing_id,date,spots,spots_remaining) VALUES(${secondListingId},current_date+1,8,8)`;
    // Midday on the first working day after the 48 hours a new claim gets.
    let at = new Date(new Date().setUTCHours(16, 0, 0, 0) + 3 * 86_400_000);
    while (isRestDay(at, "America/New_York")) at = new Date(at.getTime() + 86_400_000);
    const { wouldSend } = await runOnboardingNudges({ dryRun: true, setupPageMail: true, now: at });
    expect(wouldSend.filter(({ listingId: id }) => id === listingId || id === secondListingId)).toEqual([{
      listingId: secondListingId, title: "Second tour", stage: "business_details", to: `${ownerId}@example.invalid`, nudgeNumber: 1, localTime: expect.stringMatching(/^1[12]:00$/),
      setupPage: { items: ["your company details and our terms", "how you'd like to be paid"], onFile: "$100 per person, up to 8 guests", feePercent: 15, payoutReview: true, hadReminders: false, saidLast: false, otherListingOpen: true },
    }]);
  });
});
