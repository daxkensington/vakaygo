"use client";

import { useEffect, useRef, useState } from "react";
import { Clock3 } from "lucide-react";
import type { ReminderPreviewResult } from "@/app/api/admin/onboarding/reminder-preview/route";

const format = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

// Use the dashboard's server time so a device's time zone or clock cannot change the schedule.
function scheduledRuns(asOf: string) {
  const now = Date.parse(asOf);
  const interval = 4 * 60 * 60 * 1000;
  const offset = 15 * 60 * 1000;
  const first = (Math.floor((now - offset) / interval) + 1) * interval + offset;
  return Array.from({ length: 12 }, (_, i) => new Date(first + interval * i).toISOString());
}

function Counts({ result }: { result: ReminderPreviewResult }) {
  if (!result.enabled) return <p role="status" className="mt-4">Owner reminders are paused. No preview was run.</p>;
  const skipped = result.skipped.reduce((sum, reason) => sum + reason.count, 0);
  return <div className="mt-4 space-y-3 border-t border-cream-300 pt-4">
    <p role="status" className="font-semibold text-navy-800">
      {result.eligible} eligible · {result.held} outside local hours or on a rest day · {skipped} skipped
    </p>
    {!!result.byStage.length && <table className="w-full max-w-xl text-right text-sm tabular-nums">
      <caption className="sr-only">Owner reminders by stage</caption>
      <thead><tr>
        <th scope="col" className="text-left">Step</th><th scope="col">Eligible</th><th scope="col">Held</th>
      </tr></thead>
      <tbody>{result.byStage.map(row => <tr key={row.label} className="border-t border-cream-200">
        <th scope="row" className="py-1.5 text-left font-medium">{row.label}</th>
        <td>{row.eligible}</td><td>{row.held}</td>
      </tr>)}</tbody>
    </table>}
    {!!skipped && <div>
      <h3 className="font-semibold">Reasons for skipping</h3>
      <ul className="mt-1 max-w-xl space-y-1">{result.skipped.map(row =>
        <li key={row.label} className="flex justify-between gap-4"><span>{row.label}</span><strong>{row.count}</strong></li>
      )}</ul>
    </div>}
    <p className="text-navy-500">Eligibility can change. Each preview starts from current records. The same owner can appear in several runs, so don’t add the counts together.</p>
  </div>;
}

export function ReminderPreview({ asOf }: { asOf: string }) {
  const [slots] = useState(() => scheduledRuns(asOf));
  const [at, setAt] = useState(slots[0]);
  const [result, setResult] = useState<ReminderPreviewResult | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  async function preview() {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setResult(null);
    setError("");
    setPending(true);
    try {
      const response = await fetch("/api/admin/onboarding/reminder-preview?" + new URLSearchParams({ at }), {
        cache: "no-store", signal: controller.signal,
      });
      if (response.status === 400) {
        setError("Choose a later run or refresh the dashboard to update the schedule.");
        return;
      }
      if (!response.ok) throw new Error();
      const data: ReminderPreviewResult = await response.json();
      if (data.at !== at || typeof data.enabled !== "boolean") throw new Error();
      if (!controller.signal.aborted) setResult(data);
    } catch {
      if (!controller.signal.aborted) setError("Could not load the preview. Check your admin access and try again.");
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setPending(false);
    }
  }

  return <details className="min-w-0 rounded-2xl border border-cream-300 bg-white p-5 text-sm text-navy-700">
    <summary className="cursor-pointer text-base font-bold text-navy-800">
      <Clock3 className="mx-1 inline text-teal-700" aria-hidden="true" size={18} /> Preview owner reminders
    </summary>
    <p className="mt-3">Preview only. Nothing is sent or scheduled. Reminders run on working days from 09:00 to 17:00 in each business’s local time.</p>
    <div className="mt-3 flex flex-wrap items-end gap-3">
      <label className="min-w-0 font-semibold">Scheduled run in the next 48 hours
        <select className="mt-1 block min-h-11 w-full rounded-lg border border-navy-100 bg-white px-3 text-base font-normal"
          value={at} disabled={pending} onChange={event => { setAt(event.target.value); setResult(null); setError(""); }}>
          {slots.map(slot => <option key={slot} value={slot}>{format.format(new Date(slot))} UTC</option>)}
        </select>
      </label>
      <button type="button" onClick={preview} disabled={pending}
        className="min-h-11 rounded-xl bg-teal-700 px-4 py-2 font-semibold text-white hover:bg-teal-800 disabled:opacity-60">
        {pending ? "Checking…" : "Preview reminders"}
      </button>
    </div>
    {error && <p role="alert" className="mt-3 text-red-700">{error}</p>}
    {result && <Counts result={result} />}
  </details>;
}
