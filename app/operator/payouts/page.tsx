"use client";

import { operatorFetch as fetch } from "@/lib/operator-session";
import { COUNTRIES } from "@/lib/countries";
import { PAYOUT_CURRENCY_OPTIONS } from "@/lib/payout-options";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  DollarSign,
  Download,
  CreditCard,
  Loader2,
  Clock,
  CheckCircle,
  AlertCircle,
  ArrowUpRight,
  Globe,
  ShieldCheck,
} from "lucide-react";

type Payout = {
  id: string;
  amount: number;
  currency: string | null;
  status: string;
  periodStart: string;
  periodEnd: string;
  bookingCount: number;
  paidAt: string | null;
  createdAt: string;
};

type Earning = {
  bookingNumber: string;
  listingTitle: string;
  totalAmount: number;
  serviceFee: number;
  netAmount: number | null;
  currency: string | null;
  completedAt: string;
};

type PayoutListing = {
  listingId: string;
  listingTitle: string;
  islandName: string | null;
  listingStatus?: string;
  claimVerified?: boolean;
  priceAction?: "review" | "edit";
  businessLegalName?: string;
  businessCountry?: string;
  representativeName?: string;
  stripeConnected?: boolean;
  payoutProfile?: {
    id: string;
    payoutMethod: "paypal" | "wise" | "bank_wire";
    payoutCurrency: string;
    paypalEmail: string | null;
    wiseRecipientEmail: string | null;
    wiseAccountId: string | null;
    bankName: string | null;
    bankCountry: string | null;
    bankAccountHolder: string | null;
    bankAccountNumberMasked: string | null;
    bankSwiftBic: string | null;
    bankRoutingOrBranch: string | null;
    taxCountry: string | null;
    taxId: string | null;
    businessRegistrationNumber: string | null;
    taxDetailsConfirmedAt: string | null;
    status: string;
    revokedAt?: string | null;
    adminNotes?: string | null;
  } | null;
};

type PayoutData = {
  availableBalance: number | null;
  totalEarned: number | null;
  pendingAmount: number | null;
  summaryCurrency: string | null;
  currencyReviewRequired: boolean;
  missingEarnings: { completed: number; confirmed: number };
  payouts: Payout[];
  recentEarnings: Earning[];
  listings?: PayoutListing[];
};

const payoutStatusConfig: Record<
  string,
  { label: string; bg: string; text: string }
> = {
  pending: { label: "Pending", bg: "bg-amber-50", text: "text-amber-700" },
  processing: {
    label: "Processing",
    bg: "bg-blue-50",
    text: "text-blue-700",
  },
  completed: {
    label: "Completed",
    bg: "bg-green-50",
    text: "text-green-700",
  },
  failed: { label: "Failed", bg: "bg-red-50", text: "text-red-600" },
};

function formatCurrency(amount: number | null, currency: string | null) {
  if (amount === null) return "Needs review";
  if (!currency) {
    return `${amount.toFixed(2)} (currency not recorded)`;
  }
  if (!/^[A-Za-z]{3}$/.test(currency)) return `${currency} ${amount.toFixed(2)}`;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    currencyDisplay: "code",
    minimumFractionDigits: 2,
  }).format(amount);
}

