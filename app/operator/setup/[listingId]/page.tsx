"use client";

import { operatorFetch as fetch } from "@/lib/operator-session";

import { use, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2, Clock, Loader2 } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { PriceConfirmation } from "@/components/operator/price-confirmation";
import { OperatorGuide } from "@/components/operator/operator-guide";
import { ServiceDraft } from "@/components/operator/service-draft";
import { OperatorTermsContent } from "@/components/operator/operator-terms-content";
import { OPERATOR_TERMS_VERSION } from "@/lib/operator-terms";
import { isPerBookingUnit } from "@/lib/booking-quantity";
import { CANCELLATION_POLICIES, cancellationPolicyKey } from "@/lib/cancellation";
import { signInHref } from "@/lib/claim-return";
import { COUNTRIES } from "@/lib/countries";
import { expectedListingPrice, isBookablePriceUnit, priceUnitLabel, priceUnitsForType } from "@/lib/listing-price-units";
import type { ListingGaps } from "@/lib/onboarding-nudges";
import { PAYOUT_CURRENCY_OPTIONS } from "@/lib/payout-options";
import { CATEGORY_RATES } from "@/lib/pricing";
import { calculateTransferUnitPrice, TRANSFER_ROUND_TRIP_MULTIPLIER, TRANSFER_VEHICLE_TYPES, type TransferVehicleType } from "@/lib/transfer-pricing";

/**
 * One page with only what a claimed business still has to fill in before
 * travelers can book: price and group size, company details and terms, payout
 * and tax details. What is already on file about the price, group size and
 * open days is shown too, because much of it came with the listing and not from
 * the owner, and a paid booking is confirmed at once. Each part saves on its
 * own through the same routes as the full pages (/operator/listings,
 * /operator/onboarding, /operator/payouts), so every rule and review stays
 * where it was; payouts are still approved by a person, and that approval opens
 * the listing when everything else is done.
 */

type Business = { legalName: string; country: string; address: string; representativeName: string };
type Requirements = Record<"claim" | "business" | "representative" | "terms" | "listing" | "payments" | "activation", boolean>;
type Status = {
  listingId: string; canManage: boolean; eligible: boolean; reason: string; bookingsEnabled: boolean; priceCurrent?: boolean;
  listing: { title: string; slug: string; islandSlug: string; status?: string };
  requirements: Requirements; business: Business; termsVersion: string; acceptedTermsVersion?: string | null;
  allowedPaymentCountries: string[]; stripe: { connected: boolean }; listingGaps?: ListingGaps | null;
  payoutProfile?: { status: "pending_review" | "verified" | "rejected"; revoked: boolean; taxDetailsComplete: boolean; note?: string | null };
};
type Listing = { type: string; priceAmount: string | null; priceCurrency?: string | null; priceUnit: string | null; maxGuests: number | null; cancellationPolicy: string | null; openDays?: number | null };
type SavedListing = Partial<Pick<Listing, "priceAmount" | "priceUnit" | "maxGuests" | "cancellationPolicy">>;
type PayoutMethod = "paypal" | "wise" | "bank_wire";
const payoutChoices = [
  { value: "wise", name: "Wise", detail: "Wise email" },
  { value: "paypal", name: "PayPal", detail: "PayPal email" },
  { value: "bank_wire", name: "Bank transfer", detail: "Account and SWIFT / BIC" },
] as const;

const SUPPORT = "support@vakaygo.com";
const field = "mt-1 min-h-[50px] w-full rounded-xl border border-cream-300 bg-white p-3 text-base font-normal text-navy-700 disabled:bg-cream-100";
const label = "block text-sm font-semibold text-navy-600";
const tick = "flex items-start gap-3 text-sm text-navy-600";
const textLink = "font-semibold text-gold-700 underline";
const primary = "inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gold-700 px-5 py-3 font-semibold text-white disabled:opacity-50 sm:w-auto";

/** The signed-in account may not manage this listing; everything else on the page would be a dead end. */
class WrongAccount extends Error {}
class SaveFailure extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

const money = (value: number, currency?: string | null) => currency && currency !== "USD"
  ? currency + " " + value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  : value.toLocaleString("en-US", { style: "currency", currency: "USD" });

async function send(url: string, method: "PATCH" | "PUT" | "POST", body: unknown) {
  const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new SaveFailure(typeof data.error === "string" && data.error !== "Failed" ? data.error : "This could not be saved. Please try again.", response.status);
}

/** Saving state for one part of the page. `onSaved` reloads the checks, which closes the part when it is complete. */
function useSave(onSaved: () => Promise<unknown>) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const save = async (request: () => Promise<void>) => {
    if (saving) return;
    setSaving(true); setError("");
    try { await request(); await onSaved(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "This could not be saved. Please try again."); }
    finally { setSaving(false); }
  };
  return { saving, error, save };
}

