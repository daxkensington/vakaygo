"use client";

import { useEffect, useRef, useState } from "react";
import { Users } from "lucide-react";
import { operatorFetch } from "@/lib/operator-session";

type Day = { date: string; spots: number };
type Review = { maxGuests: number; days: Day[] };
type Props = {
  listingId: string;
  editing: boolean;
  unavailable: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRefresh: () => Promise<void>;
};

const primary = "inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50 sm:w-auto";
const secondary = "min-h-11 text-sm font-semibold text-teal-700 underline underline-offset-2 disabled:opacity-50";
const formatDate = new Intl.DateTimeFormat("en-US", {
  weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
});
const countDates = (count: number) => `${count} ${count === 1 ? "date" : "dates"}`;

// The server determines which local dates are safe. Never infer them from the visible month or remaining spots.
async function readReview(response: Response, listingId: string, submitted?: Day[]): Promise<Review | null> {
  if (response.status === 404) return null;
  if (!response.ok) throw new Error();
  const data = await response.json();
  if (data?.listingId !== listingId || !Number.isInteger(data.maxGuests) || data.maxGuests < 2 || data.maxGuests > 7 ||
      !Array.isArray(data.days) || data.days.length > 90) throw new Error();
  const seen = new Set<string>();
  const days = data.days.map(({ date, spots }: Day) => {
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || new Date(date).toISOString().slice(0, 10) !== date ||
        seen.has(date) || !Number.isInteger(spots) || spots < 1 || spots >= data.maxGuests) throw new Error();
    seen.add(date);
    return { date, spots };
  });
  if (submitted && (data.updated !== submitted.length || submitted.some(day => seen.has(day.date)))) throw new Error();
  return { maxGuests: data.maxGuests, days };
}

