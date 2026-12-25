"use client";

import { operatorFetch as fetch } from "@/lib/operator-session";

import { use, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2, Clock, Loader2 } from "lucide-react";
import { CANCELLATION_POLICIES } from "@/lib/cancellation";
import { COUNTRIES } from "@/lib/countries";
import { isBookablePriceUnit, priceUnitLabel, priceUnitsForType } from "@/lib/listing-price-units";
import type { ListingGaps } from "@/lib/onboarding-nudges";
import { PAYOUT_CURRENCY_OPTIONS } from "@/lib/payout-options";
import { CATEGORY_RATES } from "@/lib/pricing";

/**
 * One page with only what a claimed business still has to fill in before
 * travelers can book: price and group size, company details and terms, payout
 * and tax details. Each part saves on its own through the same routes as the
 * full pages (/operator/listings, /operator/onboarding, /operator/payouts), so
 * every rule and review stays where it was; payouts are still approved by a
 * person, and that approval opens the listing when everything else is done.
 */

type Business = { legalName: string; country: string; address: string; representativeName: string };
type Requirements = Record<"claim" | "business" | "representative" | "terms" | "listing" | "payments" | "activation", boolean>;
type Status = {
  listingId: string; canManage: boolean; eligible: boolean; reason: string; bookingsEnabled: boolean;
  listing: { title: string; slug: string; islandSlug: string; status?: string };
  requirements: Requirements; business: Business; termsVersion: string; acceptedTermsVersion?: string | null;
  allowedPaymentCountries: string[]; stripe: { connected: boolean }; listingGaps?: ListingGaps | null;
  payoutProfile?: { status: "pending_review" | "verified" | "rejected"; revoked: boolean; taxDetailsComplete: boolean };
};
type Listing = { type: string; priceAmount: string | null; priceUnit: string | null; maxGuests: number | null; cancellationPolicy: string | null };
type PayoutMethod = "paypal" | "wise" | "bank_wire";

const SUPPORT = "support@vakaygo.com";
const field = "mt-1 min-h-[50px] w-full rounded-xl border border-cream-300 bg-white p-3 text-base font-normal text-navy-700 disabled:bg-cream-100";
const label = "block text-sm font-semibold text-navy-600";
const tick = "flex items-start gap-3 text-sm text-navy-600";
const primary = "inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gold-700 px-5 py-3 font-semibold text-white disabled:opacity-50 sm:w-auto";

async function send(url: string, method: "PATCH" | "PUT" | "POST", body: unknown) {
  const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof data.error === "string" && data.error !== "Failed" ? data.error : "This could not be saved. Please try again.");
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

