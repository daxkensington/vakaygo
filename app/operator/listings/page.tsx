"use client";

import { operatorFetch as fetch } from "@/lib/operator-session";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ClaimFinder } from "@/components/business/claim-finder";
import { PriceConfirmation, savedPriceText } from "@/components/operator/price-confirmation";
import {
  Plus,
  Search,
  Loader2,
  Eye,
  Edit,
  CalendarDays,
  Star,
  Home,
  Compass,
  UtensilsCrossed,
  Music,
  Car,
  Users,
  Sparkles,
} from "lucide-react";

type MyListing = {
  id: string;
  title: string;
  slug: string;
  type: string;
  status: string;
  priceAmount: string | null;
  priceCurrency: string | null;
  priceConfirmed: boolean;
  priceUnit: string | null;
  avgRating: string | null;
  reviewCount: number | null;
  islandName: string;
  islandSlug: string;
  createdAt: string;
};

const typeIcons: Record<string, typeof Home> = {
  stay: Home, tour: Compass, dining: UtensilsCrossed,
  event: Music, transport: Car, guide: Users,
  spa: Sparkles,
};

const statusColors: Record<string, string> = {
  active: "bg-teal-50 text-teal-700",
  draft: "bg-navy-50 text-navy-500",
  pending_review: "bg-yellow-50 text-yellow-700",
  paused: "bg-cream-200 text-navy-500",
  rejected: "bg-red-50 text-red-600",
};

