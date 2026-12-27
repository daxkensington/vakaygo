"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { CheckCircle2, Clock, Loader2 } from "lucide-react";
import { operatorFetch } from "@/lib/operator-session";
import { isBookablePriceUnit } from "@/lib/listing-price-units";
import { TRANSFER_ROUND_TRIP_MULTIPLIER, TRANSFER_VEHICLE_TYPES } from "@/lib/transfer-pricing";

export type SavedPrice = { priceAmount: string | null; priceCurrency: string | null; priceUnit: string | null };
type PriceSnapshot = SavedPrice & {
  version: string;
  confirmedAt: string | null;
  expiresAt: string | null;
  current: boolean;
  hasActivePricingRules: boolean;
  transferCapacity?: { maxGuests: number; days: number; lowestSpots: number } | null;
  overrides: { date: string; price: string }[];
  history: (SavedPrice & { confirmedAt: string })[];
};

type Props = {
  listingId: string;
  listingType: string;
  title: string;
  editing?: boolean;
  unsaved?: boolean;
  capacityChanged?: boolean;
  outdated?: boolean;
  onConfirmed?: () => void;
  onLoaded?: (listingId: string, price: PriceSnapshot) => void;
};

const textLink = "inline-flex min-h-10 items-center font-semibold text-teal-700 underline underline-offset-2";
const stamp = (date: string) => new Date(date).toLocaleString("en-US", {
  month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "UTC",
}) + " UTC";

export function savedPriceText({ priceAmount, priceCurrency, priceUnit }: SavedPrice): string {
  const amount = Number(priceAmount);
  if (!Number.isFinite(amount) || amount <= 0) return "No saved price";
  const number = amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${priceCurrency || "Currency missing"} ${number}${priceUnit ? " per " + priceUnit : ""}`;
}

/** A confirmed price alone says nothing about availability, payouts or activation. */
function NextPriceStep({ listingId }: { listingId: string }) {
  const id = encodeURIComponent(listingId);
  const [step, setStep] = useState<"checking" | "calendar" | "setup">("checking");
  useEffect(() => {
    const controller = new AbortController();
    async function check() {
      let ready = false;
      try {
        const response = await operatorFetch(`/api/operator/onboarding/${id}`, { cache: "no-store", signal: controller.signal });
        const status = response.ok && await response.json();
        ready = status?.listingId === listingId && status.canManage === true && status.priceCurrent === true
          && status.eligible === true && status.bookingsEnabled === true && status.reason === "ready";
      } catch { /* Setup can recheck the listing if this read failed. */ }
      if (!controller.signal.aborted) setStep(ready ? "calendar" : "setup");
    }
    void check();
    return () => controller.abort();
  }, [id, listingId]);

  if (step === "checking") return <p role="status" className="mt-2">Checking booking setup…</p>;
  return <div className="mt-3 border-t border-teal-200 pt-2">
    {step === "calendar"
      ? <Link href={`/operator/listings/${id}/calendar`} className={textLink}>Review open dates and capacity</Link>
      : <Link href={`/operator/setup/${id}`} className={textLink}>Check booking status and remaining steps</Link>}
  </div>;
}

function PassengerCapacity({ summary, listingId }: { summary: PriceSnapshot["transferCapacity"]; listingId: string }) {
  if (!summary) return null;
  const { maxGuests, days, lowestSpots } = summary;
  if (!Number.isInteger(maxGuests) || maxGuests < 2 || maxGuests > TRANSFER_VEHICLE_TYPES.minivan.maxPassengers ||
      !Number.isInteger(days) || days < 1 || days > 90 ||
      !Number.isInteger(lowestSpots) || lowestSpots < 1 || lowestSpots >= maxGuests) return null;
  const spots = `${lowestSpots} passenger ${lowestSpots === 1 ? "spot" : "spots"}`;
  return <aside aria-label="Passenger capacity" className="mt-3 rounded-lg border border-gold-200 bg-white px-3 pt-3 text-navy-700">
    <p>Your listing allows up to <strong>{maxGuests} passengers per booking</strong>. In the next 90 days,{" "}
      {days === 1 ? `one unbooked date has only ${spots} for the whole day.`
        : `${days} unbooked dates have a lower daily limit, as low as ${spots}.`} Confirming prices leaves those limits unchanged.</p>
    <Link className={textLink} href={`/operator/listings/${encodeURIComponent(listingId)}/calendar#passenger-capacity`}>Review passenger spots</Link>
  </aside>;
}

