"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowUpRight, RefreshCw } from "lucide-react";
import type { InquiryDashboard } from "@/server/inquiry-onboarding";

type Listing = InquiryDashboard["listings"][number];
const panel = "min-w-0 rounded-2xl border border-cream-300 bg-white p-5";
const link = "inline-flex items-center gap-1 font-semibold text-teal-700 hover:underline";
const stamp = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

const filters = [
  ["open", "Open", (l: Listing) => l.open > 0],
  ["soon", "Next 7 days", (l: Listing) => l.soon > 0],
  ["gap", "Notice gaps", (l: Listing) => l.open > l.sent + l.queued],
  ["replied", "Replied, unverified", (l: Listing) => l.replies > 0 && !l.verified],
  ["verified", "Verified after inquiry", (l: Listing) => l.verifiedAfterInquiry],
  ["all", "All listings", () => true],
] as const;
type Filter = typeof filters[number][0];

function Notice({ row }: { row: Listing }) {
  const statuses = [
    [row.sent, "marked sent"], [row.queued, "queued or sending"], [row.restricted, "blocked by destination rules"],
    [row.unrecorded, "without a notice record"], [row.other, "skipped or failed for another reason"],
  ] as const;
  return <div>
    <h3 className="font-semibold">Business notices</h3>
    <p>{statuses.filter(([n]) => n > 0).map(([n, label]) => n + " " + label).join(" · ")}</p>
    <p className="mt-1 text-xs text-navy-500">Traveler follow-ups · {row.followupsAccepted} accepted by email provider
      {row.legacyFollowups > 0 && <> · {row.legacyFollowups} earlier records without delivery confirmation</>}</p>
  </div>;
}

function ListingRow({ row }: { row: Listing }) {
  const verification = row.verifiedAfterReply ? "Verified after reply" : row.verifiedAfterInquiry ? "Verified after inquiry" :
    row.verified ? "Verified owner" : "No verified owner";
  return <li className="grid gap-3 border-t border-cream-200 py-4 text-sm md:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)_minmax(0,1.25fr)]">
    <div className="min-w-0">
      <p className="mb-1 text-xs font-semibold text-navy-500">{row.market}</p>
      {row.href ? <Link className={link + " max-w-full break-words"} prefetch={false} href={row.href}><span className="min-w-0">{row.title}</span><ArrowUpRight className="shrink-0" size={15} aria-hidden="true" /></Link>
        : <p className="break-words font-semibold">{row.title}</p>}
      <p className="mt-1">{verification}</p>
    </div>
    <div>
      <p className="font-semibold">{row.open} open · {row.inquiries} total</p>
      {!!row.soon && <p className="mt-1 font-medium text-gold-800">{row.soon} within 7 days{row.today > 0 && <> · {row.today} today</>}</p>}
      <p className="mt-1">{row.replies} {row.replies === 1 ? "business reply" : "business replies"}</p>
      {row.replies > 0 && <p className="mt-1 text-xs text-navy-500">{row.answersAccepted} accepted for email to travelers</p>}
    </div>
    {row.open ? <Notice row={row} /> : <p className="text-navy-500">{row.replies > 0 && !row.verified ?
      "The reply page offers free ownership verification." : "No open requests."}</p>}
  </li>;
}

