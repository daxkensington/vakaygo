"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { regionalMarkets, regionalSlugs, registrationLink, type RegionalMarket } from "@/lib/regional-registration";
import type { getRegionalInterest } from "@/server/regional-interest";

type Snapshot = Awaited<ReturnType<typeof getRegionalInterest>>;
const link = "font-semibold text-teal-700 underline underline-offset-2";
const button = "min-h-11 rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800";

export default function RegionalRequests() {
  const [market, setMarket] = useState<RegionalMarket>("krabi");
  const [page, setPage] = useState<Snapshot | null>(null);
  const [failed, setFailed] = useState(false);
  const [after, setAfter] = useState(0);
  const [revision, setRevision] = useState(0);
  const destination = regionalMarkets[market];
  const reload = (cursor: number, nextMarket = market) => {
    setMarket(nextMarket);
    setPage(null);
    setFailed(false);
    setAfter(cursor);
    setRevision(n => n + 1);
  };
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const clear = () => {
      setPage(null);
      setRevision(n => n + 1);
    };
    async function load() {
      const start = Date.now();
      try {
        const response = await fetch("/api/admin/regional-interest?market=" + market + "&after=" + after,
          { signal: controller.signal, cache: "no-store" });
        if (!response.ok) throw new Error();
        const snapshot: Snapshot = await response.json();
        if (controller.signal.aborted || snapshot.market !== market) return;
        if (snapshot.open) {
          const left = snapshot.remainingMs - (Date.now() - start);
          if (left <= 0) { clear(); return; }
          timer = setTimeout(clear, left);
        }
        setPage(snapshot);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    }
    const visibility = () => {
      if (document.hidden) { controller.abort(); setPage(null); }
      else clear();
    };
    document.addEventListener("visibilitychange", visibility);
    if (!document.hidden) void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [market, after, revision]);

  return <main className="mx-auto max-w-5xl space-y-5 text-navy-700">
    <Link className={link} href="/admin/onboarding">← Business onboarding</Link>
    <h1 className="text-3xl font-bold">Southeast Asia registrations</h1>
    <p>Private applications only. A registration gives permission for setup emails in the selected destination. Ownership, rates and booking access require separate checks.</p>
    <nav className="flex flex-wrap gap-2" aria-label="Destination">
      <Link className="rounded-xl border bg-white px-4 py-2" href="/admin/onboarding/phuket">Phuket</Link>
      {regionalSlugs.map(slug => <button type="button" key={slug} aria-pressed={slug === market}
        className="min-h-11 rounded-xl border bg-white px-4 py-2 aria-pressed:bg-navy-800 aria-pressed:text-white"
        onClick={() => reload(0, slug)}>{regionalMarkets[slug].name}</button>)}
    </nav>
    <div className="flex flex-wrap items-center gap-5">
      <Link className={link} href={registrationLink(market, "en", "partner")}>English signup</Link>
      <Link className={link} href={registrationLink(market, destination.language, "partner")}>Local language signup</Link>
      <button type="button" className={button} onClick={() => reload(0)}>Refresh from start</button>
    </div>
    {failed && <p role="alert">We couldn’t load the requests. Check your admin access and refresh.</p>}
    {!page && !failed && <p role="status">Loading registrations…</p>}
    {page && page.market === market && <>
      <p role="status" className="rounded-xl bg-cream-100 p-4">{destination.name} · {page.localTime} at last refresh · {page.open ? "Setup window open" : "Contact details hidden"} · Weekdays 09:00–17:00 local time</p>
      {!page.requests.length && <p>No registrations on this page.</p>}
      <ul className="divide-y divide-cream-300 rounded-xl bg-white">
        {page.requests.map(item => <li key={item.id} className="space-y-1 p-5 [overflow-wrap:anywhere]">
          <p className="text-sm">{new Date(item.createdAt).toLocaleDateString("en-GB", { timeZone: destination.timeZone })} · {item.service} · {item.language.toUpperCase()} · {item.source}</p>
          {item.contact && <><h2 className="font-bold">{item.contact.business}</h2><p>{item.contact.name} · {item.contact.email}</p></>}
        </li>)}
      </ul>
      {page.next !== null && <button type="button" className={button} onClick={() => reload(page.next!)}>Next registrations</button>}
    </>}
  </main>;
}
