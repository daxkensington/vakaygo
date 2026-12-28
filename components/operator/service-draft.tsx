"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown, Sparkles } from "lucide-react";
import { isBookablePriceUnit, PRICE_UNITS_BY_TYPE, priceUnitsForType } from "@/lib/listing-price-units";
import { operatorFetch } from "@/lib/operator-session";
import { hasPrivateDetails } from "@/lib/operator-guide-privacy";
import { TRANSFER_VEHICLE_TYPES } from "@/lib/transfer-pricing";

type Field = "price" | "unit" | "guests";
type Changes = Partial<Record<Field, string>>;
type Props = Record<Field, string> & {
  listingId: string; listingType: string; currency: string; disabled: boolean;
  onApply: (changes: Changes) => void;
};
type Preview = { values: Changes; engine: "ai" | "guide"; calendarMentioned: boolean; complexRate: boolean };

const examples: Record<string, string> = {
  stay: "Beach cottage", tour: "Walking tour", excursion: "Reef excursion", dining: "Lunch menu",
  spa: "Massage", transfer: "Airport transfer", transport: "Local shuttle", event: "Sunset concert",
  guide: "Museum guide", vip: "Private lounge",
};
const fields: Field[] = ["price", "unit", "guests"];
const maxPassengers = Math.max(...Object.values(TRANSFER_VEHICLE_TYPES).map(vehicle => vehicle.maxPassengers));
const privateWarning = "Use only public service details. Remove names, contact information, links, identity and payment details.";
const retry = "We couldn’t prepare a reliable preview. Try again or enter the details in the form below.";
const action = "inline-flex w-full min-h-11 items-center justify-center rounded-xl bg-teal-700 px-4 py-2.5 font-semibold text-white hover:bg-teal-800 disabled:opacity-50 sm:w-auto";

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

// Display only structured values that fit this exact listing and its existing form controls.
function parsePreview(data: unknown, { listingId, listingType, currency }: Props): Preview | null {
  if (!record(data) || data.listingId !== listingId || data.currency !== currency ||
      (data.engine !== "ai" && data.engine !== "guide") || typeof data.calendarMentioned !== "boolean" ||
      (data.complexRate !== undefined && typeof data.complexRate !== "boolean") ||
      !record(data.draft) || Object.keys(data.draft).some(key => !["priceAmount", "priceUnit", "maxGuests"].includes(key))) return null;
  const { priceAmount, priceUnit, maxGuests } = data.draft;
  const values: Changes = {};
  if (priceAmount !== undefined) {
    if (typeof priceAmount !== "number" || priceAmount < 1 || priceAmount > 99999999 ||
        Math.round(priceAmount * 100) / 100 !== priceAmount) return null;
    values.price = String(priceAmount);
  }
  if (priceUnit !== undefined) {
    if (!isBookablePriceUnit(priceUnit) || !priceUnitsForType(listingType).includes(priceUnit)) return null;
    values.unit = priceUnit;
  }
  if (maxGuests !== undefined) {
    if (typeof maxGuests !== "number" || !Number.isInteger(maxGuests) || maxGuests < 1 ||
        maxGuests > (listingType === "transfer" ? maxPassengers : 10000)) return null;
    values.guests = String(maxGuests);
  }
  return { values, engine: data.engine, calendarMentioned: data.calendarMentioned, complexRate: data.complexRate === true };
}

export function ServiceDraft(props: Props) {
  const { listingId, listingType, currency } = props;
  if (!listingId || !Object.hasOwn(PRICE_UNITS_BY_TYPE, listingType) || !/^[A-Z]{3}$/.test(currency)) return null;
  return <DraftPanel key={JSON.stringify([listingId, listingType, currency])} {...props} />;
}

function DraftPanel(props: Props) {
  const { listingType, currency, price, unit, guests, disabled, onApply } = props;
  const id = useId();
  const [open, setOpen] = useState(false);
  const [applied, setApplied] = useState(false);
  const [description, setDescription] = useState("");
  const [revision, setRevision] = useState(0);
  const example = `${examples[listingType]}, ${currency} 45 per ${priceUnitsForType(listingType)[0]}, up to 4 ${listingType === "transfer" ? "passengers" : "guests"}`;

  return <div className="rounded-xl border border-teal-200 bg-teal-50/60 text-sm leading-relaxed text-navy-700">
    <button type="button" aria-expanded={open} aria-controls={id} disabled={disabled}
      onClick={() => { setOpen(!open); setApplied(false); }}
      className="flex min-h-12 w-full items-center gap-2 rounded-xl px-4 py-3 text-left font-semibold text-teal-800 disabled:opacity-60">
      <Sparkles size={17} aria-hidden="true" />Describe your service
      <ChevronDown size={17} aria-hidden="true" className={`ml-auto shrink-0 ${open ? "rotate-180" : ""}`} />
    </button>
    {applied && <p role="status" className="px-4 pb-3">Selected fields filled. Review the form below and save when ready.</p>}
    <div id={id} hidden={!open}>
      {open && <div className="space-y-3 px-4 pb-4">
        <p id={id + "-help"}>AI can suggest a price, unit and group size from your description. Use public service facts only. Leave out names, contacts, links, IDs and payment details.</p>
        <label className="block font-semibold">Public service details
          <textarea rows={3} autoComplete="off" maxLength={600} disabled={disabled} aria-describedby={id + "-help"}
            placeholder={example} value={description} onChange={event => { setDescription(event.target.value); setRevision(n => n + 1); }}
            className="mt-1 block w-full rounded-xl border border-cream-300 bg-white p-3 text-base font-normal text-navy-700" />
        </label>
        {/* A changed draft or form field retires any response, including one still in flight. */}
        <DraftPreview key={JSON.stringify([revision, price, unit, guests, disabled])} {...props} description={description}
          onApply={changes => { onApply(changes); setDescription(""); setOpen(false); setApplied(true); }} />
      </div>}
    </div>
  </div>;
}