function Dashboard({ data }: { data: InquiryDashboard }) {
  const [market, setMarket] = useState("");
  const [selected, setSelected] = useState<Filter>("open");
  const [limit, setLimit] = useState(25);
  const markets = Array.from(new Set(data.listings.map(l => l.market))).sort();
  const rows = data.listings.filter(l => !market || l.market === market);
  const current = filters.find(([key]) => key === selected)!;
  const matches = rows.filter(current[2]);
  const total = (key: keyof Pick<Listing, "inquiries" | "open" | "today" | "soon" | "replies" | "sent" | "queued" | "restricted" | "unrecorded" | "other">) =>
    rows.reduce((n, row) => n + row[key], 0);
  const owners = rows.filter(l => l.verifiedAfterInquiry).length;
  const replied = rows.filter(l => l.replies > 0).length;
  const metrics = [
    ["Inquiries", total("inquiries"), rows.length + " listings"],
    ["Open inquiries", total("open"), total("soon") + " within 7 days · " + total("today") + " today"],
    ["Business replies", total("replies"), replied + (replied === 1 ? " listing replied" : " listings replied")],
    ["Listings verified later", owners, rows.filter(l => l.verifiedAfterReply).length + " verified after a reply"],
  ] as const;

  return <>
    <div className="flex flex-wrap items-end justify-between gap-3">
      <label className="block min-w-0 text-sm font-semibold">Destination
        <select className="mt-1 block min-h-11 w-full max-w-xs rounded-xl border border-navy-100 bg-white p-2 font-normal"
          value={market} onChange={e => { setMarket(e.target.value); setLimit(25); }}>
          <option value="">All destinations</option>
          {markets.map(m => <option key={m}>{m}</option>)}
        </select>
      </label>
      <p className="text-sm text-navy-500">Past {data.days} days · <time dateTime={data.asOf}>{stamp.format(new Date(data.asOf))} UTC</time></p>
    </div>
    <section aria-label="Inquiry totals" className="rounded-2xl bg-navy-800 p-5 text-white sm:p-6">
      <dl className="grid grid-cols-2 gap-5 lg:grid-cols-4">
        {metrics.map(([label, value, sub]) => <div key={label}>
          <dt className="text-sm text-navy-100">{label}</dt>
          <dd className="my-1 text-3xl font-semibold tabular-nums">{value}</dd>
          <dd className="text-xs text-navy-100">{sub}</dd>
        </div>)}
      </dl>
      <p className="mt-5 border-t border-navy-500 pt-3 text-xs text-navy-100">Verification counts use the current owner’s proof date. They show the order of events. They cannot establish what led to a claim.</p>
    </section>
    <section className={panel} aria-label="Open inquiry notices">
      <h2 className="font-bold">Business notices for open inquiries</h2>
      <div className="mt-3 flex flex-wrap gap-2 text-sm">
        {([["sent", "marked sent"], ["queued", "in progress"], ["restricted", "blocked by destination rules"], ["unrecorded", "without a record"], ["other", "other skips or failures"]] as const)
          .map(([key, label]) => <span key={key} className={`rounded-lg px-3 py-2 ${key === "sent" ? "bg-teal-50 text-teal-800" : total(key) ? "bg-gold-50 text-gold-900" : "bg-cream-100"}`}><strong>{total(key)}</strong> {label}</span>)}
      </div>
      <p className="mt-3 text-sm text-navy-500">A sent notice does not confirm delivery. Inquiries and replies do not grant outreach permission. Viewing this page sends nothing.</p>
    </section>
    <section className={panel} aria-label="Inquiries by listing">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-xl font-bold">Inquiries by listing</h2>
        <p role="status" className="text-sm">{matches.length} of {rows.length} listings</p>
      </div>
      <div className="my-4 flex flex-wrap gap-2" role="group" aria-label="Filter listings">
        {filters.map(([key, name]) => <button type="button" key={key} aria-pressed={selected === key}
          onClick={() => { setSelected(key); setLimit(25); }}
          className="min-h-10 rounded-lg bg-cream-100 px-3 py-2 text-sm font-semibold hover:bg-cream-200 aria-pressed:bg-teal-700 aria-pressed:text-white">{name}</button>)}
      </div>
      <p className="mb-4 text-sm text-navy-500">Open inquiries have no recorded reply and no past start date. The next seven days include today in UTC. Notice gaps exclude notices marked sent, queued or sending.</p>
      {matches.length === 0 ? <p className="rounded-xl bg-cream-50 p-4 text-sm">No listings match this view.</p> :
        <ul>{matches.slice(0, limit).map((row, i) => <ListingRow key={i} row={row} />)}</ul>}
      {matches.length > limit && <button type="button" className={link} onClick={() => setLimit(n => n + 25)}>Show more listings</button>}
    </section>
  </>;
}

export default function InquiryOnboardingPage() {
  const [data, setData] = useState<InquiryDashboard | null>(null);
  const [error, setError] = useState(false);
  const [request, setRequest] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch("/api/admin/onboarding/inquiries", { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error();
        const result: InquiryDashboard = await response.json();
        if (!Array.isArray(result.listings) || !Number.isFinite(Date.parse(result.asOf))) throw new Error();
        if (!controller.signal.aborted) setData(result);
      } catch {
        if (!controller.signal.aborted) setError(true);
      }
    }
    void load();
    return () => controller.abort();
  }, [request]);
  return <div className="mx-auto max-w-6xl space-y-4 text-navy-700">
    <Link href="/admin/onboarding" className={link}><ArrowLeft size={16} aria-hidden="true" /> Business onboarding</Link>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h1 className="text-3xl font-bold text-navy-800" style={{ fontFamily: "var(--font-display)" }}>Traveler inquiries</h1>
      <button type="button" className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-cream-300 bg-white px-3 text-sm font-semibold"
        disabled={!data && !error} onClick={() => { setData(null); setError(false); setRequest(r => r + 1); }}>
        <RefreshCw size={16} aria-hidden="true" /> {error ? "Retry" : "Refresh"}
      </button>
    </div>
    {error ? <p role="alert" className={panel}>Could not load inquiries. Check your admin access and try again.</p>
      : data ? <Dashboard data={data} /> : <p role="status">Loading inquiries…</p>}
  </div>;
}
