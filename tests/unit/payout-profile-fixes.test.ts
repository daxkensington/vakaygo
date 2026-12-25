// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
const log = vi.hoisted(() => vi.fn());
vi.mock("@/lib/logger", () => ({ logger: { error: log } }));
import { ALLOWED_PAYOUT_CURRENCIES, validatePayoutProfileInput } from "@/server/payout-profiles";
import { PAYOUT_CURRENCY_OPTIONS } from "@/lib/payout-options";
import { OnboardingError, onboardingErrorResponse } from "@/server/business-onboarding";

const base = {
  listingId: "11111111-2222-3333-4444-555555555555",
  payoutMethod: "bank_wire",
  payoutCurrency: "USD",
  bankName: "Banco Popular",
  bankCountry: "DO",
  bankAccountHolder: "Faro Tours SRL",
  bankSwiftBic: "BPDODOSX",
  taxCountry: "DO",
  taxId: "synthetic",
  taxDetailsConfirmed: true,
};

describe("payout profile fixes", () => {
  it("lets a blank account number keep the saved one (checked when saving)", () => {
    expect(validatePayoutProfileInput({ ...base, bankAccountNumber: "" }).bankAccountNumber).toBeNull();
    expect(validatePayoutProfileInput({ ...base }).bankAccountNumber).toBeNull();
    expect(validatePayoutProfileInput({ ...base, bankAccountNumber: "DO12 3456 7890" }).bankAccountNumber).toBe("DO1234567890");
    expect(() => validatePayoutProfileInput({ ...base, bankAccountNumber: "12" })).toThrow(/Account number/);
  });

  it("asks for the business's own tax details instead of a US form", () => {
    expect(validatePayoutProfileInput({ ...base, businessRegistrationNumber: " R-1 " })).toMatchObject({ taxCountry: "DO", taxId: "synthetic", businessRegistrationNumber: "R-1" });
    expect(() => validatePayoutProfileInput({ ...base, taxId: "" })).toThrow(/tax number/);
    expect(validatePayoutProfileInput({ ...base, taxId: "", noTaxId: true }).taxId).toBeNull();
    expect(() => validatePayoutProfileInput({ ...base, taxCountry: "ZZ" })).toThrow(/pays tax/);
    expect(() => validatePayoutProfileInput({ ...base, taxCountry: "US" })).toThrow(/United States/);
    expect(() => validatePayoutProfileInput({ ...base, taxDetailsConfirmed: false })).toThrow(/Confirm/);
    expect(readFileSync("app/operator/payouts/page.tsx", "utf8")).not.toMatch(/w-?8 ?ben/i);
  });

  it("needs no bank details for Wise, and keeps the account holder's name", () => {
    const { bankName: _bank, bankCountry: _country, bankSwiftBic: _swift, ...rest } = base;
    void _bank; void _country; void _swift;
    expect(validatePayoutProfileInput({ ...rest, payoutMethod: "wise", wiseRecipientEmail: "owner@example.invalid" }))
      .toMatchObject({ payoutMethod: "wise", bankAccountHolder: "Faro Tours SRL", bankSwiftBic: null });
  });

  it("keeps SWIFT and branch/routing separate", () => {
    const parsed = validatePayoutProfileInput({ ...base, bankAccountNumber: "12345678", bankRoutingOrBranch: "021000021" });
    expect(parsed.bankSwiftBic).toBe("BPDODOSX");
    expect(parsed.bankRoutingOrBranch).toBe("021000021");
  });

  it("every currency the form offers is allowed by migration 0023", () => {
    const migration = readFileSync("drizzle/migrations/0023_booking_pricing_payout_currencies.sql", "utf8");
    const check = /payout_currency_check CHECK \(payout_currency IN \(([^)]*)\)\)/.exec(migration)![1];
    const allowed = check.split(",").map(value => value.trim().replace(/'/g, ""));
    expect([...allowed].sort()).toEqual([...ALLOWED_PAYOUT_CURRENCIES].sort());
    const offered = PAYOUT_CURRENCY_OPTIONS.map(option => option.code);
    for (const currency of offered) expect(ALLOWED_PAYOUT_CURRENCIES as readonly string[]).toContain(currency);
    expect(offered).toEqual(expect.arrayContaining(["AWG", "XCG", "ANG"]));
  });

  it("reports a rejected value as a 400, not an outage", async () => {
    const response = onboardingErrorResponse(Object.assign(new Error("violates check constraint"), { code: "23514" }));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toMatch(/not accepted/);
    expect(onboardingErrorResponse(new Error("connection reset")).status).toBe(503);
  });

  it("logs what kind of failure stopped a save, never the row it quotes", () => {
    log.mockClear();
    const failure = Object.assign(new Error("Failing row contains (IBAN-SECRET, TAX-SECRET)"), { code: "22001", detail: "IBAN-SECRET" });
    expect(onboardingErrorResponse(failure).status).toBe(503);
    expect(log).toHaveBeenCalledExactlyOnceWith("Business onboarding request failed", { name: "Error", code: "22001" });
    // Answers the owner can act on are not failures.
    expect(onboardingErrorResponse(new Error("VG_ONBOARDING:Finish the listing first")).status).toBe(409);
    expect(onboardingErrorResponse(new OnboardingError("You do not own this listing", 403)).status).toBe(403);
    expect(log).toHaveBeenCalledOnce();
  });

  it("clears activation only after the profile is saved", () => {
    const source = readFileSync("server/payout-profiles.ts", "utf8");
    expect(source.indexOf("INSERT INTO operator_payout_profiles")).toBeLessThan(source.indexOf("SET activated_at = NULL"));
  });
});