export function TransferCapacityReview({ listingId, editing, unavailable, open, onOpenChange, onRefresh }: Props) {
  const endpoint = `/api/operator/listings/${encodeURIComponent(listingId)}/calendar-capacity`;
  const [review, setReview] = useState<Review | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const panel = useRef<HTMLElement>(null);
  const write = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      try {
        const data = await readReview(await operatorFetch(endpoint, { cache: "no-store", signal }), listingId);
        if (!signal.aborted) setReview(data);
      } catch {
        if (!signal.aborted) setError("We couldn’t check passenger capacity. You can still use the calendar below.");
      }
    }
    void load();
    return () => { controller.abort(); write.current?.abort(); write.current = null; };
  }, [endpoint, listingId, revision]);

  const hasDates = !!review?.days.length;
  useEffect(() => {
    if (hasDates && window.location.hash === "#passenger-capacity") {
      panel.current?.focus({ preventScroll: true });
      panel.current?.scrollIntoView?.({ block: "start" });
    }
  }, [hasDates]);

  function close() {
    setSelected(new Set());
    onOpenChange(false);
    panel.current?.focus({ preventScroll: true });
  }

  async function save() {
    if (!review || !open || editing || unavailable || write.current) return;
    const days = review.days.filter(day => selected.has(day.date));
    if (!days.length) return;
    const controller = new AbortController();
    const { signal } = controller;
    write.current = controller;
    setSaving(true);
    setNotice("");
    try {
      const response = await operatorFetch(endpoint, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, signal,
        body: JSON.stringify({ maxGuests: review.maxGuests, days }),
      });
      if (signal.aborted) return;
      if (response.status === 409) {
        setReview(null);
        setNotice("Availability changed. We cleared your choices. Check the latest dates before choosing again.");
        setRevision(n => n + 1);
      } else {
        if (!response.ok) throw new Error();
        const next = await readReview(response, listingId, days);
        if (signal.aborted) return;
        if (!next || next.maxGuests !== review.maxGuests) throw new Error();
        setReview(next);
        setNotice(`Updated ${countDates(days.length)} to ${review.maxGuests} passengers per day. Prices are unchanged.`);
      }
    } catch {
      if (signal.aborted) return;
      setReview(null);
      setError("We couldn’t confirm whether your changes were saved. Reload capacity to check before trying again.");
    } finally {
      if (!signal.aborted) {
        close();
        write.current = null;
        setSaving(false);
        await onRefresh();
      }
    }
  }

  if (!hasDates && !notice && !error) return null;
  return <section id="passenger-capacity" ref={panel} tabIndex={-1} aria-labelledby="passenger-capacity-heading"
    className="scroll-mt-24 rounded-2xl border border-teal-200 bg-teal-50/60 p-4 text-sm leading-relaxed text-navy-700 focus-visible:outline-teal-700 sm:p-5">
    <h2 id="passenger-capacity-heading" className="flex items-center gap-2 text-lg font-bold">
      <Users size={20} aria-hidden="true" />Passenger capacity
    </h2>
    {notice && <p role="status" className="mt-2 font-medium">{notice}</p>}
    {error && <div role="alert" className="mt-2">
      <p>{error}</p>
      <button type="button" className={secondary} onClick={() => { setError(""); setNotice(""); setRevision(n => n + 1); }}>Reload capacity</button>
    </div>}
    {review && hasDates && <>
      <p className="mt-2"><strong>{countDates(review.days.length)}</strong> in the next 90 days {review.days.length === 1 ? "has" : "have"} a daily limit below your listing’s {review.maxGuests} passengers.</p>
      <p className="mt-1">Each spot counts one passenger across all bookings for the day, even when you charge per trip. Raising the limit can allow multiple parties to book on the same day.</p>
      <p className="mt-1">Only raise it on days you can serve more passengers. Prices stay the same. Leave this alone to keep your current limits.</p>
      {!open ? <>
        {editing && <p className="mt-2 font-medium">Finish or clear your calendar selection below before reviewing passenger limits.</p>}
        <button type="button" disabled={editing || unavailable} onClick={() => { setNotice(""); onOpenChange(true); }}
          className={`mt-3 ${primary}`}>Review passenger limits</button>
      </> : <fieldset className="mt-4 min-w-0" disabled={saving}>
        <legend className="font-semibold">Which dates can take {review.maxGuests} passengers?</legend>
        <div className="flex flex-wrap items-center justify-between gap-x-4">
          <span aria-live="polite">{selected.size} of {countDates(review.days.length)} selected</span>
          <button type="button" className={secondary} onClick={() => setSelected(
            selected.size === review.days.length ? new Set() : new Set(review.days.map(day => day.date))
          )}>{selected.size === review.days.length ? "Clear all" : "Select all dates"}</button>
        </div>
        <div className="grid max-h-64 gap-2 overflow-y-auto p-1 md:grid-cols-2 lg:grid-cols-3">
          {review.days.map(({ date, spots }) => <label key={date} className="flex min-h-12 cursor-pointer items-center gap-3 rounded-lg border border-teal-100 bg-white px-3 py-2">
            <input type="checkbox" className="size-5 shrink-0 accent-teal-700" checked={selected.has(date)}
              onChange={event => {
                const next = new Set(selected);
                if (event.target.checked) next.add(date); else next.delete(date);
                setSelected(next);
              }} />
            <span><time dateTime={date} className="block font-semibold">{formatDate.format(new Date(date))}</time>
              <span className="text-xs text-navy-600">From {spots} to {review.maxGuests} passengers</span></span>
          </label>)}
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-x-5">
          <button type="button" disabled={!selected.size || unavailable || editing || saving} className={primary} onClick={save}>
            {saving ? "Saving…" : `Set ${review.maxGuests} passengers per day${selected.size ? " on " + countDates(selected.size) : ""}`}
          </button>
          <button type="button" className={secondary} onClick={close}>Cancel review</button>
        </div>
        <p className="text-xs text-navy-600">Save or cancel this review to edit the calendar below.</p>
      </fieldset>}
    </>}
  </section>;
}