// Discard the previous listing's saved rates and calendar advice during navigation.
export function PriceConfirmation(props: Props) {
  return <SavedPricePanel key={props.listingId} {...props} />;
}

/** Each confirmation covers exactly the saved snapshot the owner reviewed. Never replay a write on retry. */
function SavedPricePanel({ listingId, listingType, title, editing, unsaved, capacityChanged, outdated, onConfirmed, onLoaded }: Props) {
  const id = encodeURIComponent(listingId);
  const endpoint = `/api/operator/listings/${id}/price-confirmation`;
  const [price, setPrice] = useState<PriceSnapshot | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const [revision, setRevision] = useState(0);
  const write = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    async function read() {
      try {
        const response = await operatorFetch(endpoint, { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error();
        const saved: PriceSnapshot = await response.json();
        if (!saved?.version || typeof saved.current !== "boolean" || !Array.isArray(saved.overrides) || !Array.isArray(saved.history)) throw new Error();
        if (!controller.signal.aborted) {
          setPrice(saved);
          onLoaded?.(listingId, saved);
        }
      } catch {
        if (!controller.signal.aborted) setError("We could not check your saved prices. Reload them before confirming.");
      }
    }
    void read();
    return () => { controller.abort(); write.current?.abort(); write.current = null; };
  }, [endpoint, revision, listingId, onLoaded]);

  const reload = () => {
    setError(""); setPrice(null); setReviewed(false); setRevision(n => n + 1);
  };

  const valid = price && Number.isFinite(Number(price.priceAmount)) && Number(price.priceAmount) > 0 &&
    isBookablePriceUnit(price.priceUnit) && /^[A-Z]{3}$/.test(price.priceCurrency || "");
  const canConfirm = valid && !price.current && !unsaved && !outdated && !saving && !error && (price.overrides.length === 0 || reviewed);
  async function confirm() {
    if (!price || !canConfirm || write.current) return;
    const controller = new AbortController();
    write.current = controller;
    setSaving(true);
    try {
      const response = await operatorFetch(endpoint, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ version: price.version }), signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (!response.ok) {
        setError(response.status === 409 ? "Your saved prices changed. Reload and review them before confirming." : "We could not confirm these prices. Reload to check their status.");
        return;
      }
      reload();
      onConfirmed?.();
    } catch {
      if (!controller.signal.aborted) setError("We lost the connection. Reload to check whether your confirmation was saved.");
    } finally {
      if (!controller.signal.aborted) { write.current = null; setSaving(false); }
    }
  }

  const requests = listingType === "dining" || price?.hasActivePricingRules;
  return <section aria-label={`Price confirmation for ${title}`} className={`w-full min-w-0 rounded-xl border p-4 text-sm text-navy-600 [overflow-wrap:anywhere] ${price?.current ? "border-teal-200 bg-teal-50/60" : "border-gold-200 bg-gold-50"}`}>
    <h2 className="flex items-center gap-2 text-base font-bold text-navy-700" aria-live="polite">
      {price?.current ? <CheckCircle2 size={19} className="shrink-0 text-teal-600" aria-hidden="true" /> : <Clock size={19} className="shrink-0 text-gold-700" aria-hidden="true" />}
      {price?.current ? "Prices confirmed" : "Review your saved prices"}
    </h2>
    {price && <>
      <p className="mt-2 text-base font-bold">{savedPriceText(price)}</p>
      {listingType === "transfer" && <p className="mt-1">One way by sedan. SUV ×{TRANSFER_VEHICLE_TYPES.suv.multiplier}, minivan ×{TRANSFER_VEHICLE_TYPES.minivan.multiplier}, luxury ×{TRANSFER_VEHICLE_TYPES.luxury.multiplier}. Round trips cost ×{TRANSFER_ROUND_TRIP_MULTIPLIER}.</p>}
      {price.confirmedAt && <p className="mt-1 text-xs text-navy-500">Last confirmed <time dateTime={price.confirmedAt}>{stamp(price.confirmedAt)}</time>
        {price.current && price.expiresAt && <> · Expires <time dateTime={price.expiresAt}>{stamp(price.expiresAt)}</time></>}</p>}
      {!price.current && <p className="mt-2 font-medium text-gold-900">Online booking is unavailable until you confirm. Travelers can ask for a price by message on eligible listings.</p>}
      <p className="mt-1">Confirm every 90 days and after changing prices or calendar rates. {requests
        ? listingType === "dining" ? "Table reservations remain free requests." : "Your custom pricing rules still require a booking request."
        : "All other booking checks still apply."}</p>
      {valid && listingType === "transfer" && !requests && !error && !unsaved && !capacityChanged && !outdated && !saving &&
        <PassengerCapacity summary={price.transferCapacity} listingId={listingId} />}
      {price.overrides.length > 0 ? <details open className="mt-3 rounded-lg bg-white px-3 py-2">
        <summary className="cursor-pointer font-semibold">{price.overrides.length} {price.overrides.length === 1 ? "date with a different price" : "dates with different prices"}</summary>
        <ul tabIndex={0} aria-label="Calendar prices" className="mt-2 max-h-44 overflow-y-auto divide-y divide-cream-200 text-sm tabular-nums">
          {price.overrides.map(({ date, price: amount }, index) => <li key={date + index} className="flex flex-wrap justify-between gap-x-3 py-1">
            <time dateTime={date}>{date}</time><span className="font-medium">{savedPriceText({ ...price, priceAmount: amount })}</span>
          </li>)}
        </ul>
      </details> : <p className="mt-2 text-xs text-navy-500">No different prices on the calendar.</p>}
      {!!price.history.length && <details className="mt-3">
        <summary className="cursor-pointer font-semibold">Confirmation history</summary>
        <ul className="mt-1 max-h-44 overflow-y-auto">
          {price.history.map((entry, index) => <li key={entry.confirmedAt + index} className="flex flex-wrap justify-between gap-x-3 py-1">
            <time dateTime={entry.confirmedAt}>{stamp(entry.confirmedAt)}</time><span>{savedPriceText(entry)}</span>
          </li>)}
        </ul>
      </details>}
    </>}
    <div className="mt-1 flex flex-wrap gap-x-5">
      {editing ? <a href="#edit-price" className={textLink}>Edit price</a> : <Link className={textLink} href={`/operator/listings/${id}#edit-price`}>Edit price</Link>}
      <Link className={textLink} href={`/operator/listings/${id}/calendar`}>Edit calendar rates</Link>
    </div>
    {error ? <div role="alert" className="mt-2 text-red-800">{error} <button type="button" className={textLink} onClick={reload}>Reload prices</button></div>
      : !price ? <p role="status">Checking saved prices…</p>
      : outdated ? null
      : !valid || unsaved ? <p role="status" className="mt-2 font-semibold">Save your price and unit before confirming.</p>
      : price.current ? editing && <NextPriceStep key={price.version} listingId={listingId} />
      : <>
        {!!price.overrides.length && <label className="mt-2 flex items-start gap-2">
          <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-teal-600" disabled={saving} checked={reviewed} onChange={event => setReviewed(event.target.checked)} />
          I’ve checked the calendar prices above.
        </label>}
        <button type="button" onClick={confirm} disabled={!canConfirm}
          className="mt-3 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-gold-700 px-4 py-2 font-semibold text-white hover:bg-gold-800 disabled:opacity-50 sm:w-auto">
          {saving ? <><Loader2 size={16} className="animate-spin" aria-hidden="true" />Confirming…</> : "Confirm prices for 90 days"}
        </button>
      </>}
  </section>;
}