function ListingForm({ listingId, listing, gaps, onSaved }: { listingId: string; listing: Listing; gaps: ListingGaps; onSaved: () => Promise<unknown> }) {
  const units = priceUnitsForType(listing.type);
  const askPrice = gaps.price || gaps.unit === true;
  const [price, setPrice] = useState(Number(listing.priceAmount) > 0 ? String(Number(listing.priceAmount)) : "");
  const [unit, setUnit] = useState<string>(isBookablePriceUnit(listing.priceUnit) ? listing.priceUnit : units[0]);
  const [guests, setGuests] = useState("");
  const [policy, setPolicy] = useState("");
  const { saving, error, save } = useSave(onSaved);
  const options = isBookablePriceUnit(unit) && !units.includes(unit) ? [...units, unit] : units;
  const commission = CATEGORY_RATES[listing.type]?.operatorFee;
  return <form className="space-y-4" onSubmit={event => {
    event.preventDefault();
    void save(() => send(`/api/listings/${encodeURIComponent(listingId)}/update`, "PATCH", {
      ...(askPrice ? { priceAmount: Number(price), priceUnit: unit } : {}),
      ...(gaps.capacity ? { maxGuests: Number(guests) } : {}),
      ...(gaps.policy ? { cancellationPolicy: policy } : {}),
    }));
  }}>
    {askPrice && <div className="grid grid-cols-2 gap-4">
      <label className={label}>Price in US dollars<input required type="number" inputMode="decimal" min="1" step="0.01" value={price} onChange={event => setPrice(event.target.value)} className={field} /></label>
      <label className={label}>Per<select required value={unit} onChange={event => setUnit(event.target.value)} className={field}>{options.map(value => <option key={value} value={value}>{priceUnitLabel(value)}</option>)}</select></label>
    </div>}
    {askPrice && commission !== undefined && <p className="rounded-xl bg-cream-50 p-3 text-sm text-navy-600">VakayGo keeps {Math.round(commission * 100)}% of each booking{Number(price) > 0 ? <>, so you receive <strong className="text-navy-700">${(Number(price) * (1 - commission)).toFixed(2)}</strong> per {unit}</> : null}. Listing is free.</p>}
    {gaps.capacity && <label className={label}>Most guests you can take at once<input required type="number" inputMode="numeric" min="1" max="10000" step="1" value={guests} onChange={event => setGuests(event.target.value)} className={field} /></label>}
    {gaps.policy && <label className={label}>Cancellation policy<select required value={policy} onChange={event => setPolicy(event.target.value)} className={field}>
      <option value="">Choose one</option>
      {(["flexible", "moderate", "strict", "non_refundable"] as const).map(value => <option key={value} value={value}>{value === "non_refundable" ? "Non-refundable" : value.charAt(0).toUpperCase() + value.slice(1)}: {CANCELLATION_POLICIES[value].summary}</option>)}
    </select></label>}
    <p className="text-sm text-navy-500">You can change this at any time on your listing page.</p>
    <SaveRow saving={saving} error={error} text="Save" />
  </form>;
}

function BusinessForm({ listingId, status, onSaved }: { listingId: string; status: Status; onSaved: () => Promise<unknown> }) {
  const onlyAgreement = status.requirements.business && status.requirements.representative;
  const [business, setBusiness] = useState<Business>(status.business);
  const [authority, setAuthority] = useState(status.requirements.representative);
  // Remembers which version was ticked, so a version published meanwhile is never accepted unseen.
  const [acceptedVersion, setAcceptedVersion] = useState<string | null>(null);
  const { saving, error, save } = useSave(onSaved);
  const set = (key: keyof Business) => (event: { target: { value: string } }) => setBusiness({ ...business, [key]: event.target.value });
  return <form className="space-y-4" onSubmit={event => {
    event.preventDefault();
    void save(async () => {
      try {
        await send(`/api/operator/onboarding/${encodeURIComponent(listingId)}`, "PATCH", {
          business, authorityAccepted: authority, termsAccepted: acceptedVersion === status.termsVersion, termsVersion: status.termsVersion,
        });
      } catch (cause) { await onSaved(); throw cause; }
    });
  }}>
    {onlyAgreement
      ? <p className="rounded-xl bg-cream-50 p-3 text-sm text-navy-600">{business.legalName}, {business.address}. Represented by {business.representativeName}. <Link href={`/operator/onboarding/${encodeURIComponent(listingId)}#company-details`} className="font-semibold text-gold-700 underline">Change these details</Link></p>
      : <>
        <label className={label}>Legal company name<input required minLength={2} maxLength={200} autoComplete="organization" value={business.legalName} onChange={set("legalName")} className={field} /></label>
        <label className={label}>Country or territory where it is registered<select required value={business.country} onChange={set("country")} className={field}><option value="">Select country or territory</option>{COUNTRIES.map(({ code, name }) => <option key={code} value={code}>{name}</option>)}</select></label>
        <label className={label}>Registered business address<textarea required minLength={8} maxLength={1000} rows={2} value={business.address} onChange={set("address")} className={field} /></label>
        <label className={label}>Your full name<input required minLength={2} maxLength={200} autoComplete="name" value={business.representativeName} onChange={set("representativeName")} className={field} /></label>
      </>}
    <label className={tick}><input type="checkbox" required checked={authority} onChange={event => setAuthority(event.target.checked)} className="mt-1" />I am authorized to represent this company and manage this listing.</label>
    <label className={tick}><input type="checkbox" required checked={acceptedVersion === status.termsVersion} onChange={event => setAcceptedVersion(event.target.checked ? status.termsVersion : null)} className="mt-1" /><span>I have read and accept the <Link href="/operator/onboarding/terms" target="_blank" className="font-semibold text-gold-700 underline">operator terms</Link> (version {status.termsVersion}).</span></label>
    <SaveRow saving={saving} error={error} text={onlyAgreement ? "Accept and save" : "Save"} />
  </form>;
}

