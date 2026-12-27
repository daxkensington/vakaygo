"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { phuketInterest } from "@/server/phuket-interest";

type Snapshot = Awaited<ReturnType<typeof phuketInterest>>;
type Page = Omit<Snapshot, "asOf" | "requests"> & {
  requests: (Omit<Snapshot["requests"][number], "createdAt"> & { createdAt: string })[];
};
const date = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Bangkok", dateStyle: "medium", timeStyle: "short" });
const button = "min-h-11 rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800";
const link = "font-semibold text-teal-700 underline underline-offset-2";

export default function PhuketRequests() {
  const [page, setPage] = useState<Page | null>(null);
  const [error, setError] = useState(false);
  const [after, setAfter] = useState(0);
  const [revision, setRevision] = useState(0);
  const refresh = (cursor: number) => {
    setPage(null);
    setError(false);
    setAfter(cursor);
    setRevision(n => n + 1);
  };
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const response = await fetch("/api/admin/operator-interest?after=" + after, { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (controller.signal.aborted) return;
        setPage(data);
        // Clear contact information at the end of the server's business window,
        // including when a staff member keeps this page open all afternoon.
        if (data.open) {
          const serverTime = new Date(data.asOf);
          const close = new Date(serverTime);
          close.setUTCHours(10, 0, 0, 0); // 17:00 in Asia/Bangkok
          timer = setTimeout(() => { setPage(null); setRevision(n => n + 1); }, Math.max(1, +close - +serverTime));
        }
      } catch {
        if (!controller.signal.aborted) setError(true);
      }
    }
    void load();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [after, revision]);
  return <main className="mx-auto max-w-5xl space-y-5 text-navy-700">
    <Link href="/admin/onboarding" className={link}>← Business onboarding</Link>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-3xl font-bold">Phuket registrations</h1>
      <button type="button" className={button} onClick={() => refresh(0)}>Refresh from start</button>
    </div>
    <p>Operators can prepare a service online. Profiles are private and still need ownership and booking checks. No manual welcome message is needed.</p>
    <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
      <Link className={link} href="/for-businesses/phuket?via=partner&lang=th" lang="th">แบบฟอร์มสำหรับพันธมิตร</Link>
      <Link className={link} href="/for-businesses/phuket?via=partner&lang=en">English partner form</Link>
    </div>
    {error && <p role="alert">Requests could not be loaded. Check your admin access and refresh.</p>}
    {!page && !error && <p role="status">Loading requests…</p>}
    {page && <>
      <p role="status" className="rounded-xl bg-cream-100 p-4 text-sm">Phuket time at last refresh · {page.localTime} · {page.open ? "Follow-up window open." : "Contact details hidden."} Weekdays 09:00–17:00 local time.</p>
      {!page.requests.length && <p>No registrations on this page.</p>}
      <ul className="divide-y divide-cream-300 rounded-2xl bg-white">
        {page.requests.map(item => <li key={item.id} className="flex flex-wrap justify-between gap-2 p-5 [overflow-wrap:anywhere]">
          <div className="min-w-0">
            <h2 className="font-bold">{item.business}</h2>
            <p className="text-sm capitalize">{item.service} · {item.language === "th" ? "Thai" : "English"} · {item.source}</p>
            <time className="text-sm text-navy-500" dateTime={item.createdAt}>{date.format(new Date(item.createdAt))} Phuket</time>
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-teal-800">{item.stage === "complete" ? "Rate and capacity supplied" : item.stage === "partial" ? "Partial profile" : "Interest only"}</p>
            {page.open && item.profile && <>
              <p>{item.profile.title}</p>
              {item.profile.priceTHB !== undefined && <p>THB {item.profile.priceTHB.toFixed(2)} per {item.profile.unit}</p>}
              {item.profile.capacity && <p>Capacity · {item.profile.capacity}</p>}
            </>}
          </div>
          {page.open && item.contact && <div className="min-w-0"><p>{item.contact.name}</p><p className="select-all">{item.contact.email}</p></div>}
        </li>)}
      </ul>
      {page.next !== null && <button type="button" className={button} onClick={() => refresh(page.next!)}>Next requests</button>}
    </>}
  </main>;
}