function DraftPreview(props: Props & { description: string }) {
  const { listingId, listingType, currency, disabled, onApply } = props;
  const description = props.description.trim();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [selected, setSelected] = useState<Field[]>([]);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  async function suggest() {
    if (disabled || active.current || !description || description.length > 600) return;
    if (hasPrivateDetails(description)) { setError(privateWarning); return; }
    const controller = new AbortController();
    active.current = controller;
    const { signal } = controller;
    setPending(true);
    setError("");
    const timer = setTimeout(() => {
      controller.abort();
      active.current = null;
      setError(retry);
      setPending(false);
    }, 15_000);
    signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
    try {
      const response = await operatorFetch(`/api/operator/listings/${encodeURIComponent(listingId)}/service-draft`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ description }), signal,
      });
      if (signal.aborted) return;
      if (response.status === 400) { setError(privateWarning); return; }
      if (!response.ok) throw new Error();
      const next = parsePreview(await response.json(), props);
      if (signal.aborted) return;
      if (!next) throw new Error();
      setPreview(next);
      setSelected(fields.filter(field => next.values[field] !== undefined && props[field] === ""));
    } catch {
      if (!signal.aborted) setError(retry);
    } finally {
      clearTimeout(timer);
      if (!signal.aborted) { active.current = null; setPending(false); }
    }
  }

  if (!preview) return <>
    {error && <p role="alert" className="text-red-800">{error}</p>}
    <button type="button" disabled={disabled || pending || !description || description.length > 600} onClick={suggest} className={action}>
      {pending ? "Preparing preview…" : "Preview fields"}
    </button>
  </>;

  const labels = { price: "Price", unit: "Price unit", guests: listingType === "transfer" ? "Maximum passengers" : "Maximum guests" };
  const format = (field: Field, value: string) => field === "price" ? `${currency} ${value}` : field === "unit" ? "per " + value : value;
  const rows = fields.flatMap(field => {
    const value = preview.values[field];
    if (!value) return [];
    const current = props[field];
    const same = field === "unit" ? current === value : Number(current) === Number(value);
    return [{ field, value, current, same }];
  });
  const changes: Changes = {};
  for (const { field, value, same } of rows) if (!same && selected.includes(field)) changes[field] = value;
  const hasChanges = Object.keys(changes).length > 0;
  return <div className="space-y-3">
    <p role="status" className="font-semibold">{preview.engine === "ai" ? "AI preview" : "Guide preview"}</p>
    {preview.complexRate ? <p className="rounded-xl bg-gold-50 p-3">There may be multiple rates. Describe one regular price and set date exceptions manually in your calendar.</p>
      : preview.calendarMentioned && <p className="rounded-xl bg-gold-50 p-3">Edit dates and calendar rates manually in your calendar. This draft doesn’t set them.</p>}
    {rows.length ? <fieldset disabled={disabled} className="min-w-0 space-y-2">
      <legend className="mb-1">Choose what to fill. Existing values are kept unless you select a replacement.</legend>
      {rows.map(({ field, value, current, same }) => <label key={field} className="flex min-h-12 items-start gap-3 rounded-xl border border-teal-100 bg-white p-3">
        <input type="checkbox" checked={selected.includes(field)} disabled={same} className="mt-1 size-4 shrink-0 accent-teal-700"
          onChange={event => setSelected(event.target.checked ? [...selected, field] : selected.filter(item => item !== field))} />
        <span className="min-w-0 break-words">
          <strong>{labels[field]}</strong>
          <span className="block text-navy-600">{same ? `Already set to ${format(field, value)}` :
            `Current ${current ? format(field, current) : "—"} · Suggested ${format(field, value)}`}</span>
        </span>
      </label>)}
    </fieldset> : <p>No clear price, unit or guest limit found. Edit your description or enter the details below.</p>}
    {rows.some(row => !row.same) && <>
      <p>Filling the form doesn’t save changes. Review the price and unit together, then save separately.</p>
      <button type="button" className={action} disabled={disabled || !hasChanges} onClick={() => { if (!disabled && hasChanges) onApply(changes); }}>Fill selected fields</button>
    </>}
  </div>;
}