function PayoutForm({ listingId, business, onSaved }: { listingId: string; business: Business; onSaved: () => Promise<unknown> }) {
  const [method, setMethod] = useState<PayoutMethod>("wise");
  const [currency, setCurrency] = useState("USD");
  // null = untouched: follow the company details, which may be saved on this same page a moment earlier.
  const [holder, setHolder] = useState<string | null>(null);
  const [taxCountry, setTaxCountry] = useState<string | null>(null);
  const [bankCountry, setBankCountry] = useState<string | null>(null);
  const [email, setEmail] = useState("");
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
  return <form className="space-y-4" onSubmit={event => {
    event.preventDefault();
    if (unitedStates) return;
    void save(() => send("/api/operator/payout-profile", "PUT", {
      listingId, payoutMethod: method, payoutCurrency: currency, bankAccountHolder: name,
      paypalEmail: method === "paypal" ? email : null, wiseRecipientEmail: method === "wise" ? email : null,
      bankName: bank ? bankName : null, bankCountry: bank ? bankIn : null, bankAccountNumber: bank ? account : null,
      bankSwiftBic: bank ? swift : null, bankRoutingOrBranch: bank ? branch || null : null,
      taxCountry: paysTaxIn, taxId: noTaxId ? null : taxId, noTaxId, taxDetailsConfirmed: confirmed,
    }));
  }}>
    <div className="grid gap-4 sm:grid-cols-2">
      <label className={label}>Pay me by<select value={method} onChange={event => setMethod(event.target.value as PayoutMethod)} className={field}><option value="wise">Wise</option><option value="paypal">PayPal</option><option value="bank_wire">Bank transfer</option></select></label>
      <label className={label}>Currency<select value={currency} onChange={event => setCurrency(event.target.value)} className={field}>{PAYOUT_CURRENCY_OPTIONS.map(option => <option key={option.code} value={option.code}>{option.label}</option>)}</select></label>
      <label className={label}>Name on the account<input required minLength={2} maxLength={256} value={name} onChange={event => setHolder(event.target.value)} className={field} /></label>
      {!bank && <label className={label}>{method === "paypal" ? "PayPal email" : "Wise email"}<input required type="email" maxLength={320} value={email} onChange={event => setEmail(event.target.value)} className={field} /></label>}
      {bank && <>
        <label className={label}>Bank name<input required minLength={2} maxLength={256} value={bankName} onChange={event => setBankName(event.target.value)} className={field} /></label>
        <label className={label}>Bank country<select required value={bankIn} onChange={event => setBankCountry(event.target.value)} className={field}>{countries}</select></label>
        <label className={label}>SWIFT / BIC code<input required minLength={8} maxLength={11} value={swift} onChange={event => setSwift(event.target.value.toUpperCase().replace(/\s+/g, ""))} className={field} /></label>
        <label className={label}>Account number or IBAN<input required minLength={4} maxLength={128} autoComplete="off" value={account} onChange={event => setAccount(event.target.value)} className={field} /></label>
        <label className={label}>Branch or routing number (optional)<input maxLength={128} value={branch} onChange={event => setBranch(event.target.value)} className={field} /></label>
      </>}
      <label className={label}>Country where the business pays tax<select required value={paysTaxIn} onChange={event => setTaxCountry(event.target.value)} className={field}>{countries}</select></label>
      <label className={label}>Tax number<input required={!noTaxId} disabled={noTaxId} maxLength={128} value={noTaxId ? "" : taxId} onChange={event => setTaxId(event.target.value)} placeholder="TIN, RNC, RFC, VAT or similar" className={field} /></label>
    </div>
    <label className={tick}><input type="checkbox" checked={noTaxId} onChange={event => setNoTaxId(event.target.checked)} className="mt-1" />This business does not have a tax number.</label>
    <label className={tick}><input type="checkbox" required checked={confirmed} onChange={event => setConfirmed(event.target.checked)} className="mt-1" />These details are correct, the payout account belongs to this business, and this business is responsible for its own taxes.</label>
    {unitedStates && <p role="alert" className="rounded-xl bg-gold-50 p-3 text-sm text-navy-700">We cannot pay out to businesses that pay tax in the United States yet. Write to <a href={`mailto:${SUPPORT}`} className="font-semibold text-gold-700 underline">{SUPPORT}</a> and we will tell you what is possible.</p>}
    <p className="text-sm text-navy-500">We keep these details private and never show them on your listing.</p>
    <SaveRow saving={saving} error={error} disabled={unitedStates} text="Save payout details" />
  </form>;
}

