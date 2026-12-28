"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { isRegionalMarket, regionalCountries, regionalMarkets, regionalSlugs, registrationLink, type RegionalMarket } from "@/lib/regional-registration";
import type { getRegionalInterest } from "@/server/regional-interest";

type Snapshot = Awaited<ReturnType<typeof getRegionalInterest>>;
const link = "font-semibold text-teal-700 underline underline-offset-2";
const button = "min-h-11 rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800";
const languageNames = { th: "Thai", vi: "Vietnamese", id: "Indonesian" };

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
          if (!Number.isFinite(left)) throw new Error();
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
    <div className="flex flex-wrap items-end gap-3">
      <label className="grid w-full min-w-0 gap-1 text-sm font-semibold sm:max-w-sm">
        Destination
        <select className="min-h-11 w-full min-w-0 rounded-xl border bg-white px-3 py-2 text-base font-normal"
          value={market} onChange={event => {
            const slug = event.currentTarget.value;
            if (isRegionalMarket(slug)) reload(0, slug);
          }}>
          {regionalCountries.map(country => <optgroup key={country} label={country}>
            {regionalSlugs.filter(slug => regionalMarkets[slug].country === country).map(slug =>
              <option key={slug} value={slug}>{regionalMarkets[slug].name}</option>)}
          </optgroup>)}
        </select>
      </label>
      <button type="button" className={button} onClick={() => reload(0)}>Refresh from start</button>
      <Link className={link + " inline-flex min-h-11 items-center"} href="/admin/onboarding/phuket">Phuket registrations</Link>
    </div>
    <nav className="flex flex-wrap items-center gap-x-5" aria-label="Partner signup links">
      <Link className={link + " inline-flex min-h-11 items-center"} href={registrationLink(market, "en", "partner")}>English signup</Link>
      {destination.language !== "en" && <Link className={link + " inline-flex min-h-11 items-center"}
        href={registrationLink(market, destination.language, "partner")}>{languageNames[destination.language]} signup</Link>}
    </nav>
    {failed && <p role="alert">We couldn’t load the requests. Check your admin access and refresh.</p>}
    {!page && !failed && <p role="status">Loading registrations…</p>}
    {page && page.market === market && <>
      <p role="status" className="rounded-xl bg-cream-100 p-4">{destination.name} · {page.localTime} at last refresh · {page.open ? "Setup window open" : "Contact details hidden"} · Weekdays 09:00–17:00 local time</p>
      {!page.requests.length && <p>No registrations on this page.</p>}
      <ul className="divide-y divide-cream-300 rounded-xl bg-white">
        {page.requests.map(item => <li key={item.id} className="space-y-1 p-5 [overflow-wrap:anywhere]">
          <p className="text-sm">{new Date(item.createdAt).toLocaleDateString("en-GB", { timeZone: destination.timeZone })} · {item.service} · {item.language.toUpperCase()} · {item.source}</p>
          {page.open && item.contact && <><h2 className="font-bold">{item.contact.business}</h2><p>{item.contact.name} · {item.contact.email}</p></>}
        </li>)}
      </ul>
      {page.next !== null && <button type="button" className={button} onClick={() => reload(page.next!)}>Next registrations</button>}
    </>}
  </main>;
}