export default function ListingsPage() {
  const [listings, setListings] = useState<MyListing[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [error, setError] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [reviewId, setReviewId] = useState<string | null>(null);
  const showSavedPrice = useCallback((id: string, { priceAmount, priceCurrency, priceUnit, current }: Pick<MyListing, "priceAmount" | "priceCurrency" | "priceUnit"> & { current: boolean }) => {
    setListings(rows => rows.map(row => row.id === id ? { ...row, priceAmount, priceCurrency, priceUnit, priceConfirmed: current } : row));
  }, []);

  useEffect(() => {
    let active = true; const controller = new AbortController();
    fetch("/api/listings/my", { cache: "no-store", signal: controller.signal })
      .then((r) => { if (!r.ok) throw new Error("Your listings could not load. Please try again."); return r.json(); })
      .then((data) => { if (!Array.isArray(data.listings)) throw new Error("Your listings could not load. Please try again."); if (active) setListings(data.listings); })
      .catch(cause => { if (active && !controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Your listings could not load. Please try again."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; controller.abort(); };
  }, [loadAttempt]);

  const filtered = searchQuery
    ? listings.filter((l) => l.title.toLowerCase().includes(searchQuery.toLowerCase()))
    : listings;

  return (
    <div className="max-w-6xl mx-auto">
      <div className="flex items-center justify-between mb-8">
        <div>
          <h1
            className="text-3xl font-bold text-navy-700"
            style={{ fontFamily: "var(--font-display)" }}
          >
            My Listings
          </h1>
          <p className="text-navy-400 mt-1">
            {loading || error ? "Manage your business listings" : `${listings.length} listing${listings.length !== 1 ? "s" : ""}`}
          </p>
        </div>
        <Link
          href="/operator/listings/new"
          className="bg-gold-700 hover:bg-gold-800 text-white px-5 py-2.5 rounded-xl font-semibold transition-colors flex items-center gap-2"
        >
          <Plus size={18} />
          New Listing
        </Link>
      </div>

      {/* Search */}
      <div className="flex items-center gap-3 bg-white rounded-xl px-4 py-3 mb-6 shadow-[var(--shadow-card)]">
        <Search size={18} className="text-navy-300" />
        <input
          type="text"
          placeholder="Search your listings..."
          aria-label="Search your listings"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="w-full bg-transparent text-navy-700 placeholder:text-navy-300 outline-none text-sm"
        />
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-20">
          <Loader2 size={32} className="animate-spin text-gold-700" />
        </div>
      ) : error ? <div className="rounded-2xl bg-white p-6"><p role="alert" className="text-navy-600">{error}</p><button type="button" onClick={() => { setLoading(true); setError(""); setLoadAttempt(attempt => attempt + 1); }} className="mt-4 rounded-xl bg-gold-700 px-5 py-3 font-semibold text-white">Try loading again</button></div> : filtered.length === 0 ? (
        <div className="bg-white rounded-2xl p-12 shadow-[var(--shadow-card)] text-center">
          <div className="w-16 h-16 bg-cream-100 rounded-2xl flex items-center justify-center mx-auto mb-6">
            <Plus size={28} className="text-navy-300" />
          </div>
          <h3 className="text-xl font-bold text-navy-700">
            {searchQuery ? "No matching listings" : "No listings yet"}
          </h3>
          <p className="text-navy-400 mt-2 max-w-md mx-auto">
            {searchQuery
              ? "Try a different search term."
              : "Claim the page your business already has on VakayGo, or create a new listing."}
          </p>
          {!searchQuery && (
            <Link
              href="/operator/listings/new"
              className="inline-flex items-center gap-2 bg-gold-700 hover:bg-gold-800 text-white px-6 py-3 rounded-xl font-semibold transition-colors mt-6"
            >
              <Plus size={18} />
              Create Your First Listing
            </Link>
          )}
          {!searchQuery && (
            <div className="mt-10 text-left" data-testid="claim-existing">
              <p className="mb-4 text-center text-sm text-navy-500">
                Many businesses are already listed from public information. Search for yours first and claim it, so travelers find one page rather than two.
              </p>
              <ClaimFinder />
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((listing) => {
            const TypeIcon = typeIcons[listing.type] || Compass;
            const statusClass = statusColors[listing.status] || statusColors.draft;
            const rating = listing.avgRating ? parseFloat(listing.avgRating) : 0;

            return (
              <div
                key={listing.id}
                className="bg-white rounded-2xl p-5 shadow-[var(--shadow-card)] hover:shadow-[var(--shadow-card-hover)] transition-shadow flex flex-wrap items-center gap-4"
              >
                {/* Type icon */}
                <div className="w-12 h-12 bg-cream-50 rounded-xl flex items-center justify-center shrink-0">
                  <TypeIcon size={22} className="text-navy-400" />
                </div>

                {/* Info */}
                <div className="min-w-0 flex-1 basis-40">
                  <div className="mb-1 flex flex-wrap items-center gap-2">
                    <h3 className="font-semibold text-navy-700 truncate">
                      {listing.title}
                    </h3>
                    <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold shrink-0 ${statusClass}`}>
                      {listing.status.replace("_", " ")}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-navy-400">
                    <span className="capitalize">{listing.type}</span>
                    <span>·</span>
                    <span>{listing.islandName}</span>
                    {rating > 0 && (
                      <>
                        <span>·</span>
                        <span className="flex items-center gap-0.5">
                          <Star size={10} className="text-gold-700 fill-gold-500" />
                          {rating.toFixed(1)}
                        </span>
                      </>
                    )}
                    {listing.priceAmount && parseFloat(listing.priceAmount) > 0 && (
                      <>
                        <span>·</span>
                        <span>{savedPriceText(listing)}</span>
                      </>
                    )}
                  </div>
                </div>

                {/* Actions */}
                <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
                  {listing.status === "active" && <Link
                    href={`/${listing.islandSlug}/${listing.slug}`}
                    className="w-9 h-9 bg-cream-50 rounded-lg flex items-center justify-center text-navy-400 hover:text-navy-600 hover:bg-cream-100 transition-colors"
                    title="View"
                    aria-label={`View ${listing.title}`}
                  >
                    <Eye size={16} />
                  </Link>}
                  <Link href={`/operator/onboarding/${listing.id}`} className="rounded-lg border border-gold-200 px-3 py-2 text-sm font-semibold text-gold-700">Business onboarding</Link>
                  <Link
                    href={`/operator/listings/${listing.id}/calendar`}
                    className="w-9 h-9 bg-cream-50 rounded-lg flex items-center justify-center text-navy-400 hover:text-navy-600 hover:bg-cream-100 transition-colors"
                    title="Open dates and calendar"
                    aria-label={`Open dates and calendar for ${listing.title}`}
                  >
                    <CalendarDays size={16} />
                  </Link>
                  <Link
                    href={`/operator/listings/${listing.id}`}
                    className="w-9 h-9 bg-cream-50 rounded-lg flex items-center justify-center text-navy-400 hover:text-navy-600 hover:bg-cream-100 transition-colors"
                    title="Edit"
                    aria-label={`Edit ${listing.title}`}
                  >
                    <Edit size={16} />
                  </Link>
                </div>
                <div className="flex w-full flex-wrap items-center justify-between gap-2 border-t border-cream-200 pt-3">
                  <p className={`text-sm font-medium ${listing.priceConfirmed ? "text-teal-700" : "text-gold-800"}`}>
                    {listing.priceConfirmed ? "Prices confirmed" : "Confirm prices to accept online bookings"}
                  </p>
                  <button type="button" aria-expanded={reviewId === listing.id}
                    aria-label={`${reviewId === listing.id ? "Close prices" : "Review prices"} for ${listing.title}`}
                    onClick={() => setReviewId(reviewId === listing.id ? null : listing.id)}
                    className="min-h-10 rounded-lg border border-gold-300 bg-gold-50 px-3 py-2 text-sm font-semibold text-gold-800 hover:bg-gold-100">
                    {reviewId === listing.id ? "Close prices" : listing.priceConfirmed ? "Review prices" : "Review and confirm"}
                  </button>
                </div>
                {reviewId === listing.id && <PriceConfirmation listingId={listing.id} listingType={listing.type} title={listing.title} onLoaded={showSavedPrice} />}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
