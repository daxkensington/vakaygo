"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, CalendarCheck, Loader2, Mail, RefreshCw, Search } from "lucide-react";
import type { OnboardingDashboard, OnboardingFollowUp } from "@/lib/admin-onboarding";
import { isListingId } from "@/lib/listing-interest";
import { ReminderPreview } from "./reminder-preview";

const panel = "min-w-0 rounded-2xl border border-cream-300 bg-white";
const link = "inline-flex items-center gap-1 font-semibold text-teal-600 hover:underline";
const count = (n: number) => n.toLocaleString("en-US");
const money = (cents: number) => (cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const stamp = (value: string) => new Date(value).toLocaleString("en-US", {
  timeZone: "UTC", month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
}) + " UTC";

function Readiness({ data }: { data: OnboardingDashboard }) {
  const groups = [
    { label: "Ready for paid bookings", total: data.bookablePaid, tone: "bg-teal-300" },
    { label: "Free table requests", total: data.bookableDining, tone: "bg-gold-400" },
    { label: "Need follow-up", total: data.incomplete, tone: "bg-navy-200" },
  ];
  return <section aria-label="Current booking readiness" className="rounded-2xl bg-navy-800 p-5 text-white sm:p-6">
    <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
      <h2 className="text-lg font-bold">{count(data.verifiedListings)} verified {data.verifiedListings === 1 ? "listing" : "listings"}</h2>
      <p className="text-sm text-navy-100">{count(data.verifiedOperators)} {data.verifiedOperators === 1 ? "business account" : "business accounts"}</p>
    </div>
    <div aria-hidden="true" className="my-4 flex h-2 overflow-hidden rounded-full bg-navy-500">
      {groups.map(group => <span key={group.label} style={{ flex: group.total }} className={group.tone} />)}
    </div>
    <dl className="grid gap-2 sm:grid-cols-3 sm:gap-4">
      {groups.map(({ label, total, tone }) => <div key={label} className="flex items-center justify-between gap-2 sm:flex-col sm:items-start sm:gap-1">
        <dt className="flex items-center gap-2 text-sm text-navy-50"><span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${tone}`} />{label}</dt>
        <dd className="text-xl font-bold tabular-nums sm:text-3xl">{count(total)}</dd>
      </div>)}
    </dl>
    <p className="mt-3 text-sm text-navy-100">Paid listings need at least one available date in the next 30 days.</p>
    {!data.bookingsEnabled && <p role="status" className="mt-3 rounded-lg bg-gold-100 px-3 py-2 text-sm font-semibold text-gold-900">Online bookings are closed across the site. Businesses can still finish setup.</p>}
  </section>;
}

function Results({ data }: { data: OnboardingDashboard }) {
  const { sent, delivered, attributedClaims } = data.invites30d;
  const invitationMetrics = [["Accepted", sent], ["Delivered", delivered], ["Verified claims", attributedClaims]] as const;
  const bookings = data.paid30d.reduce((n, row) => n + row.bookings, 0);
  return <div className="grid gap-4 xl:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
    <section aria-label="Invitations" className={`${panel} p-5`}>
      <h2><Link href="/admin/outreach" className={link}><Mail className="mr-1" size={17} aria-hidden="true" />Invitations <ArrowUpRight size={16} aria-hidden="true" /></Link></h2>
      <p className="mt-1 text-xs text-navy-400">Accepted by the email provider in the last 30 days</p>
      <dl className="mt-4 grid grid-cols-3 gap-2">
        {invitationMetrics.map(([name, value]) =>
          <div key={name}><dt className="text-sm text-navy-500">{name}</dt><dd className="mt-1 text-2xl font-bold tabular-nums">{count(value)}</dd></div>)}
      </dl>
      <p className="mt-3 text-xs text-navy-400">Deliveries and verified claims count only when linked to these invitations.</p>
    </section>
    <section aria-label="Paid bookings" className={`${panel} p-5`}>
      <h2><Link href="/admin/bookings" className={link}><CalendarCheck className="mr-1" size={17} aria-hidden="true" />{count(bookings)} paid {bookings === 1 ? "booking" : "bookings"} <ArrowUpRight size={16} aria-hidden="true" /></Link></h2>
      <p className="mt-1 text-xs text-navy-400">Paid in the last 30 days across all listings</p>
      {data.paid30d.length ? <table className="mt-3 w-full table-fixed text-right text-sm tabular-nums">
        <thead className="text-xs text-navy-400"><tr>
          <th className="w-1/4 text-left font-medium">Currency</th><th className="w-1/6 font-medium">Trips</th><th className="font-medium">Gross paid</th><th className="font-medium">VakayGo share</th>
        </tr></thead>
        <tbody>{data.paid30d.map(row => <tr key={row.currency} className="border-t border-cream-200 font-semibold [overflow-wrap:anywhere]">
          <th scope="row" className="py-2 text-left">{row.currency}</th>
          <td>{count(row.bookings)}</td><td>{money(row.grossCents)}</td>
          <td>{row.platformCents === null ? "Unknown" : money(row.platformCents)}</td>
        </tr>)}</tbody>
      </table> : <p className="mt-4 text-sm font-semibold">No qualifying payments during this period.</p>}
      <p className="mt-3 text-xs text-navy-400">Confirmed or completed bookings only. Refunds and cancellations are excluded. VakayGo’s share is before processing costs.</p>
    </section>
  </div>;
}

function FollowUp({ item }: { item: OnboardingFollowUp }) {
  const { title, nextParty, inquiries30d, interests30d, reviewPath } = item;
  const payoutReview = reviewPath === "/admin/payout-profiles";
  const reviewHref = payoutReview && isListingId(item.listingId)
    ? `/admin/payout-profiles#listing-${item.listingId}` : reviewPath;
  return <li className="grid min-w-0 gap-3 px-5 py-4 text-sm [overflow-wrap:anywhere] md:grid-cols-[1fr_1.2fr_1fr] md:gap-5">
    <div>
      <h3 className="text-base font-bold text-navy-800">{title}</h3>
      <p className="my-1 text-navy-400">{item.island} · <span className="capitalize">{item.type}</span></p>
      <p className={inquiries30d || interests30d ? "font-semibold text-teal-700" : "text-navy-400"}>
        {count(inquiries30d)} {inquiries30d === 1 ? "inquiry" : "inquiries"} · {count(interests30d)} interested
      </p>
      <Link className={`${link} mt-2`} prefetch={false} href={item.publicPath || `/admin/listings?q=${encodeURIComponent(title)}`}>
        {item.publicPath ? "View listing" : "Find in listings"}<ArrowUpRight size={14} aria-hidden="true" />
      </Link>
    </div>
    <div>
      <span className={`inline-block rounded-md px-2 py-1 text-xs font-semibold ${nextParty === "team" ? "bg-gold-100 text-gold-800" : "bg-teal-50 text-teal-700"}`}>
        {nextParty === "team" ? "VakayGo team" : "Business owner"}
      </span>
      <p className="mt-1.5 font-semibold">{item.nextAction}</p>
      {item.missing.length > 0 && <p className="mt-1 text-navy-400">{item.missing.join(" · ")}</p>}
      {payoutReview && item.ownerPriceReview && <p className="mt-2 font-medium text-teal-700">
        The owner can confirm prices while you review payout details.
      </p>}
      {reviewHref && <Link prefetch={false} className={`${link} mt-2`} href={reviewHref}>
        {payoutReview ? "Review payouts" : "Review listings"}<ArrowUpRight size={14} aria-hidden="true" />
      </Link>}
    </div>
    <div className="border-t border-cream-200 pt-3 md:border-0 md:pt-0">
      <p className="font-semibold">{item.reminderStatus}</p>
      <p className="mt-1 text-navy-400">{item.reminders} of {item.reminderLimit} reminders for this step</p>
      {item.lastReminderAt && <p className="mt-1 text-xs text-navy-400">Last reminder across all steps<br /><time dateTime={item.lastReminderAt}>{stamp(item.lastReminderAt)}</time></p>}
    </div>
  </li>;
}

const filters = [
  ["all", "All"], ["team", "VakayGo team"], ["operator", "Business owner"], ["price", "Price reviews"], ["demand", "Recent interest"],
] as const;

function FollowUps({ items }: { items: OnboardingFollowUp[] }) {
  const [filter, setFilter] = useState<typeof filters[number][0]>("all");
  const [search, setSearch] = useState("");
  const [paidOnly, setPaidOnly] = useState(false);
  const query = search.trim().toLowerCase();
  const matches = items.filter(item => (!paidOnly || item.type !== "dining")
    && (filter === "all" || item.nextParty === filter || (filter === "price" && (item.ownerPriceReview ?? item.nextAction === "Confirm prices"))
      || (filter === "demand" && item.inquiries30d + item.interests30d > 0))
    && [item.title, item.island, item.type, item.nextAction, ...item.missing].some(field => field.toLowerCase().includes(query)));
  return <section aria-label="Follow-up queue" className={panel}>
    <div className="p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-bold">Follow-up queue</h2>
        <p role="status" className="text-sm font-medium text-navy-400">{count(matches.length)} of {count(items.length)} listings</p>
      </div>
      <p className="mt-1 text-sm text-navy-400">Team reviews come first, then owner tasks. Each group is ordered by inquiries and new active interest in the last 30 days.</p>
      {!!items.length && <>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <label className="relative min-w-0 grow">
            <Search size={17} aria-hidden="true" className="pointer-events-none absolute top-3 left-3 text-navy-400" />
            <input type="search" aria-label="Search follow-ups" placeholder="Listing, island, type or task" value={search} onChange={event => setSearch(event.target.value)} className="w-full rounded-lg border border-navy-100 py-2 pr-3 pl-9 text-base outline-teal-500" />
          </label>
          <label className="inline-flex min-h-10 items-center gap-2 text-sm font-medium"><input type="checkbox" className="size-4 accent-teal-600" checked={paidOnly} onChange={event => setPaidOnly(event.target.checked)} />Paid categories only</label>
        </div>
        <div role="group" aria-label="Filter follow-ups" className="mt-3 flex flex-wrap gap-2">
          {filters.map(([key, label]) => <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}
            className={`min-h-10 rounded-lg px-3 py-2 text-sm font-semibold ${filter === key ? "bg-teal-600 text-white" : "bg-cream-100 text-navy-600 hover:bg-cream-200"}`}>{label}</button>)}
        </div>
      </>}
    </div>
    {matches.length ? <ul className="divide-y divide-cream-200 border-t border-cream-300">
      {matches.map(item => <FollowUp key={item.listingId} item={item} />)}
    </ul> : <div className="border-t border-cream-200 p-6 text-center text-sm text-navy-500">
      {items.length ? <>No listings match. <button type="button" className={link} onClick={() => { setFilter("all"); setSearch(""); setPaidOnly(false); }}>Clear filters</button></> : "No verified listings need follow-up."}
    </div>}
  </section>;
}

export default function AdminOnboardingPage() {
  const [data, setData] = useState<OnboardingDashboard | null>(null);
  const [error, setError] = useState(false);
  const [request, setRequest] = useState(0);
  const loading = !data && !error;
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch("/api/admin/onboarding", { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error();
        const dashboard: OnboardingDashboard = await response.json();
        if (!dashboard.invites30d || !Array.isArray(dashboard.paid30d) || !Array.isArray(dashboard.followUps)) throw new Error();
        if (!controller.signal.aborted) setData(dashboard);
      } catch {
        if (!controller.signal.aborted) setError(true);
      }
    }
    void load();
    return () => controller.abort();
  }, [request]);
  const refresh = () => { setData(null); setError(false); setRequest(n => n + 1); };
  return <div className="mx-auto max-w-6xl space-y-4 text-navy-700">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 className="text-3xl font-bold text-navy-800" style={{ fontFamily: "var(--font-display)" }}>Business onboarding</h1>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            <Link className={link} href="/admin/onboarding/inquiries">Traveler inquiries <ArrowUpRight aria-hidden="true" size={16} /></Link>
            <Link className={link} href="/admin/onboarding/phuket">Phuket registrations <ArrowUpRight aria-hidden="true" size={16} /></Link>
            <Link className={link} href="/admin/onboarding/southeast-asia">Southeast Asia registrations <ArrowUpRight aria-hidden="true" size={16} /></Link>
          </div>
        {data && <p className="mt-1 text-xs text-navy-400">Updated <time dateTime={data.asOf}>{stamp(data.asOf)}</time></p>}
      </div>
      <button type="button" disabled={loading} onClick={refresh} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-cream-300 bg-white px-4 py-2 text-sm font-semibold hover:bg-cream-100 disabled:opacity-60">
        <RefreshCw size={16} aria-hidden="true" />{error ? "Try again" : "Refresh"}
      </button>
    </div>
    {loading && <div role="status" className="flex items-center justify-center gap-3 py-12"><Loader2 aria-hidden="true" size={22} className="animate-spin text-teal-600" />Loading onboarding data…</div>}
    {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-5 text-red-800">Could not load onboarding data. Check your connection and admin access, then try again.</p>}
    {data && <><Readiness data={data} /><Results data={data} /><ReminderPreview asOf={data.asOf} /><FollowUps items={data.followUps} /></>}
  </div>;
}