function formatDate(dateStr: string) {
  return new Date(dateStr).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export default function OperatorPayoutsPage() {
  const [data, setData] = useState<PayoutData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selectedListingId, setSelectedListingId] = useState("");
  const [payoutMethod, setPayoutMethod] = useState<"paypal" | "wise" | "bank_wire">("wise");
  const [payoutCurrency, setPayoutCurrency] = useState("USD");
  const [beneficiaryName, setBeneficiaryName] = useState("");
  const [beneficiaryEmail, setBeneficiaryEmail] = useState("");
  const [bankName, setBankName] = useState("");
  const [bankCountry, setBankCountry] = useState("");
  const [swiftBic, setSwiftBic] = useState("");
  const [routingNumber, setRoutingNumber] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [taxCountry, setTaxCountry] = useState("");
  const [taxId, setTaxId] = useState("");
  const [noTaxId, setNoTaxId] = useState(false);
  const [registrationNumber, setRegistrationNumber] = useState("");
  const [detailsConfirmed, setDetailsConfirmed] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileNotice, setProfileNotice] = useState("");
  const [profileError, setProfileError] = useState("");

  function hydrateListingForm(item: PayoutListing | undefined) {
    if (!item) return;
    const p = item.payoutProfile;
    if (p?.payoutMethod === "paypal" || p?.payoutMethod === "wise" || p?.payoutMethod === "bank_wire") {
      setPayoutMethod(p.payoutMethod);
    }
    if (p?.payoutCurrency) {
      setPayoutCurrency(p.payoutCurrency);
    }
    setBeneficiaryName(p?.bankAccountHolder || item.businessLegalName || "");
    setBeneficiaryEmail(p?.wiseRecipientEmail || p?.paypalEmail || "");
    setBankName(p?.bankName || "");
    setBankCountry(p?.bankCountry || item.businessCountry || "");
    setSwiftBic(p?.bankSwiftBic || "");
    // Older saves copied the SWIFT code into this field; do not show it twice.
    setRoutingNumber(p?.bankRoutingOrBranch && p.bankRoutingOrBranch !== p.bankSwiftBic ? p.bankRoutingOrBranch : "");
    setTaxCountry(p?.taxCountry || item.businessCountry || "");
    setTaxId(p?.taxId || "");
    setNoTaxId(Boolean(p?.taxDetailsConfirmedAt && !p.taxId));
    setRegistrationNumber(p?.businessRegistrationNumber || "");
    // Confirmed again on every save, because the details may have changed.
    setDetailsConfirmed(false);
  }

  useEffect(() => {
    const controller = new AbortController();
    async function fetchPayouts() {
      try {
        const res = await fetch("/api/operator/payouts", { cache: "no-store", signal: controller.signal });
        if (!res.ok) throw new Error("Failed to load");
        const json: PayoutData = await res.json();
        if (controller.signal.aborted) return;
        setData(json);
        const list = json.listings || [];
        const queryListingId =
          typeof window !== "undefined"
            ? new URLSearchParams(window.location.search).get("listingId")
            : null;
        const initial =
          list.find((l) => l.listingId === queryListingId) || list[0];
        if (initial) {
          setSelectedListingId(initial.listingId);
          hydrateListingForm(initial);
        }
      } catch {
        if (!controller.signal.aborted) setError("Failed to load payout data");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    fetchPayouts();
    return () => controller.abort();
  }, []);

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <Loader2 size={32} className="animate-spin text-gold-700" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="max-w-6xl mx-auto">
        <div className="bg-red-50 rounded-2xl p-8 text-center">
          <AlertCircle size={32} className="text-red-400 mx-auto mb-3" />
          <p className="text-red-600 font-medium">{error}</p>
        </div>
      </div>
    );
  }

  const {
    availableBalance = 0,
    totalEarned = 0,
    pendingAmount = 0,
    summaryCurrency = null,
    currencyReviewRequired = false,
    missingEarnings = { completed: 0, confirmed: 0 },
    payouts: payoutList = [],
    recentEarnings = [],
    listings: listingItems = [],
  } = data || {};

  const selectedListing = listingItems.find((l) => l.listingId === selectedListingId) || listingItems[0];
  const priceAction = !savingProfile && selectedListing?.claimVerified === true && selectedListing.listingStatus === "active" &&
    selectedListing.payoutProfile?.status === "pending_review" && selectedListing.payoutProfile.revokedAt === null
    ? selectedListing.priceAction : undefined;

  async function handleSavePayoutProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedListing) return;
    setSavingProfile(true);
    setProfileError("");
    setProfileNotice("");
    const wasApproved = selectedListing.payoutProfile?.status === "verified";
    try {
      const res = await fetch("/api/operator/payout-profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          listingId: selectedListing.listingId,
          payoutMethod,
          payoutCurrency,
          paypalEmail: payoutMethod === "paypal" ? beneficiaryEmail : null,
          wiseRecipientEmail: payoutMethod === "wise" ? beneficiaryEmail : null,
          bankName: payoutMethod === "bank_wire" ? bankName : null,
          bankCountry: payoutMethod === "bank_wire" ? bankCountry : null,
          bankAccountHolder: beneficiaryName,
          bankAccountNumber: payoutMethod === "bank_wire" ? accountNumber : null,
          bankSwiftBic: payoutMethod === "bank_wire" ? swiftBic : null,
          bankRoutingOrBranch: payoutMethod === "bank_wire" ? routingNumber || null : null,
          taxCountry,
          taxId: noTaxId ? null : taxId,
          noTaxId,
          businessRegistrationNumber: registrationNumber || null,
          taxDetailsConfirmed: detailsConfirmed,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.error || "Unable to save payout profile.");
      }
      setProfileNotice(wasApproved
        ? "Payout and tax details saved. New bookings are paused until we have checked the change, usually within two business days."
        : "Payout and tax details saved. We check them, usually within two business days.");
      setAccountNumber("");
      const refreshed = await fetch("/api/operator/payouts", { cache: "no-store" });
      if (refreshed.ok) {
        const refreshedJson: PayoutData = await refreshed.json();
        setData(refreshedJson);
      }
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : "Unable to save payout profile.");
    } finally {
      setSavingProfile(false);
    }
  }

  function handleExportCsv() {
    const rows = [
      ["Booking Number", "Listing", "Currency", "Traveler Total", "Traveler Service Fee", "Recorded Operator Earnings", "Completed Date"],
      ...recentEarnings.map((e) => [
        e.bookingNumber,
        `"${(e.listingTitle || "").replace(/"/g, '""')}"`,
        e.currency || "Not recorded",
        e.totalAmount.toFixed(2),
        e.serviceFee.toFixed(2),
        e.netAmount === null ? "Not recorded" : e.netAmount.toFixed(2),
        e.completedAt,
      ]),
    ];
    const csv = rows.map((r) => r.join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `vakaygo-payouts-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="max-w-6xl mx-auto">
      <div className="flex items-center justify-between mb-8">
        <div>
          <h1
            className="text-3xl font-bold text-navy-700"
            style={{ fontFamily: "var(--font-display)" }}
          >
            Payouts
          </h1>
          <p className="text-navy-400 mt-1">
            Track your earnings, payout history, and global multi-rail settlement setup
          </p>
        </div>
        <button
          type="button"
          onClick={handleExportCsv}
          className="flex items-center gap-2 bg-white text-navy-600 px-4 py-2.5 rounded-xl shadow-sm hover:bg-cream-50 transition-colors text-sm font-medium"
        >
          <Download size={16} />
          Export CSV
        </button>
      </div>

      {/* Earnings Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-8">
        <div className="bg-white rounded-2xl p-6 shadow-[var(--shadow-card)]">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-10 h-10 bg-gold-50 rounded-xl flex items-center justify-center">
              <DollarSign size={20} className="text-gold-700" />
            </div>
            <p className="text-sm text-navy-400">Unsettled Recorded Earnings</p>
          </div>
          <p className="text-3xl font-bold text-navy-700">
            {summaryCurrency === null && availableBalance === 0 ? "0.00" : formatCurrency(availableBalance, summaryCurrency)}
          </p>
        </div>
        <div className="bg-white rounded-2xl p-6 shadow-[var(--shadow-card)]">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-10 h-10 bg-teal-50 rounded-xl flex items-center justify-center">
              <ArrowUpRight size={20} className="text-teal-600" />
            </div>
            <p className="text-sm text-navy-400">Completed Booking Earnings</p>
          </div>
          <p className="text-3xl font-bold text-navy-700">
            {summaryCurrency === null && totalEarned === 0 ? "0.00" : formatCurrency(totalEarned, summaryCurrency)}
          </p>
        </div>
        <div className="bg-white rounded-2xl p-6 shadow-[var(--shadow-card)]">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-10 h-10 bg-navy-50 rounded-xl flex items-center justify-center">
              <Clock size={20} className="text-navy-600" />
            </div>
            <p className="text-sm text-navy-400">Confirmed Booking Earnings</p>
          </div>
          <p className="text-3xl font-bold text-navy-700">
            {summaryCurrency === null && pendingAmount === 0 ? "0.00" : formatCurrency(pendingAmount, summaryCurrency)}
          </p>
        </div>
      </div>

      <p className="text-sm text-navy-400 mb-8">
        Earnings use the amounts recorded at checkout. Unsettled earnings subtract completed payout ledger entries; they do not confirm funds are available for withdrawal or have arrived in your account.
      </p>
      {(missingEarnings.completed > 0 || missingEarnings.confirmed > 0 || currencyReviewRequired) && (
        <div role="status" className="bg-amber-50 text-amber-800 rounded-xl p-4 text-sm mb-8">
          {(missingEarnings.completed > 0 || missingEarnings.confirmed > 0) && (
            <p>{missingEarnings.completed} completed and {missingEarnings.confirmed} confirmed bookings do not have recorded operator earnings. Affected totals need review; missing amounts are not estimated using current fees.</p>
          )}
          {currencyReviewRequired && <p>These records have different or unrecorded currencies. Summary totals need review; currencies have not been combined or converted.</p>}
        </div>
      )}

      {/* Payout Method & Global Sun & Sea Multi-Rail Settlement Setup */}
      <div className="bg-white rounded-2xl p-6 shadow-[var(--shadow-card)] mb-8">
        <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
          <div>
            <h2 className="font-bold text-navy-700 flex items-center gap-2">
              <Globe size={18} className="text-teal-600" />
              Global Sun &amp; Sea Multi-Rail Payout Setup
            </h2>
            <p className="text-sm text-navy-400 mt-1">
              Payment routes, currencies, and settlement timing depend on business verification, country, and provider approval. Saving payout details does not activate bookings or release funds.
            </p>
          </div>
          <Link
            href={selectedListing ? `/operator/onboarding/${selectedListing.listingId}` : "/operator/listings"}
            className="bg-gold-700 hover:bg-gold-800 text-white px-4 py-2 rounded-xl text-sm font-semibold transition-colors"
          >
            Review onboarding
          </Link>
        </div>

        {listingItems.length === 0 ? (
          <div className="flex items-center gap-4 p-4 rounded-xl bg-cream-50">
            <CreditCard size={24} className="text-navy-300" />
            <div className="flex-1">
              <p className="text-navy-700 font-medium">No operator listings found yet</p>
              <p className="text-sm text-navy-400">
                Claim or create a listing first to add its payout and tax details.
              </p>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSavePayoutProfile} className="space-y-4 border-t border-cream-200 pt-4">
            {profileNotice && (
              <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-sm text-emerald-800">
                {profileNotice}
              </div>
            )}
            {profileError && (
              <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-sm text-red-700">
                {profileError}
              </div>
            )}
            {selectedListing?.payoutProfile?.status === "rejected" && (
              <div role="alert" className="rounded-xl bg-gold-50 border border-gold-200 p-3 text-sm text-navy-700">
                We could not approve these details. Check them and send them again.
                {selectedListing.payoutProfile.adminNotes && <> <strong>Our team wrote:</strong> {selectedListing.payoutProfile.adminNotes}</>}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-navy-500 mb-1">
                  Listing
                </label>
                <select
                  value={selectedListing?.listingId || ""}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setSelectedListingId(nextId);
                    hydrateListingForm(listingItems.find((l) => l.listingId === nextId));
                  }}
                  className="w-full rounded-xl border border-cream-300 px-3 py-2 text-sm text-navy-700"
                >
                  {listingItems.map((item) => (
                    <option key={item.listingId} value={item.listingId}>
                      {item.listingTitle} {item.islandName ? `(${item.islandName})` : ""} —{" "}
                      {item.payoutProfile?.status ? item.payoutProfile.status.toUpperCase() : "NOT CONFIGURED"}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-navy-500 mb-1">
                  Payout Rail
                </label>
                <select
                  value={payoutMethod}
                  onChange={(e) => setPayoutMethod(e.target.value as "paypal" | "wise" | "bank_wire")}
                  className="w-full rounded-xl border border-cream-300 px-3 py-2 text-sm text-navy-700"
                >
                  <option value="wise">Wise (USD / EUR / Multi-Currency Account)</option>
                  <option value="paypal">PayPal (USD Mass Payout)</option>
                  <option value="bank_wire">Bank Wire (SWIFT / IBAN / Local Bank)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-navy-500 mb-1">
                  Settlement Currency
                </label>
                <select
                  value={payoutCurrency}
                  onChange={(e) => setPayoutCurrency(e.target.value)}
                  className="w-full rounded-xl border border-cream-300 px-3 py-2 text-sm text-navy-700"
                >
                  {PAYOUT_CURRENCY_OPTIONS.map(({ code, label }) => <option key={code} value={code}>{label}</option>)}
                </select>
              </div>
            </div>

            {(priceAction === "review" || priceAction === "edit") && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-teal-200 bg-teal-50 p-4 text-sm text-navy-700">
                <p className="min-w-0 flex-1 basis-60 [overflow-wrap:anywhere]">
                  While we review payout details for <strong>{selectedListing.listingTitle}</strong>, you can{" "}
                  {priceAction === "edit" ? "save a price and unit, then confirm your prices." : "confirm your saved prices."}
                  {" "}Bookings stay closed until all checks pass.
                </p>
                <Link href={`/operator/listings/${encodeURIComponent(selectedListing.listingId)}#${priceAction === "edit" ? "edit-price" : "confirm-prices"}`}
                  className="inline-flex min-h-11 items-center rounded-xl bg-teal-700 px-4 py-2 font-semibold text-white hover:bg-teal-800">
                  {priceAction === "edit" ? "Edit price and unit" : "Review saved prices"}
                </Link>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-navy-500 mb-1">
                  Beneficiary Legal / Account Holder Name
                </label>
                <input
                  required
                  value={beneficiaryName}
                  onChange={(e) => setBeneficiaryName(e.target.value)}
                  placeholder="Legal company or individual account holder name"
                  className="w-full rounded-xl border border-cream-300 px-3 py-2 text-sm text-navy-700"
                />
              </div>

              {(payoutMethod === "paypal" || payoutMethod === "wise") && (
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-navy-500 mb-1">
                    {payoutMethod === "paypal" ? "PayPal Account Email" : "Wise Account Email"}
                  </label>
                  <input
                    type="email"
                    required
                    value={beneficiaryEmail}
                    onChange={(e) => setBeneficiaryEmail(e.target.value)}
                    placeholder="payouts@yourbusiness.com"
                    className="w-full rounded-xl border border-cream-300 px-3 py-2 text-sm text-navy-700"
                  />
                </div>
              )}
            </div>

            {payoutMethod === "bank_wire" && (
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-navy-500 mb-1">
                    Bank Name
                  </label>
                  <input
                    required
                    value={bankName}
                    onChange={(e) => setBankName(e.target.value)}
                    placeholder="Republic Bank / BBVA / Eurobank"
                    className="w-full rounded-xl border border-cream-300 px-3 py-2 text-sm text-navy-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-navy-500 mb-1">
                    Bank Country
                  </label>
                  <select
                    required
                    aria-label="Bank country"
                    value={bankCountry}
                    onChange={(e) => setBankCountry(e.target.value)}
                    className="w-full rounded-xl border border-cream-300 bg-white px-3 py-2 text-sm text-navy-700"
                  >
                    <option value="">Select country or territory</option>
                    {COUNTRIES.map(({ code, name }) => <option key={code} value={code}>{name}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-navy-500 mb-1">
                    SWIFT / BIC
                  </label>
                  <input
                    required
                    value={swiftBic}
                    onChange={(e) => setSwiftBic(e.target.value.toUpperCase().replace(/\s+/g, ""))}
                    placeholder="8 or 11 characters, e.g. RBTTGDGD"
                    className="w-full rounded-xl border border-cream-300 px-3 py-2 text-sm text-navy-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-navy-500 mb-1">
                    Branch / routing number (optional)
                  </label>
                  <input
                    value={routingNumber}
                    onChange={(e) => setRoutingNumber(e.target.value)}
                    placeholder="Local branch, transit or ABA number"
                    className="w-full rounded-xl border border-cream-300 px-3 py-2 text-sm text-navy-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-navy-500 mb-1">
                    Account / IBAN {selectedListing?.payoutProfile?.bankAccountNumberMasked ? `(Saved ${selectedListing.payoutProfile.bankAccountNumberMasked})` : ""}
                  </label>
                  <input
                    value={accountNumber}
                    onChange={(e) => setAccountNumber(e.target.value)}
                    placeholder={selectedListing?.payoutProfile?.bankAccountNumberMasked ? `Saved ${selectedListing.payoutProfile.bankAccountNumberMasked}` : "Account number or IBAN"}
                    className="w-full rounded-xl border border-cream-300 px-3 py-2 text-sm text-navy-700"
                  />
                </div>
              </div>
            )}

            <div className="rounded-xl bg-cream-50 p-4 border border-cream-200 space-y-3">
              <div className="flex items-center gap-2 text-navy-700 font-semibold text-sm">
                <ShieldCheck size={18} className="text-teal-600" />
                Tax details
              </div>
              <p className="text-xs text-navy-500">
                Your business is responsible for its own taxes. We keep these details with your payout records and never show them on your listing.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <label className="block text-xs font-semibold uppercase tracking-wider text-navy-500">
                  Country where the business pays tax
                  <select
                    required
                    value={taxCountry}
                    onChange={(e) => setTaxCountry(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-cream-300 bg-white px-3 py-2 text-sm font-normal normal-case tracking-normal text-navy-700"
                  >
                    <option value="">Select country or territory</option>
                    {COUNTRIES.map(({ code, name }) => <option key={code} value={code}>{name}</option>)}
                  </select>
                </label>
                <label className="block text-xs font-semibold uppercase tracking-wider text-navy-500">
                  Tax number
                  <input
                    required={!noTaxId}
                    disabled={noTaxId}
                    maxLength={128}
                    value={noTaxId ? "" : taxId}
                    onChange={(e) => setTaxId(e.target.value)}
                    placeholder="TIN, RNC, RFC, VAT or similar"
                    className="mt-1 w-full rounded-xl border border-cream-300 bg-white px-3 py-2 text-sm font-normal normal-case tracking-normal text-navy-700 disabled:bg-cream-100"
                  />
                </label>
                <label className="block text-xs font-semibold uppercase tracking-wider text-navy-500">
                  Business registration number (optional)
                  <input
                    maxLength={128}
                    value={registrationNumber}
                    onChange={(e) => setRegistrationNumber(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-cream-300 bg-white px-3 py-2 text-sm font-normal normal-case tracking-normal text-navy-700"
                  />
                </label>
              </div>
              <label className="flex items-start gap-2.5 text-xs text-navy-600 cursor-pointer">
                <input type="checkbox" checked={noTaxId} onChange={(e) => setNoTaxId(e.target.checked)} className="mt-0.5" />
                <span>This business does not have a tax number.</span>
              </label>
              <label className="flex items-start gap-2.5 text-xs text-navy-600 cursor-pointer">
                <input
                  type="checkbox"
                  required
                  checked={detailsConfirmed}
                  onChange={(e) => setDetailsConfirmed(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  I confirm that these details are correct, that the payout account belongs to this business, and that this business is responsible for its own taxes.
                </span>
              </label>
            </div>

            {selectedListing?.payoutProfile?.status === "verified" && (
              <p className="text-sm text-navy-600">These details are approved. Saving a change pauses new bookings until we have checked it, usually within two business days.</p>
            )}

            <div className="flex items-center justify-between pt-2">
              <span className="text-xs text-navy-400">
                Current Status:{" "}
                <strong className="text-navy-700">
                  {selectedListing?.payoutProfile?.status ? selectedListing.payoutProfile.status.toUpperCase() : "NOT SUBMITTED"}
                </strong>
              </span>
              <button
                type="submit"
                disabled={savingProfile}
                className="bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white px-5 py-2.5 rounded-xl text-sm font-semibold transition-colors"
              >
                {savingProfile ? "Saving Payout Profile..." : "Save payout details"}
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Payout Schedule */}
      <div className="bg-white rounded-2xl p-6 shadow-[var(--shadow-card)] mb-8">
        <h2 className="font-bold text-navy-700 mb-2">Payout Schedule</h2>
        <p className="text-sm text-navy-400">
          Payout availability depends on verified account status and the payment provider&apos;s settlement schedule. Pending ledger entries do not confirm arrival in your bank account.
        </p>
        <div className="mt-4 p-4 bg-teal-50 rounded-xl">
          <p className="text-sm text-teal-700">
            <span className="font-semibold">
              Fees depend on the listing category
            </span>{" "}
            Review the <Link href="/operator/onboarding/terms" className="underline">operator terms</Link> for the current commission schedule.
          </p>
        </div>
      </div>

      {/* Recent Earnings */}
      <div className="bg-white rounded-2xl shadow-[var(--shadow-card)] mb-8">
        <div className="p-6 pb-4">
          <h2 className="font-bold text-navy-700">Recent Earnings</h2>
          <p className="text-sm text-navy-400 mt-1">
            Completed bookings and their earnings breakdown
          </p>
        </div>

        {recentEarnings.length === 0 ? (
          <div className="px-6 pb-8 pt-4 text-center">
            <DollarSign size={32} className="text-navy-200 mx-auto mb-3" />
            <p className="text-navy-400 text-sm">
              No completed bookings yet. Earnings will appear here once guests
              complete their experiences.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-t border-cream-100">
                  <th className="text-left text-xs font-semibold text-navy-400 uppercase tracking-wider px-6 py-3">
                    Booking
                  </th>
                  <th className="text-left text-xs font-semibold text-navy-400 uppercase tracking-wider px-6 py-3">
                    Listing
                  </th>
                  <th className="text-right text-xs font-semibold text-navy-400 uppercase tracking-wider px-6 py-3">
                    Traveler Total
                  </th>
                  <th className="text-right text-xs font-semibold text-navy-400 uppercase tracking-wider px-6 py-3">
                    Traveler Service Fee
                  </th>
                  <th className="text-right text-xs font-semibold text-navy-400 uppercase tracking-wider px-6 py-3">
                    Recorded Operator Earnings
                  </th>
                  <th className="text-right text-xs font-semibold text-navy-400 uppercase tracking-wider px-6 py-3">
                    Completed
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-cream-100">
                {recentEarnings.map((earning) => (
                  <tr
                    key={earning.bookingNumber}
                    className="hover:bg-cream-50/50 transition-colors"
                  >
                    <td className="px-6 py-4">
                      <span className="text-sm font-mono font-medium text-navy-600">
                        {earning.bookingNumber}
                      </span>
                    </td>
                    <td className="px-6 py-4">
                      <span className="text-sm text-navy-700 max-w-[200px] truncate block">
                        {earning.listingTitle}
                      </span>
                    </td>
                    <td className="px-6 py-4 text-right">
                      <span className="text-sm text-navy-700">
                        {formatCurrency(earning.totalAmount, earning.currency)}
                      </span>
                    </td>
                    <td className="px-6 py-4 text-right">
                      <span className="text-sm text-red-500">
                        {formatCurrency(earning.serviceFee, earning.currency)}
                      </span>
                    </td>
                    <td className="px-6 py-4 text-right">
                      <span className="text-sm font-semibold text-teal-700">
                        {earning.netAmount === null ? "Not recorded" : formatCurrency(earning.netAmount, earning.currency)}
                      </span>
                    </td>
                    <td className="px-6 py-4 text-right">
                      <span className="text-sm text-navy-400">
                        {formatDate(earning.completedAt)}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Payout History */}
      <div className="bg-white rounded-2xl shadow-[var(--shadow-card)]">
        <div className="p-6 pb-4">
          <h2 className="font-bold text-navy-700">Payout History</h2>
          <p className="text-sm text-navy-400 mt-1">
            All past and upcoming payouts
          </p>
        </div>

        {payoutList.length === 0 ? (
          <div className="px-6 pb-8 pt-4 text-center">
            <CheckCircle size={32} className="text-navy-200 mx-auto mb-3" />
            <p className="text-navy-400 text-sm">
              No payouts yet. Once you receive and complete bookings, your
              payouts will appear here.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-t border-cream-100">
                  <th className="text-left text-xs font-semibold text-navy-400 uppercase tracking-wider px-6 py-3">
                    Amount
                  </th>
                  <th className="text-left text-xs font-semibold text-navy-400 uppercase tracking-wider px-6 py-3">
                    Period
                  </th>
                  <th className="text-center text-xs font-semibold text-navy-400 uppercase tracking-wider px-6 py-3">
                    Bookings
                  </th>
                  <th className="text-center text-xs font-semibold text-navy-400 uppercase tracking-wider px-6 py-3">
                    Status
                  </th>
                  <th className="text-right text-xs font-semibold text-navy-400 uppercase tracking-wider px-6 py-3">
                    Date
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-cream-100">
                {payoutList.map((payout) => {
                  const statusCfg = payoutStatusConfig[payout.status] ||
                    payoutStatusConfig.pending;
                  return (
                    <tr
                      key={payout.id}
                      className="hover:bg-cream-50/50 transition-colors"
                    >
                      <td className="px-6 py-4">
                        <span className="text-sm font-semibold text-navy-700">
                          {formatCurrency(payout.amount, payout.currency)}
                        </span>
                      </td>
                      <td className="px-6 py-4">
                        <span className="text-sm text-navy-500">
                          {formatDate(payout.periodStart)} -{" "}
                          {formatDate(payout.periodEnd)}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-center">
                        <span className="text-sm text-navy-500">
                          {payout.bookingCount}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-center">
                        <span
                          className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold ${statusCfg.bg} ${statusCfg.text}`}
                        >
                          {statusCfg.label}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-right">
                        <span className="text-sm text-navy-400">
                          {payout.paidAt
                            ? formatDate(payout.paidAt)
                            : formatDate(payout.createdAt)}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