export default function FinishSetupPage({ params }: { params: Promise<{ listingId: string }> }) {
  const { listingId } = use(params);
  const [status, setStatus] = useState<Status | null>(null);
  const [listing, setListing] = useState<Listing | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const latest = useRef(0);
  const id = encodeURIComponent(listingId);

  const load = useCallback(async () => {
    const request = ++latest.current;
    const read = async (url: string) => {
      const response = await fetch(url, { cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Your setup could not be loaded.");
      return data;
    };
    try {
      const [current, editable] = await Promise.all([
        // refresh=1 re-reads the payment provider for a Stripe business; without a Stripe account it does nothing.
        read(`/api/operator/onboarding/${encodeURIComponent(listingId)}?refresh=1`),
        read(`/api/operator/listings/${encodeURIComponent(listingId)}`),
      ]);
      if (request !== latest.current) return;
      if (current.canManage !== true || current.listingId !== listingId || !current.requirements || !editable.listing) throw new Error("Your setup could not be loaded.");
      setStatus(current); setListing(editable.listing); setError("");
    } catch (cause) {
      if (request === latest.current) setError(cause instanceof Error ? cause.message : "Your setup could not be loaded.");
    } finally { if (request === latest.current) setLoading(false); }
  }, [listingId]);
  useEffect(() => {
    setLoading(true); setStatus(null); setListing(null);
    void load();
    const counter = latest;
    return () => { counter.current++; };
  }, [load]);
  const activation = useSave(load);

  if (loading) return <div className="p-8" role="status"><Loader2 className="animate-spin" aria-label="Loading your setup" /></div>;
  if (!status || !listing) return <main className="mx-auto max-w-2xl p-5 sm:p-8">
    <h1 className="text-2xl font-bold text-navy-700">Finish setting up</h1>
    <p role="alert" className="mt-5 rounded-xl bg-red-50 p-4 text-red-700">{error || "Your setup could not be loaded."}</p>
    <button type="button" onClick={() => { setLoading(true); void load(); }} className={`mt-4 ${primary}`}>Try again</button>
    <Link href="/operator/listings" className="ml-4 mt-4 inline-block font-semibold text-gold-700">Go to your listings</Link>
  </main>;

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
  const left = [!listingDone, !companyDone, !payoutDone && !payoutWaiting].filter(Boolean).length;
  const publicPath = `/${status.listing.islandSlug}/${status.listing.slug}`;
  const blocked = suspended || !r.claim;

  return <main className="mx-auto max-w-2xl p-5 sm:p-8">
    <h1 className="text-2xl font-bold text-navy-700 sm:text-3xl">Finish setting up {status.listing.title}</h1>
    {!blocked && <p role="status" className="mt-2 text-navy-500">{
      r.activation && left === 0
        ? status.eligible ? "Your listing is live. Travelers can book it now." : "Your setup is complete."
        : left > 0
          ? `${left === 1 ? "One thing" : left === 2 ? "Two things" : "Three things"} left before travelers can book. This page shows only what is missing.`
          : payoutWaiting || inReview
            ? "That is everything we need from you."
            : "Everything is ready."}</p>}
    {error && <p role="alert" className="mt-5 rounded-xl bg-red-50 p-4 text-sm text-red-700">{error}</p>}

    {suspended && <Part title="Setup is paused"><p className="text-sm text-navy-600">This listing is on hold. Write to <a href={`mailto:${SUPPORT}`} className="font-semibold text-gold-700 underline">{SUPPORT}</a> and we will help.</p></Part>}
    {!suspended && !r.claim && (inReview
      ? <Done waiting>Your new listing is with our team for review. Nothing is needed from you right now.</Done>
      : <Part title="First, confirm this is your business"><Link href={`/operator/claim/${id}`} className={primary}>Confirm your business<ArrowRight size={16} aria-hidden="true" /></Link></Part>)}

    {!blocked && <>
      {listingDone
        ? <Done waiting={inReview}>{inReview ? "Your listing is with our team for review." : "Price, guests and open dates are set."}</Done>
        : fieldsMissing
          ? <Part title={gaps.price || gaps.unit ? "Your price" : gaps.capacity ? "Your group size" : "Your cancellation policy"}><ListingForm key={JSON.stringify(gaps)} listingId={listingId} listing={listing} gaps={gaps} onSaved={load} /></Part>
          : gaps?.openDates
            ? <Part title="Your open dates" intro="Mark the days you can take guests. Travelers can only book open dates."><Link href={`/operator/listings/${id}/calendar`} className={primary}>Open the calendar<ArrowRight size={16} aria-hidden="true" /></Link></Part>
            : <Part title="Your listing" intro={listingLive ? "Something on your listing page still needs to be corrected before it can be booked." : "Your listing is not published. Publish it from its page."}><Link href={`/operator/listings/${id}`} className={primary}>Open your listing<ArrowRight size={16} aria-hidden="true" /></Link></Part>}

      {companyDone
        ? <Done>Company details and terms are done.</Done>
        : <Part title={r.business && r.representative ? "The operator terms" : "Your company"} intro={r.business && r.representative && status.acceptedTermsVersion ? "The terms were updated after you accepted them, so we need your OK on the new version." : undefined}><BusinessForm listingId={listingId} status={status} onSaved={load} /></Part>}

      {payoutDone
        ? <Done>Payout details are approved.</Done>
        : payoutWaiting
          ? <Done waiting>We are checking your payout details, usually within two business days. {left === 0 && !inReview ? "Your listing opens for bookings when they are approved." : "You can finish the rest meanwhile."}</Done>
          : payout
            ? <Part title="How you get paid" intro="We could not approve the payout details you sent. Check them and send them again."><Link href={`/operator/payouts?listingId=${id}`} className={primary}>Update payout details<ArrowRight size={16} aria-hidden="true" /></Link></Part>
            : usesStripe
              ? <Part title="How you get paid" intro="Businesses in your country are paid through Stripe, which checks your company and bank details."><Link href={`/operator/onboarding/${id}#payments`} className={primary}>Continue to payments<ArrowRight size={16} aria-hidden="true" /></Link></Part>
              : <Part title="How you get paid" intro="We send your earnings after each completed booking."><PayoutForm listingId={listingId} business={status.business} onSaved={load} /></Part>}

      {r.activation && left === 0
        ? <Link href={publicPath} className={`mt-6 ${primary}`}>See your listing<ArrowRight size={16} aria-hidden="true" /></Link>
        : left === 0 && payoutDone && !inReview && <Part title="Open for bookings" intro="Every check has passed. Travelers can book as soon as you open the listing.">
          <form className="space-y-4" onSubmit={event => { event.preventDefault(); void activation.save(() => send(`/api/operator/onboarding/${id}`, "POST", { action: "activate" })); }}>
            <SaveRow saving={activation.saving} error={activation.error} text="Open my listing for bookings" />
          </form>
        </Part>}
    </>}
    <p className="mt-6 text-sm text-navy-500">Need help? Write to <a href={`mailto:${SUPPORT}`} className="font-semibold text-gold-700 underline">{SUPPORT}</a>.</p>
  </main>;
}