function Part({ title, intro, children }: { title: string; intro?: string; children: React.ReactNode }) {
  return <section aria-label={title} className="mt-5 rounded-2xl border border-cream-200 bg-white p-5 sm:p-6">
    <h2 className="text-lg font-bold text-navy-700">{title}</h2>
    {intro && <p className="mt-1 text-sm text-navy-500">{intro}</p>}
    <div className="mt-4">{children}</div>
  </section>;
}
function Done({ children, waiting = false }: { children: React.ReactNode; waiting?: boolean }) {
  return <p className="mt-5 flex items-center gap-3 rounded-2xl border border-teal-200 bg-teal-50/70 p-4 text-sm font-medium text-navy-700">
    {waiting ? <Clock size={18} className="shrink-0 text-teal-700" aria-hidden="true" /> : <CheckCircle2 size={18} className="shrink-0 text-teal-700" aria-hidden="true" />}
    <span>{children}</span>
  </p>;
}
function SaveRow({ saving, error, disabled = false, text }: { saving: boolean; error: string; disabled?: boolean; text: string }) {
  return <>
    {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    <button disabled={saving || disabled} className={primary}>{saving ? "Saving…" : text}</button>
  </>;
}

/** What the price turns into for a transfer: the traveler chooses the car and may add the way back. */
function transferPrices(price: number, unit: string | null, currency?: string | null): string {
  const [own, ...others] = Object.keys(TRANSFER_VEHICLE_TYPES) as TransferVehicleType[];
  const each = !isPerBookingUnit(unit);
  const cars = others.map(key => {
    const { label: car, multiplier } = TRANSFER_VEHICLE_TYPES[key];
    return `${key === "suv" ? "an SUV" : key === "luxury" ? "a luxury car" : `a ${car.toLowerCase()}`} (${price > 0 ? money(calculateTransferUnitPrice(price, key, false), currency) : `${multiplier} times that`})`;
  });
  return `This is your price ${each ? "for each passenger in" : "for"} a ${TRANSFER_VEHICLE_TYPES[own].label.toLowerCase()}, one way. Travelers can also choose ${cars.slice(0, -1).join(", ")} or ${cars.at(-1)}${each ? ", also for each passenger" : ""}. A round trip costs ${TRANSFER_ROUND_TRIP_MULTIPLIER} times as much.`;
}

const ONE_DAY_RENTAL = "Travelers can only book one day at a time for now.";

/** We send no payouts to US taxpayers yet. Said at the country question already, not only at the payout step. */
function UnitedStatesNotice() {
  return <p role="alert" className="rounded-xl bg-gold-50 p-3 text-sm text-navy-700">We cannot pay out to businesses that pay tax in the United States yet. Write to <a href={`mailto:${SUPPORT}`} className="font-semibold text-gold-700 underline">{SUPPORT}</a> and we will tell you what is possible.</p>;
}

function ListingForm({ listingId, listing: current, gaps, onSaved, onCancel }: { listingId: string; listing: Listing; gaps: ListingGaps | null; onSaved: (saved: SavedListing) => Promise<unknown>; onCancel?: () => void }) {
  // Payout and company saves refresh the listing. Don't silently rebase an open form on another tab's edits.
  const [listing] = useState(current);
  const stale = listing.type !== current.type || listing.priceAmount !== current.priceAmount ||
    listing.priceUnit !== current.priceUnit || listing.priceCurrency !== current.priceCurrency ||
    listing.maxGuests !== current.maxGuests || listing.cancellationPolicy !== current.cancellationPolicy;
  const units = priceUnitsForType(listing.type);
  // Price and group size are always here, filled in with what is on file, so the owner sees both before going live.
  const [price, setPrice] = useState(Number(listing.priceAmount) > 0 ? String(Number(listing.priceAmount)) : "");
  const [unit, setUnit] = useState<string>(isBookablePriceUnit(listing.priceUnit) ? listing.priceUnit : "");
  const [guests, setGuests] = useState(Number(listing.maxGuests) > 0 ? String(listing.maxGuests) : "");
  const [policy, setPolicy] = useState(onCancel && listing.cancellationPolicy ? cancellationPolicyKey(listing.cancellationPolicy) as string : "");
  const askPolicy = !!onCancel || gaps?.policy === true;
  const { saving, error, save } = useSave(() => onSaved({ priceAmount: price, priceUnit: unit, maxGuests: Number(guests), ...(askPolicy ? { cancellationPolicy: policy } : {}) }));
  const options = isBookablePriceUnit(unit) && !units.includes(unit) ? [...units, unit] : units;
  const dining = listing.type === "dining";
  const commission = dining ? undefined : CATEGORY_RATES[listing.type]?.operatorFee;
  return <form className="space-y-4" onSubmit={event => {
    event.preventDefault();
    if (stale || !unit || saving) return;
    void save(() => send(`/api/listings/${encodeURIComponent(listingId)}/update`, "PATCH", {
      expectedPrice: expectedListingPrice(listing),
      expectedMaxGuests: listing.maxGuests,
      priceAmount: Number(price), priceUnit: unit, maxGuests: Number(guests), ...(askPolicy ? { cancellationPolicy: policy } : {}),
    }));
  }}>
    {stale && <p role="alert" className="text-sm text-red-700">The saved details have changed. <button type="button" className={textLink} onClick={() => window.location.reload()}>Reload to review them</button> before saving.</p>}
    {listing.priceCurrency && <ServiceDraft listingId={listingId} listingType={listing.type} currency={listing.priceCurrency}
      price={price} unit={unit} guests={guests} disabled={saving || stale}
      onApply={changes => {
        if (changes.price !== undefined) setPrice(changes.price);
        if (changes.unit !== undefined) setUnit(changes.unit);
        if (changes.guests !== undefined) setGuests(changes.guests);
      }} />}
    <div className="grid grid-cols-2 gap-4">
      <label className={label}>{listing.priceCurrency && listing.priceCurrency !== "USD" ? `Price in ${listing.priceCurrency}` : "Price in US dollars"}<input required type="number" inputMode="decimal" min="1" max="99999999" step="0.01" value={price} onChange={event => setPrice(event.target.value)} className={field} /></label>
      <label className={label}>Per<select required value={unit} onChange={event => setUnit(event.target.value)} className={field}><option value="">Choose unit</option>{options.map(value => <option key={value} value={value}>{priceUnitLabel(value)}</option>)}</select></label>
    </div>
    {commission !== undefined && <p className="rounded-xl bg-cream-50 p-3 text-sm text-navy-600">VakayGo keeps {Math.round(commission * 100)}% of each booking. Listing is free.{unit && Number(price) > 0 && <> Before promotions, your estimated earnings are <strong className="text-navy-700">{money(Number(price) * (1 - commission), listing.priceCurrency)}</strong> per {unit}.</>}</p>}
    {dining && <p className="rounded-xl bg-cream-50 p-3 text-sm text-navy-600">Travelers see this as your usual price. They send you a table request, which costs nothing: not for them, and not for you.</p>}
    {unit && listing.type === "transfer" && <p className="rounded-xl bg-cream-50 p-3 text-sm text-navy-600">{transferPrices(Number(price), unit, listing.priceCurrency)}</p>}
    {listing.type === "transport" && unit === "day" && <p className="text-sm text-navy-500">{ONE_DAY_RENTAL}</p>}
    <label className={label}>{listing.type === "stay" ? "Most guests who can stay" : dining ? "Largest group you can seat" : listing.type === "transfer" ? "Most passengers per booking" : "Most guests per booking"}<input required type="number" inputMode="numeric" min="1" max="10000" step="1" value={guests} onChange={event => setGuests(event.target.value)} className={field} /></label>
    {listing.type !== "stay" && !dining && <p className="text-sm text-navy-500">This is also the default number of spots per day. You can set a different daily limit in your calendar. {isPerBookingUnit(unit) && "Different groups can share the day’s spots. If you take only one group a day, block the day once it is booked."}</p>}
    {askPolicy && <label className={label}>Cancellation policy<select required value={policy} onChange={event => setPolicy(event.target.value)} className={field}>
      <option value="">Choose one</option>
      {(["flexible", "moderate", "strict", "non_refundable"] as const).map(value => <option key={value} value={value}>{value === "non_refundable" ? "Non-refundable" : value.charAt(0).toUpperCase() + value.slice(1)}: {CANCELLATION_POLICIES[value].summary}</option>)}
    </select></label>}
    {askPolicy && policy && <p className="text-sm text-navy-500">{CANCELLATION_POLICIES[cancellationPolicyKey(policy)].details.join(" ")}</p>}
    {listing.type !== "stay" && Number(guests) > 0 && Number(guests) !== listing.maxGuests &&
      <p className="rounded-xl bg-gold-50 p-3 text-sm text-navy-700">Saving this group size can also change the daily limit to {guests} on calendar dates that use the previous default. Check your calendar after saving.</p>}
    <p className="text-sm text-navy-500">Saving does not confirm your prices. You can review and confirm them separately.</p>
    <SaveRow saving={saving} error={error} disabled={stale} text="Save" />
    {onCancel && <button type="button" onClick={onCancel} className={`${textLink} block text-sm`}>Keep it as it was</button>}
  </form>;
}

/** What the listing opens with, once nothing is missing. The owner may never have typed any of it. */
function ListingOnFile({ id, listing, waiting, onChange }: { id: string; listing: Listing; waiting: boolean; onChange: () => void }) {
  const price = Number(listing.priceAmount);
  const commission = CATEGORY_RATES[listing.type]?.operatorFee;
  const dining = listing.type === "dining";
  const guest = listing.type === "transfer" ? "passenger" : "guest";
  const guests = `${Number(listing.maxGuests).toLocaleString("en-US")} ${guest}${listing.maxGuests === 1 ? "" : "s"}`;
  const seen = dining ? "This is what travelers will see" : "This is what travelers will book";
  return <section aria-label="What travelers can book" className="mt-5 rounded-2xl border border-teal-200 bg-teal-50/70 p-4 text-sm text-navy-700">
    <h2 className="flex items-center gap-3 font-medium">
      {waiting ? <Clock size={18} className="shrink-0 text-teal-700" aria-hidden="true" /> : <CheckCircle2 size={18} className="shrink-0 text-teal-700" aria-hidden="true" />}
      <span>{waiting ? `Your listing is with our team for review. ${seen}:` : `${seen}. Is it right?`}</span>
    </h2>
    <ul className="mt-2 list-disc space-y-1 pl-12">
      <li><strong>{money(price, listing.priceCurrency)} per {listing.priceUnit}</strong>{dining ? " as your usual price" : commission !== undefined && <> · Estimated earnings of {money(price * (1 - commission), listing.priceCurrency)} before promotions</>}</li>
      {listing.type === "transfer" && <li>{transferPrices(price, listing.priceUnit, listing.priceCurrency)}</li>}
      {listing.type === "transport" && listing.priceUnit === "day" && <li>{ONE_DAY_RENTAL}</li>}
      {dining
        ? <><li>Travelers send you a table request, for up to {guests}. It costs nothing: not for them, and not for you.</li></>
        : <>
          <li>Up to {guests}{listing.type !== "stay" && <> per booking. Your calendar sets the daily limit.{isPerBookingUnit(listing.priceUnit) && " Different groups can share the day’s spots."}</>}</li>
          <li>{CANCELLATION_POLICIES[cancellationPolicyKey(listing.cancellationPolicy)].details.join(" ")}</li>
        </>}
      <li>{typeof listing.openDays === "number" && listing.openDays < 90 ? `${listing.openDays} of the next 90 days ${listing.openDays === 1 ? "is" : "are"} open` : "The next 90 days are open unless you block them"}</li>
    </ul>
    <p className="mt-3 flex flex-wrap gap-x-5 gap-y-2 pl-[30px]">
      <button type="button" onClick={onChange} className={textLink}>Change price or guests</button>
      <Link href={`/operator/listings/${id}/calendar`} className={textLink}>Block days</Link>
    </p>
  </section>;
}

function CompanyPrefill({ listingId, onFill }: { listingId: string; onFill: (company: Business) => void }) {
  const url = `/api/operator/onboarding/${encodeURIComponent(listingId)}/company-details`;
  const [sources, setSources] = useState<{ id: string; title: string }[]>([]);
  const [source, setSource] = useState("");
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    request.current = controller;
    void fetch(url, { cache: "no-store", signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .then(data => {
        if (!controller.signal.aborted && Array.isArray(data?.sources)) setSources(data.sources);
      })
      .catch(() => { /* Optional shortcut. Manual setup stays available. */ });
    return () => controller.abort();
  }, [url]);
  if (!sources.length) return null;
  const selected = sources.length === 1 ? sources[0].id : source;
  async function fill() {
    const signal = request.current?.signal;
    setLoading(true); setFailed(false);
    try {
      const response = await fetch(`${url}?source=${encodeURIComponent(selected)}`, { cache: "no-store", signal });
      const data = response.ok && await response.json();
      if (!data?.business) throw new Error();
      if (!signal?.aborted) onFill(data.business);
    } catch {
      if (!signal?.aborted) setFailed(true);
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }
  return <div className="space-y-2 rounded-xl bg-cream-50 p-4 text-sm text-navy-600">
    {sources.length === 1
      ? <p className="break-words">Same company as <strong>{sources[0].title}</strong>?</p>
      : <label className={label}>Reuse company details from another listing
        <select value={source} disabled={loading} onChange={event => { setSource(event.target.value); setFailed(false); }} className={field}>
          <option value="">Choose a listing</option>
          {sources.map(item => <option value={item.id} key={item.id}>{item.title}</option>)}
        </select>
      </label>}
    <button type="button" disabled={loading || !selected} onClick={fill}
      className="min-h-11 rounded-xl border border-gold-700 bg-white px-4 py-2 font-semibold text-gold-700 disabled:opacity-50">
      {loading ? "Loading details…" : "Fill empty company fields"}
    </button>
    {failed && <p role="alert" className="text-red-700">We couldn’t load those details. Try again or enter them below.</p>}
  </div>;
}

function BusinessForm({ listingId, status, onSaved }: { listingId: string; status: Status; onSaved: () => Promise<Status | null> }) {
  const onlyAgreement = status.requirements.business && status.requirements.representative;
  const termsMatch = status.termsVersion === OPERATOR_TERMS_VERSION;
  const [expectedBusiness, setExpectedBusiness] = useState(status.business);
  const [business, setBusiness] = useState<Business>(status.business);
  const [filled, setFilled] = useState(false);
  const [authority, setAuthority] = useState(status.requirements.representative);
  const [reviewRequired, setReviewRequired] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  // Remembers which version was ticked, so a version published meanwhile is never accepted unseen.
  const [acceptedVersion, setAcceptedVersion] = useState<string | null>(null);
  const { saving, error, save } = useSave(onSaved);
  const set = (key: keyof Business) => (event: { target: { value: string } }) => {
    setBusiness({ ...business, [key]: event.target.value });
    setAuthority(false); setAcceptedVersion(null);
  };
  function reviewLatest(latest: Business) {
    setBusiness(latest); setExpectedBusiness(latest);
    setAuthority(false); setAcceptedVersion(null); setFilled(false);
    setReviewRequired(true); setRefreshFailed(false);
  }
  // Another part can reload setup while this form is open. Never pair its
  // newer server snapshot with a draft or approvals for the earlier details.
  if ((Object.keys(expectedBusiness) as (keyof Business)[]).some(key => expectedBusiness[key] !== status.business[key])) {
    reviewLatest(status.business);
  }
  function fillEmpty(company: Business) {
    // Keep edits made while the details were being fetched.
    setBusiness(current => ({
      legalName: current.legalName.trim() ? current.legalName : company.legalName,
      country: current.country || company.country,
      address: current.address.trim() ? current.address : company.address,
      representativeName: current.representativeName.trim() ? current.representativeName : company.representativeName,
    }));
    setAuthority(false); setAcceptedVersion(null); setFilled(true);
  }
  return <form className="space-y-4" onSubmit={event => {
    event.preventDefault();
    if (!termsMatch || refreshFailed || !authority || acceptedVersion !== OPERATOR_TERMS_VERSION) return;
    void save(async () => {
      try {
        await send(`/api/operator/onboarding/${encodeURIComponent(listingId)}`, "PATCH", {
          business, expectedBusiness, authorityAccepted: authority, termsAccepted: true, termsVersion: acceptedVersion,
        });
      } catch (cause) {
        setAcceptedVersion(null);
        if (cause instanceof SaveFailure && cause.status === 409) {
          setAuthority(false);
          const latest = await onSaved();
          if (latest) reviewLatest(latest.business);
          else setRefreshFailed(true);
        } else await onSaved();
        throw cause;
      }
    });
  }}>
    {reviewRequired && <p role="status" className="rounded-xl bg-gold-50 p-3 text-sm text-navy-700">Review the latest saved details below. Check both boxes again before saving.</p>}
    {onlyAgreement
      ? <p className="rounded-xl bg-cream-50 p-3 text-sm text-navy-600">{business.legalName}, {business.address}, {COUNTRIES.find(item => item.code === business.country)?.name || business.country}. Represented by {business.representativeName}. <Link href={`/operator/onboarding/${encodeURIComponent(listingId)}#company-details`} className="font-semibold text-gold-700 underline">Change these details</Link></p>
      : <>
        {filled
          ? <p role="status" className="rounded-xl bg-cream-50 p-3 text-sm text-navy-600">Empty fields filled. Review the company details below, then confirm your authority and accept the terms before saving.</p>
          : !saving && Object.values(business).some(value => !value.trim()) && <CompanyPrefill listingId={listingId} onFill={fillEmpty} />}
        <label className={label}>Legal company name<input required minLength={2} maxLength={200} autoComplete="organization" value={business.legalName} onChange={set("legalName")} className={field} /></label>
        <label className={label}>Country or territory where it is registered<select required value={business.country} onChange={set("country")} className={field}><option value="">Select country or territory</option>{COUNTRIES.map(({ code, name }) => <option key={code} value={code}>{name}</option>)}</select></label>
        {business.country === "US" && <UnitedStatesNotice />}
        <label className={label}>Registered business address<textarea required minLength={8} maxLength={1000} rows={2} value={business.address} onChange={set("address")} className={field} /></label>
        <label className={label}>Your full name<input required minLength={2} maxLength={200} autoComplete="name" value={business.representativeName} onChange={set("representativeName")} className={field} /></label>
      </>}
    {termsMatch && <details className="rounded-xl border border-cream-300 bg-cream-50 text-sm text-navy-700">
      <summary className="cursor-pointer p-4 font-semibold">Read the operator terms here</summary>
      <div className="space-y-5 px-4 pb-4"><OperatorTermsContent inline /></div>
    </details>}
    <Link href="/operator/onboarding/terms" target="_blank" rel="noopener noreferrer" className={`inline-block text-sm ${textLink}`}>Open operator terms in a new tab</Link>
    {(!termsMatch || refreshFailed) && <div role="alert" className="rounded-xl bg-gold-50 p-3 text-sm text-navy-700">
      <p>{!termsMatch ? `The current operator terms are version ${status.termsVersion}. Reload this page to review and accept the current operator terms.` : "We couldn’t refresh your company details. Reload this page before confirming them."}</p>
      <button type="button" className={`mt-2 ${textLink}`} onClick={() => window.location.reload()}>Reload setup</button>
    </div>}
    <label className={tick}><input type="checkbox" required disabled={saving || refreshFailed || !termsMatch} checked={authority} onChange={event => setAuthority(event.target.checked)} className="mt-1" />I am authorized to represent this company and manage this listing.</label>
    <label className={tick}><input type="checkbox" required disabled={saving || refreshFailed || !termsMatch} checked={termsMatch && acceptedVersion === OPERATOR_TERMS_VERSION} onChange={event => setAcceptedVersion(event.target.checked ? OPERATOR_TERMS_VERSION : null)} className="mt-1" /><span>I have read and accept the operator terms (version {status.termsVersion}).</span></label>
    <SaveRow saving={saving} error={error} disabled={!termsMatch || refreshFailed} text={onlyAgreement ? "Accept and save" : "Save"} />
  </form>;
}

function PayoutForm({ listingId, business, onSaved }: { listingId: string; business: Business; onSaved: () => Promise<unknown> }) {
  const [method, setMethod] = useState<PayoutMethod>("wise");
  const [currency, setCurrency] = useState("USD");
  // null = untouched: follow the company details, which may be saved on this same page a moment earlier.
  const [holder, setHolder] = useState<string | null>(null);
  const [taxCountry, setTaxCountry] = useState<string | null>(null);
  const [bankCountry, setBankCountry] = useState<string | null>(null);
  const [emails, setEmails] = useState({ paypal: "", wise: "" });
  const [bankName, setBankName] = useState("");
  const [swift, setSwift] = useState("");
  const [account, setAccount] = useState("");
  const [branch, setBranch] = useState("");
  const [taxId, setTaxId] = useState("");
  const [noTaxId, setNoTaxId] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const { saving, error, save } = useSave(onSaved);
  const paysTaxIn = taxCountry ?? business.country;
  const bankIn = bankCountry ?? business.country;
  const name = holder ?? business.legalName;
  const bank = method === "bank_wire";
  const unitedStates = paysTaxIn === "US";
  const countries = <><option value="">Select country or territory</option>{COUNTRIES.map(({ code, name: country }) => <option key={code} value={code}>{country}</option>)}</>;
  return <form id="payout-details" tabIndex={-1} className="scroll-mt-24 space-y-4" onSubmit={event => {
    event.preventDefault();
    if (unitedStates || !confirmed) return;
    void save(() => send("/api/operator/payout-profile", "PUT", {
      listingId, payoutMethod: method, payoutCurrency: currency, bankAccountHolder: name,
      paypalEmail: method === "paypal" ? emails.paypal : null, wiseRecipientEmail: method === "wise" ? emails.wise : null,
      bankName: bank ? bankName : null, bankCountry: bank ? bankIn : null, bankAccountNumber: bank ? account : null,
      bankSwiftBic: bank ? swift : null, bankRoutingOrBranch: bank ? branch || null : null,
      taxCountry: paysTaxIn, taxId: noTaxId ? null : taxId, noTaxId, taxDetailsConfirmed: confirmed,
    }));
  }}>
    <fieldset disabled={saving}>
      <legend className={label}>Pay me by</legend>
      <div className="mt-2 grid gap-2 sm:grid-cols-3">
        {payoutChoices.map(choice => <label key={choice.value} className={`flex cursor-pointer items-center gap-2 rounded-xl border p-3 text-sm text-navy-700 ${method === choice.value ? "border-teal-600 bg-teal-50" : "border-cream-300"}`}>
          <input type="radio" name="payout-method" className="size-4 shrink-0 accent-teal-700" value={choice.value} checked={method === choice.value}
            onChange={() => { setMethod(choice.value); setConfirmed(false); }} />
          <span><strong>{choice.name}</strong><span className="ml-2 text-xs text-navy-500 sm:ml-0 sm:block">{choice.detail}</span></span>
        </label>)}
      </div>
    </fieldset>
    <div className="grid gap-4 sm:grid-cols-2">
      <label className={label}>Currency<select value={currency} onChange={event => setCurrency(event.target.value)} className={field}>{PAYOUT_CURRENCY_OPTIONS.map(option => <option key={option.code} value={option.code}>{option.label}</option>)}</select></label>
      <label className={label}>Name on the account<input required minLength={2} maxLength={256} value={name} onChange={event => setHolder(event.target.value)} className={field} /></label>
      {!bank && <label key={method} className={label}>{method === "paypal" ? "PayPal email" : "Wise email"}<input required type="email" maxLength={320} value={emails[method]} onChange={event => setEmails({ ...emails, [method]: event.target.value })} className={field} /></label>}
      {bank && <>
        <label className={label}>Bank name<input required minLength={2} maxLength={256} value={bankName} onChange={event => setBankName(event.target.value)} className={field} /></label>
        <label className={label}>Bank country<select required value={bankIn} onChange={event => setBankCountry(event.target.value)} className={field}>{countries}</select></label>
        <label className={label}>SWIFT / BIC code<input required value={swift} onChange={event => setSwift(event.target.value.toUpperCase().replace(/\s+/g, ""))} className={field} /></label>
        <label className={label}>Account number or IBAN<input required minLength={4} maxLength={128} autoComplete="off" value={account} onChange={event => setAccount(event.target.value)} className={field} /></label>
        <label className={label}>Branch or routing number (optional)<input maxLength={128} value={branch} onChange={event => setBranch(event.target.value)} className={field} /></label>
      </>}
      <label className={label}>Country where the business pays tax<select required value={paysTaxIn} onChange={event => setTaxCountry(event.target.value)} className={field}>{countries}</select></label>
      <label className={label}>Tax number<input required={!noTaxId} disabled={noTaxId} maxLength={128} value={noTaxId ? "" : taxId} onChange={event => setTaxId(event.target.value)} placeholder="TIN, RNC, RFC, VAT or similar" className={field} /></label>
    </div>
    <label className={tick}><input type="checkbox" checked={noTaxId} onChange={event => setNoTaxId(event.target.checked)} className="mt-1" />This business does not have a tax number.</label>
    <label className={tick}><input type="checkbox" required checked={confirmed} onChange={event => setConfirmed(event.target.checked)} className="mt-1" />These details are correct, the payout account belongs to this business, and this business is responsible for its own taxes.</label>
    {unitedStates && <UnitedStatesNotice />}
    <p className="text-sm text-navy-500">We keep these details private and never show them on your listing. Our team usually reviews them within two business days.</p>
    <SaveRow saving={saving} error={error} disabled={unitedStates} text="Save payout details" />
    <p className="text-sm text-navy-600"><a className={textLink} href={`mailto:${SUPPORT}?subject=${encodeURIComponent("Payout setup help for listing " + listingId)}`}>Ask us for help with payouts</a>. Please keep tax and account details out of email.</p>
  </form>;
}

export default function FinishSetupPage({ params }: { params: Promise<{ listingId: string }> }) {
  const { listingId } = use(params);
  const [status, setStatus] = useState<Status | null>(null);
  const [listing, setListing] = useState<Listing | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [wrongAccount, setWrongAccount] = useState(false);
  const [editing, setEditing] = useState(false);
  const { user, signOut } = useAuth();
  const latest = useRef(0);
  const id = encodeURIComponent(listingId);

  const load = useCallback(async (): Promise<Status | null> => {
    const request = ++latest.current;
    const read = async (url: string) => {
      const response = await fetch(url, { cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      if ((response.status === 403 && data.code !== "email_unverified") || response.status === 404) throw new WrongAccount();
      if (!response.ok) throw new Error(data.error || "Your setup could not be loaded.");
      return data;
    };
    try {
      const [current, editable] = await Promise.all([
        // refresh=1 re-reads the payment provider for a Stripe business; without a Stripe account it does nothing.
        read(`/api/operator/onboarding/${encodeURIComponent(listingId)}?refresh=1`),
        read(`/api/operator/listings/${encodeURIComponent(listingId)}`),
      ]);
      if (request !== latest.current) return null;
      if (current.canManage !== true || current.listingId !== listingId || !current.requirements || !editable.listing) throw new Error("Your setup could not be loaded.");
      setStatus(current); setListing(editable.listing); setError(""); setWrongAccount(false);
      return current;
    } catch (cause) {
      if (request !== latest.current) return null;
      setWrongAccount(cause instanceof WrongAccount);
      setError(cause instanceof Error && cause.message ? cause.message : "Your setup could not be loaded.");
      return null;
    } finally { if (request === latest.current) setLoading(false); }
  }, [listingId]);
  useEffect(() => {
    setLoading(true); setStatus(null); setListing(null); setEditing(false);
    void load();
    const counter = latest;
    return () => { counter.current++; };
  }, [load]);
  const activation = useSave(load);

  if (loading) return <div className="p-8" role="status"><Loader2 className="animate-spin" aria-label="Loading your setup" /></div>;
  if (wrongAccount && !status) return <div className="mx-auto max-w-2xl p-5 sm:p-8">
    <h1 className="text-2xl font-bold text-navy-700">This listing is on another account</h1>
    <p role="alert" className="mt-3 text-navy-600">You are signed in{user?.email ? <> as <strong>{user.email}</strong></> : null}, and this listing does not belong to that account. Sign in with the email address you claimed it with.</p>
    <button type="button" onClick={() => { void signOut().catch(() => undefined).then(() => { window.location.assign(signInHref(null, { method: "email", next: `/operator/setup/${listingId}` })); }); }} className={`mt-5 ${primary}`}>Use another account</button>
    <p className="mt-6 text-sm text-navy-500">Need help? Write to <a href={`mailto:${SUPPORT}`} className={textLink}>{SUPPORT}</a>.</p>
  </div>;
  if (!status || !listing) return <div className="mx-auto max-w-2xl p-5 sm:p-8">
    <h1 className="text-2xl font-bold text-navy-700">Finish setting up</h1>
    <p role="alert" className="mt-5 rounded-xl bg-red-50 p-4 text-red-700">{error || "Your setup could not be loaded."}</p>
    <button type="button" onClick={() => { setLoading(true); void load(); }} className={`mt-4 ${primary}`}>Try again</button>
    <Link href="/operator/listings" className="ml-4 mt-4 inline-block font-semibold text-gold-700">Go to your listings</Link>
  </div>;

  const r = status.requirements;
  const gaps = status.listingGaps ?? null;
  const payout = status.payoutProfile;
  const listingStatus = status.listing.status || "active";
  const inReview = listingStatus === "pending_review";
  const suspended = status.reason === "suspended";
  const companyDone = r.business && r.representative && r.terms;
  const payoutVerified = !!payout && payout.status === "verified" && !payout.revoked && payout.taxDetailsComplete;
  const payoutDone = r.payments || payoutVerified;
  const payoutWaiting = !payoutDone && !!payout && payout.status === "pending_review" && !payout.revoked;
  const usesStripe = status.stripe.connected || (!!status.business.country && status.allowedPaymentCountries.includes(status.business.country));
  const fieldsMissing = !!gaps && (gaps.price || gaps.capacity || gaps.policy || gaps.unit === true);
  const listingLive = listingStatus === "active";
  const listingDone = r.listing && (listingLive || inReview);
  const needsPrice = status.priceCurrent === false || status.reason === "price_unconfirmed";
  const left = [!listingDone || needsPrice, !companyDone, !payoutDone && !payoutWaiting].filter(Boolean).length;
  const publicPath = `/${status.listing.islandSlug}/${status.listing.slug}`;
  const blocked = suspended || !r.claim;
  const showPrices = !blocked && listingDone && !editing;
  const payoutOnly = !blocked && !needsPrice && !payout && !usesStripe && !payoutDone && listingDone && listingLive && companyDone && status.business.country !== "US";
  const canOpen = status.bookingsEnabled && r.payments && !r.activation && left === 0 && !inReview;

  return <div className="mx-auto max-w-2xl p-5 sm:p-8">
    <h1 className="text-2xl font-bold text-navy-700 sm:text-3xl">Finish setting up {status.listing.title}</h1>
    {!blocked && <p role="status" className="mt-2 text-navy-500">{
      companyDone && needsPrice && listingDone
        ? editing ? "Save your changes before confirming your prices."
          : payoutWaiting ? "You can confirm prices now while we review your payout details. Bookings stay closed during review."
          : inReview ? "You can confirm prices now while we review your listing. Bookings stay closed during review."
          : "Confirm your saved prices before travelers can book. They can still ask for a price by message."
        : status.eligible
        ? "Your listing is live. Travelers can book it now."
        : left > 0
          ? payoutOnly ? "One thing left. Choose how to receive your earnings." : `${left === 1 ? "One thing" : left === 2 ? "Two things" : "Three things"} left before travelers can book. This page shows only what is missing.`
          : payoutWaiting || inReview
            ? "That is everything we need from you."
            : canOpen ? "Everything is ready." : "Your details are saved. Bookings are still closed. Contact support if you need help."}</p>}
    {showPrices && needsPrice && <a className={companyDone ? `mt-4 ${primary}` : `mt-2 inline-flex min-h-11 items-center gap-2 ${textLink}`} href="#confirm-prices">Review and confirm prices<ArrowRight size={16} aria-hidden="true" /></a>}
    {payoutOnly && <a className={`mt-4 ${primary}`} href="#payout-details">Choose how to get paid<ArrowRight size={16} aria-hidden="true" /></a>}
    {error && <p role="alert" className="mt-5 rounded-xl bg-red-50 p-4 text-sm text-red-700">{error}</p>}

    {!suspended && <div className="mt-4"><OperatorGuide market="directory" language="en" listingId={listingId} companyOnPage={!blocked} /></div>}
    {suspended && <Part title="Setup is paused"><p className="text-sm text-navy-600">This listing is on hold. Write to <a href={`mailto:${SUPPORT}`} className="font-semibold text-gold-700 underline">{SUPPORT}</a> and we will help.</p></Part>}
    {!suspended && !r.claim && (inReview
      ? <Done waiting>Your new listing is with our team for review. Nothing is needed from you right now.</Done>
      : <Part title="First, confirm this is your business"><Link href={`/operator/claim/${id}`} className={primary}>Confirm your business<ArrowRight size={16} aria-hidden="true" /></Link></Part>)}

    {!blocked && <>
      {!companyDone && <div id="company-details" tabIndex={-1} className="scroll-mt-24">
        <Part title={r.business && r.representative ? "The operator terms" : "Your company"} intro={r.business && r.representative && status.acceptedTermsVersion ? "The terms were updated after you accepted them, so we need your OK on the new version." : undefined}>
          <BusinessForm key={listingId} listingId={listingId} status={status} onSaved={load} />
        </Part>
      </div>}

      {editing && r.listing
        ? <Part title="What travelers can book"><ListingForm listingId={listingId} listing={listing} gaps={gaps} onSaved={async saved => { setListing({ ...listing, ...saved }); setEditing(false); await load(); }} onCancel={() => setEditing(false)} /></Part>
        : listingDone
        ? <ListingOnFile id={id} listing={listing} waiting={inReview} onChange={() => setEditing(true)} />
        : fieldsMissing
          ? <Part title={gaps.price || gaps.unit ? "Your price" : gaps.capacity ? "Your group size" : "Your cancellation policy"} intro={!gaps.price && !gaps.unit ? "The price below is the one we have for you. Change it if it isn't right." : undefined}><ListingForm key={JSON.stringify({ ...gaps, openDates: null })} listingId={listingId} listing={listing} gaps={gaps} onSaved={load} /></Part>
          : gaps?.openDates
            ? <Part title="Your open dates" intro="Mark the days you can take guests. Travelers can only book open dates."><Link href={`/operator/listings/${id}/calendar`} className={primary}>Open the calendar<ArrowRight size={16} aria-hidden="true" /></Link></Part>
            : <Part title="Your listing" intro={listingLive ? "Something on your listing page still needs to be corrected before it can be booked." : "Your listing is not published. Publish it from its page."}><Link href={`/operator/listings/${id}`} className={primary}>Open your listing<ArrowRight size={16} aria-hidden="true" /></Link></Part>}

      {showPrices && <div id="confirm-prices" tabIndex={-1} className="mt-5 scroll-mt-24 rounded-xl focus-visible:outline-teal-600">
        <PriceConfirmation key={JSON.stringify([listingId, listing.priceAmount, listing.priceUnit, listing.priceCurrency, listing.maxGuests])}
          listingId={listingId} listingType={listing.type} title={status.listing.title} onConfirmed={load} />
      </div>}

      {companyDone && <div id="company-details" tabIndex={-1} className="scroll-mt-24">
        <Done>Company details and terms are done. <Link href={`/operator/onboarding/${id}#company-details`} className={textLink}>Review company details</Link></Done>
      </div>}

      {payoutDone
        ? <Done>Payout details are approved.</Done>
        : payoutWaiting
          ? <Done waiting>We are checking your payout details, usually within two business days. {left > 0 ? "You can finish the rest meanwhile." : !inReview && status.bookingsEnabled && "Once approved, check here to see if bookings are open."} Made a mistake? <Link href={`/operator/payouts?listingId=${id}`} className={textLink}>Change payout details</Link></Done>
          : payout
            ? <Part title="How you get paid" intro="We could not approve the payout details you sent. Check them and send them again.">{payout.note && <p className="mb-4 rounded-xl bg-gold-50 p-3 text-sm text-navy-700"><strong>Our team wrote:</strong> {payout.note}</p>}<Link href={`/operator/payouts?listingId=${id}`} className={primary}>Update payout details<ArrowRight size={16} aria-hidden="true" /></Link></Part>
            : usesStripe
              ? <Part title="How you get paid" intro="Businesses in your country are paid through Stripe, which checks your company and bank details."><Link href={`/operator/onboarding/${id}#payments`} className={primary}>Continue to payments<ArrowRight size={16} aria-hidden="true" /></Link></Part>
              : <Part title="How you get paid" intro="After a trip ends and payment clears, eligible earnings of $100 or more go into weekly payout review. Transfers are sent separately."><PayoutForm listingId={listingId} business={status.business} onSaved={load} /></Part>}

      {r.activation && left === 0
        ? <Link href={publicPath} className={`mt-6 ${primary}`}>See your listing<ArrowRight size={16} aria-hidden="true" /></Link>
        : canOpen && <Part title="Open for bookings" intro="Every check has passed. Travelers can book as soon as you open the listing.">
          <form className="space-y-4" onSubmit={event => { event.preventDefault(); void activation.save(() => send(`/api/operator/onboarding/${id}`, "POST", { action: "activate" })); }}>
            <SaveRow saving={activation.saving} error={activation.error} text="Open my listing for bookings" />
          </form>
        </Part>}
    </>}
    <p className="mt-6 text-sm text-navy-500">Need help? Write to <a href={`mailto:${SUPPORT}`} className="font-semibold text-gold-700 underline">{SUPPORT}</a>.</p>
  </div>;
}
