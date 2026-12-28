"use client";

import { operatorFetch as fetch } from "@/lib/operator-session";

import { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import {
  Save,
  Loader2,
  ArrowLeft,
  Eye,
  Trash2,
  Sparkles,
  DollarSign,
  ArrowUpRight,
} from "lucide-react";
import { CATEGORY_RATES } from "@/lib/pricing";
import { CANCELLATION_POLICIES } from "@/lib/cancellation";
import { BOOKABLE_PRICE_UNITS, bookingFieldGaps, expectedListingPrice, isBookablePriceUnit, priceUnitLabel } from "@/lib/listing-price-units";
import Link from "next/link";
import PhotoUploader from "@/components/operator/photo-uploader";
import { AIDescriptionButton } from "@/components/operator/ai-description-button";
import { PriceConfirmation, savedPriceText, type SavedPrice } from "@/components/operator/price-confirmation";

type ListingData = {
  id: string;
  title: string;
  slug: string;
  type: string;
  status: string;
  headline: string | null;
  description: string | null;
  address: string | null;
  parish: string | null;
  priceAmount: string | null;
  priceCurrency?: string | null;
  priceUnit: string | null;
  islandSlug: string;
  cancellationPolicy: string | null;
  minStay: number | null;
  maxStay: number | null;
  advanceNotice: number | null;
  maxGuests: number | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  typeData: Record<string, any> | null;
  images: { id: string; url: string; alt: string | null }[];
};

export default function EditListingPage() {
  const params = useParams();
  const [listing, setListing] = useState<ListingData | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [latestRate, setLatestRate] = useState<(SavedPrice & { listingId: string }) | null>(null);
  const reviewPanel = useRef<HTMLDivElement>(null);
  const priceInput = useRef<HTMLInputElement>(null);
  const returnToReview = useRef(false);
  const rememberRate = useCallback((listingId: string, { priceAmount, priceCurrency, priceUnit }: SavedPrice) => {
    setLatestRate({ listingId, priceAmount, priceCurrency, priceUnit });
  }, []);

  // Form state
  const [title, setTitle] = useState("");
  const [headline, setHeadline] = useState("");
  const [description, setDescription] = useState("");
  const [address, setAddress] = useState("");
  const [parish, setParish] = useState("");
  const [price, setPrice] = useState("");
  const [priceUnit, setPriceUnit] = useState("");
  const [status, setStatus] = useState("");
  const [cancellationPolicy, setCancellationPolicy] = useState("moderate");
  const [minStay, setMinStay] = useState("");
  const [maxStay, setMaxStay] = useState("");
  const [advanceNotice, setAdvanceNotice] = useState("");
  const [maxGuests, setMaxGuests] = useState("");
  const [includedItems, setIncludedItems] = useState<string[]>([]);
  const [excludedItems, setExcludedItems] = useState<string[]>([]);
  const [newIncluded, setNewIncluded] = useState("");
  const [newExcluded, setNewExcluded] = useState("");
  const [meetingPoint, setMeetingPoint] = useState("");
  const [images, setImages] = useState<{ id: string; url: string; alt: string | null }[]>([]);

  // AI Optimizer state
  const [optimizeData, setOptimizeData] = useState<{
    score: number;
    maxScore: number;
    improvements: {
      category: string;
      priority: string;
      suggestion: string;
      action: string | null;
    }[];
    competitivePosition: string;
    estimatedImpact: string;
  } | null>(null);
  const [optimizeLoading, setOptimizeLoading] = useState(false);

  // AI Pricing state
  const [pricingData, setPricingData] = useState<{
    currentPrice: number;
    suggestedPrice: number;
    reasoning: string;
    competitorRange: { low: number; median: number; high: number };
    competitorCount: number;
    seasonalTip: string;
    insights: string[];
  } | null>(null);
  const [pricingLoading, setPricingLoading] = useState(false);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    setLoading(true); setError("");
    async function fetchListing() {
      try {
        const res = await fetch(`/api/operator/listings/${encodeURIComponent(String(params.listingId))}`, { cache: "no-store", signal: controller.signal });
        if (!active) return;
        if (res.status === 401) return;
        const data = await res.json();
        if (!active) return;
        if (!res.ok) throw new Error(data.error || "Could not load this listing.");
        const l = data.listing;
        if (!l || l.id !== params.listingId) throw new Error("Could not load this listing.");
        setLatestRate(null);
        setListing(l);
        setTitle(l.title || "");
        setHeadline(l.headline || "");
        setDescription(l.description || "");
        setAddress(l.address || "");
        setParish(l.parish || "");
        setPrice(l.priceAmount || "");
        setPriceUnit(l.priceUnit || "");
        setStatus(l.status || "draft");
        setCancellationPolicy(l.cancellationPolicy || "moderate");
        setMinStay(l.minStay ? String(l.minStay) : "");
        setMaxStay(l.maxStay ? String(l.maxStay) : "");
        setAdvanceNotice(l.advanceNotice ? String(l.advanceNotice) : "");
        setMaxGuests(l.maxGuests ? String(l.maxGuests) : "");
        const td = l.typeData || {};
        setIncludedItems(Array.isArray(td.included) ? td.included.filter((item: unknown) => typeof item === "string") : []);
        setExcludedItems(Array.isArray(td.excluded) ? td.excluded.filter((item: unknown) => typeof item === "string") : []);
        setMeetingPoint(typeof td.meetingPoint === "string" ? td.meetingPoint : "");
        setImages(Array.isArray(l.images) ? l.images : []);
      } catch (cause) {
        if (active && !controller.signal.aborted) { setListing(null); setError(cause instanceof Error ? cause.message : "Could not load this listing."); }
      } finally {
        if (active) setLoading(false);
      }
    }
    if (params.listingId) fetchListing();
    return () => { active = false; controller.abort(); };
  }, [params.listingId, loadAttempt]);
  useEffect(() => () => { if (saveTimer.current) clearTimeout(saveTimer.current); }, []);

  // A link from My Listings can arrive before the asynchronous form exists.
  useEffect(() => {
    if (loading || !listing?.id) return;
    const target = window.location.hash === "#edit-price" ? priceInput.current
      : window.location.hash === "#confirm-prices" ? reviewPanel.current : null;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "start" });
  }, [loading, listing?.id]);

  useEffect(() => {
    if (!saved || !returnToReview.current) return;
    returnToReview.current = false;
    reviewPanel.current?.focus({ preventScroll: true });
    reviewPanel.current?.scrollIntoView({ block: "start" });
  }, [saved]);

  const priceChanged = price !== (listing?.priceAmount || "") || priceUnit !== (listing?.priceUnit || "");
  const outdated = !!listing && latestRate?.listingId === listing.id && (
    Number(listing.priceAmount) !== Number(latestRate.priceAmount) || listing.priceUnit !== latestRate.priceUnit ||
    (listing.priceCurrency !== undefined && listing.priceCurrency !== latestRate.priceCurrency)
  );

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!listing || saving || outdated) return;
    setSaving(true); setSaved(false); setError("");
    if (saveTimer.current) clearTimeout(saveTimer.current);

    try {
      const res = await fetch(`/api/listings/${listing.id}/update`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          headline,
          description,
          address,
          parish,
          expectedPrice: expectedListingPrice(listing),
          expectedMaxGuests: listing.maxGuests,
          priceAmount: price ? parseFloat(price) : null,
          priceUnit,
          status,
          cancellationPolicy,
          minStay: minStay ? parseInt(minStay) : null,
          maxStay: maxStay ? parseInt(maxStay) : null,
          advanceNotice: advanceNotice ? parseInt(advanceNotice) : null,
          maxGuests: maxGuests ? parseInt(maxGuests) : null,
          typeData: {
            ...(listing?.typeData || {}),
            included: includedItems,
            excluded: excludedItems,
            meetingPoint,
          },
        }),
      });

      const data = await res.json();
      if (res.status === 401) return;
      if (!res.ok) throw new Error(data.error || "Your changes could not be saved. Please try again.");
      returnToReview.current = priceChanged && status !== "draft";
      if (priceChanged) setLatestRate(null);
      setListing(current => current ? { ...current, title, headline, description, address, parish, status,
        priceAmount: price || null, priceUnit: priceUnit || current.priceUnit, maxGuests: maxGuests ? parseInt(maxGuests) : null,
        typeData: { ...current.typeData, included: includedItems, excluded: excludedItems, meetingPoint } } : current);
      setSaved(true);
      saveTimer.current = setTimeout(() => setSaved(false), 8000);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Your changes could not be saved. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  async function fetchOptimization() {
    if (!listing) return;
    setOptimizeLoading(true);
    try {
      const res = await fetch("/api/ai/optimize-listing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ listingId: listing.id }),
      });
      if (!res.ok) throw new Error("Failed");
      const data = await res.json();
      setOptimizeData(data);
    } catch {
      console.error("Failed to fetch optimization");
    } finally {
      setOptimizeLoading(false);
    }
  }

  async function fetchPricing() {
    if (!listing) return;
    setPricingLoading(true);
    try {
      const res = await fetch("/api/ai/pricing-suggestions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ listingId: listing.id }),
      });
      if (!res.ok) throw new Error("Failed");
      const data = await res.json();
      setPricingData(data);
    } catch {
      console.error("Failed to fetch pricing");
    } finally {
      setPricingLoading(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 size={32} className="animate-spin text-gold-700" />
      </div>
    );
  }

  if (!listing) {
    return (
      <div className="text-center py-20">
        <p role="alert" className="text-navy-600">{error || "This listing is unavailable in your business account."}</p>
        <button type="button" onClick={() => setLoadAttempt(attempt => attempt + 1)} className="mt-4 rounded-xl border border-cream-300 px-5 py-3 font-semibold text-navy-700">Try loading again</button>
        <Link href="/operator/listings" className="text-gold-700 font-semibold mt-4 inline-block">
          Back to listings
        </Link>
      </div>
    );
  }

  const currency = listing.priceCurrency || "USD";
  const unitPrefix = currency === "USD" ? "$" : currency + " ";
  const rateConflict = outdated && latestRate && (
    <div role="alert" className="mt-3 rounded-xl border border-gold-300 bg-white p-3 text-sm text-navy-700">
      The saved rate changed to <strong>{savedPriceText(latestRate)}</strong>. Review it before saving or confirming.
      <button type="button" className="block min-h-11 font-semibold text-teal-700 underline" onClick={() => {
        const { priceAmount, priceCurrency, priceUnit } = latestRate;
        setListing({ ...listing, priceAmount, priceCurrency, priceUnit });
        setPrice(priceAmount || "");
        setPriceUnit(priceUnit || "");
        reviewPanel.current?.focus();
      }}>{priceChanged ? "Replace my price edits with the saved rate" : "Use the latest saved rate"}</button>
    </div>
  );
  return (
    <div className="max-w-3xl mx-auto">
      <div className="flex items-center justify-between mb-8">
        <div className="flex items-center gap-4">
          <Link href="/operator/listings" aria-label="Back to your listings" className="text-navy-400 hover:text-navy-600">
            <ArrowLeft size={20} />
          </Link>
          <div>
            <h1 className="text-2xl font-bold text-navy-700" style={{ fontFamily: "var(--font-display)" }}>
              Edit Listing
            </h1>
            <p className="text-navy-400 text-sm capitalize">{listing.type}</p>
          </div>
        </div>
        {listing.status === "active" ? <Link
          href={`/${listing.islandSlug}/${listing.slug}`}
          className="flex items-center gap-2 text-sm text-navy-500 hover:text-gold-500"
        >
          <Eye size={16} />
          View directory listing
        </Link> : <span className="text-sm text-navy-500">Listing is not published</span>}
      </div>

      {error && <p role="alert" className="mb-5 rounded-xl bg-red-50 p-4 text-red-700">{error} Your changes are still in the form.</p>}
      <div className="mb-5 flex flex-wrap gap-x-6 gap-y-2">
        <Link href={`/operator/onboarding/${listing.id}`} className="inline-block font-semibold text-gold-700">Continue business onboarding</Link>
        <Link href={`/operator/listings/${listing.id}/calendar`} className="inline-block font-semibold text-gold-700">Open dates and calendar</Link>
      </div>
      {listing.status !== "draft" && <div className="mb-5 scroll-mt-24 rounded-xl focus-visible:outline-teal-600" id="confirm-prices" ref={reviewPanel} tabIndex={-1}>
        <h2 className="mb-2 font-semibold text-navy-700 [overflow-wrap:anywhere]">{listing.title}</h2>
        <PriceConfirmation key={JSON.stringify([listing.id, listing.priceAmount, listing.priceCurrency, listing.priceUnit, listing.maxGuests])}
          listingId={listing.id} listingType={listing.type} title={listing.title} editing unsaved={priceChanged || saving}
          capacityChanged={maxGuests !== String(listing.maxGuests ?? "")}
          outdated={outdated} onLoaded={rememberRate} />
        {rateConflict}
      </div>}
      <form onSubmit={handleSave} className="space-y-6">
        <fieldset disabled={saving} className="space-y-6 min-w-0">
        {/* Status */}
        <div className="bg-white rounded-2xl p-6 shadow-[var(--shadow-card)]">
          <h2 className="font-bold text-navy-700 mb-4">Status</h2>
          <div className="flex flex-wrap gap-3">
            {(["active", "paused"].includes(listing.status) ? ["active", "paused", "draft", "pending_review"] : ["draft", "pending_review"]).map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={status === s}
                disabled={saving}
                onClick={() => setStatus(s)}
                className={`px-4 py-2 rounded-xl text-sm font-semibold capitalize transition-all ${
                  status === s
                    ? s === "active"
                      ? "bg-teal-500 text-white"
                      : s === "paused"
                        ? "bg-yellow-500 text-white"
                        : "bg-navy-400 text-white"
                    : "bg-cream-50 text-navy-500 hover:bg-cream-100"
                }`}
              >
                {s === "pending_review" ? "Submit for review" : s}
              </button>
            ))}
          </div>
        </div>

        {/* Basic Details */}
        <div className="bg-white rounded-2xl p-6 shadow-[var(--shadow-card)]">
          <h2 className="font-bold text-navy-700 mb-4">Details</h2>
          <div className="space-y-4">
            <div>
              <label htmlFor="edit-title" className="block text-sm font-medium text-navy-600 mb-1.5">Title</label>
              <input
                id="edit-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full px-4 py-3 rounded-xl bg-cream-50 text-navy-700 outline-none focus:ring-2 focus:ring-gold-500/50"
              />
            </div>
            <div>
              <label htmlFor="edit-headline" className="block text-sm font-medium text-navy-600 mb-1.5">Headline</label>
              <input
                id="edit-headline"
                type="text"
                value={headline}
                onChange={(e) => setHeadline(e.target.value)}
                className="w-full px-4 py-3 rounded-xl bg-cream-50 text-navy-700 outline-none focus:ring-2 focus:ring-gold-500/50"
                placeholder="A short catchy tagline"
              />
            </div>
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label htmlFor="edit-description" className="block text-sm font-medium text-navy-600">Description</label>
                <AIDescriptionButton
                  title={title}
                  type={listing.type}
                  address={address}
                  onGenerated={(desc, hl) => {
                    setDescription(desc);
                    if (hl) setHeadline(hl);
                  }}
                />
              </div>
              <textarea
                id="edit-description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={6}
                className="w-full px-4 py-3 rounded-xl bg-cream-50 text-navy-700 outline-none focus:ring-2 focus:ring-gold-500/50 resize-none"
              />
            </div>
          </div>
        </div>

        {/* Photos */}
        <div className="bg-white rounded-2xl p-6 shadow-[var(--shadow-card)]">
          <h2 className="font-bold text-navy-700 mb-4">Photos</h2>
          <p className="text-sm text-navy-400 mb-4">Add photos to attract more bookings. The first photo will be your cover image.</p>
          <PhotoUploader
            listingId={listing.id}
            existingPhotos={images}
            onPhotosChange={setImages}
          />
        </div>

        {/* AI Listing Optimizer */}
        <div className="bg-white rounded-2xl p-6 shadow-[var(--shadow-card)]">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 bg-gradient-to-br from-teal-500 to-gold-500 rounded-lg flex items-center justify-center">
                <Sparkles size={16} className="text-white" />
              </div>
              <h2 className="font-bold text-navy-700">Optimize with AI</h2>
            </div>
            {!optimizeData && (
              <button
                type="button"
                onClick={fetchOptimization}
                disabled={optimizeLoading}
                className="flex items-center gap-2 px-4 py-2 bg-gradient-to-r from-teal-500 to-gold-500 text-white text-sm font-semibold rounded-xl hover:opacity-90 disabled:opacity-50 transition-all"
              >
                {optimizeLoading ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Sparkles size={14} />
                )}
                Analyze Listing
              </button>
            )}
          </div>

          {optimizeLoading && (
            <div className="flex items-center gap-3 py-8 justify-center text-navy-400">
              <Loader2 size={20} className="animate-spin" />
              <span className="text-sm">Analyzing your listing...</span>
            </div>
          )}

          {optimizeData && (
            <div className="space-y-4">
              {/* Score Circle */}
              <div className="flex items-center gap-6">
                <div className="relative w-20 h-20">
                  <svg className="w-20 h-20 -rotate-90" viewBox="0 0 80 80">
                    <circle
                      cx="40"
                      cy="40"
                      r="34"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="6"
                      className="text-cream-200"
                    />
                    <circle
                      cx="40"
                      cy="40"
                      r="34"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="6"
                      strokeLinecap="round"
                      strokeDasharray={`${(optimizeData.score / optimizeData.maxScore) * 213.6} 213.6`}
                      className={
                        optimizeData.score >= 80
                          ? "text-emerald-500"
                          : optimizeData.score >= 50
                            ? "text-amber-500"
                            : "text-red-500"
                      }
                    />
                  </svg>
                  <div className="absolute inset-0 flex items-center justify-center">
                    <span className="text-lg font-bold text-navy-700">
                      {optimizeData.score}
                    </span>
                  </div>
                </div>
                <div>
                  <p className="font-semibold text-navy-700">
                    Listing Score: {optimizeData.score}/{optimizeData.maxScore}
                  </p>
                  <p className="text-sm text-navy-400 capitalize">
                    Position: {optimizeData.competitivePosition.replace(/_/g, " ")}
                  </p>
                  <p className="text-xs text-navy-300 mt-1">
                    {optimizeData.estimatedImpact}
                  </p>
                </div>
              </div>

              {/* Improvements */}
              <div className="space-y-2">
                {optimizeData.improvements.map((imp, i) => {
                  const priorityBadge =
                    imp.priority === "high"
                      ? "bg-red-100 text-red-700"
                      : imp.priority === "medium"
                        ? "bg-amber-100 text-amber-700"
                        : "bg-emerald-100 text-emerald-700";
                  return (
                    <div
                      key={i}
                      className="p-3 rounded-xl bg-cream-50 flex items-start gap-3"
                    >
                      <span
                        className={`text-xs font-semibold px-2 py-0.5 rounded-full shrink-0 mt-0.5 ${priorityBadge}`}
                      >
                        {imp.priority}
                      </span>
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-semibold text-navy-500">
                          {imp.category}
                        </p>
                        <p className="text-sm text-navy-600 mt-0.5">
                          {imp.suggestion}
                        </p>
                      </div>
                      {imp.action === "generate_description" && (
                        <button
                          type="button"
                          onClick={() => {
                            // Scroll to description section
                            document
                              .querySelector("textarea")
                              ?.scrollIntoView({ behavior: "smooth" });
                          }}
                          className="text-xs font-medium text-teal-600 hover:text-teal-700 whitespace-nowrap flex items-center gap-1"
                        >
                          Fix <ArrowUpRight size={12} />
                        </button>
                      )}
                      {imp.action === "add_photos" && (
                        <button
                          type="button"
                          onClick={() => {
                            document
                              .getElementById("photos-section")
                              ?.scrollIntoView({ behavior: "smooth" });
                          }}
                          className="text-xs font-medium text-teal-600 hover:text-teal-700 whitespace-nowrap flex items-center gap-1"
                        >
                          Fix <ArrowUpRight size={12} />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={fetchOptimization}
                disabled={optimizeLoading}
                className="text-xs font-medium text-navy-400 hover:text-teal-600 transition-colors"
              >
                Re-analyze
              </button>
            </div>
          )}

          {!optimizeData && !optimizeLoading && (
            <p className="text-sm text-navy-400">
              Get AI-powered suggestions to improve your listing and increase
              bookings.
            </p>
          )}
        </div>

        {/* AI Pricing Intelligence */}
        <div className="bg-white rounded-2xl p-6 shadow-[var(--shadow-card)]">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 bg-gradient-to-br from-gold-500 to-gold-600 rounded-lg flex items-center justify-center">
                <DollarSign size={16} className="text-white" />
              </div>
              <h2 className="font-bold text-navy-700">Pricing Intelligence</h2>
            </div>
            {!pricingData && (
              <button
                type="button"
                onClick={fetchPricing}
                disabled={pricingLoading}
                className="flex items-center gap-2 px-4 py-2 bg-gradient-to-r from-gold-700 to-gold-800 text-white text-sm font-semibold rounded-xl hover:opacity-90 disabled:opacity-50 transition-all"
              >
                {pricingLoading ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <DollarSign size={14} />
                )}
                Analyze Pricing
              </button>
            )}
          </div>

          {pricingLoading && (
            <div className="flex items-center gap-3 py-8 justify-center text-navy-400">
              <Loader2 size={20} className="animate-spin" />
              <span className="text-sm">Analyzing competitor pricing...</span>
            </div>
          )}

          {pricingData && (
            <div className="space-y-4">
              {/* Price comparison */}
              <div className="grid grid-cols-2 gap-4">
                <div className="p-4 bg-cream-50 rounded-xl text-center">
                  <p className="text-2xl font-bold text-navy-700">
                    ${pricingData.currentPrice.toFixed(0)}
                  </p>
                  <p className="text-xs text-navy-400 mt-1">Your Price</p>
                </div>
                <div className="p-4 bg-teal-50 rounded-xl text-center">
                  <p className="text-2xl font-bold text-teal-600">
                    ${pricingData.suggestedPrice.toFixed(0)}
                  </p>
                  <p className="text-xs text-teal-600 mt-1">Suggested Price</p>
                </div>
              </div>

              <p className="text-sm text-navy-600">{pricingData.reasoning}</p>

              {/* Competitor range bar */}
              <div>
                <p className="text-xs font-semibold text-navy-500 mb-2">
                  Competitor Range ({pricingData.competitorCount} listings)
                </p>
                <div className="relative h-3 bg-cream-100 rounded-full overflow-hidden">
                  <div
                    className="absolute h-full bg-gold-200 rounded-full"
                    style={{
                      left: "0%",
                      width: "100%",
                    }}
                  />
                  {/* Current price marker */}
                  {pricingData.competitorRange.high > pricingData.competitorRange.low && (
                    <div
                      className="absolute top-0 w-1 h-full bg-navy-700 rounded-full"
                      style={{
                        left: `${Math.min(
                          ((pricingData.currentPrice - pricingData.competitorRange.low) /
                            (pricingData.competitorRange.high - pricingData.competitorRange.low)) *
                            100,
                          100
                        )}%`,
                      }}
                      title={`Your price: $${pricingData.currentPrice}`}
                    />
                  )}
                </div>
                <div className="flex justify-between mt-1 text-xs text-navy-400">
                  <span>${pricingData.competitorRange.low.toFixed(0)}</span>
                  <span>Median: ${pricingData.competitorRange.median.toFixed(0)}</span>
                  <span>${pricingData.competitorRange.high.toFixed(0)}</span>
                </div>
              </div>

              {/* Seasonal tip */}
              <div className="p-3 bg-gold-50 rounded-xl">
                <p className="text-xs font-semibold text-gold-700 mb-0.5">
                  Seasonal Tip
                </p>
                <p className="text-sm text-navy-600">{pricingData.seasonalTip}</p>
              </div>

              {/* Insights */}
              <div className="space-y-1.5">
                {pricingData.insights.map((insight, i) => (
                  <p key={i} className="text-xs text-navy-500 flex items-start gap-2">
                    <span className="text-gold-700 mt-0.5 shrink-0">*</span>
                    {insight}
                  </p>
                ))}
              </div>

              <button
                type="button"
                onClick={fetchPricing}
                disabled={pricingLoading}
                className="text-xs font-medium text-navy-400 hover:text-gold-600 transition-colors"
              >
                Re-analyze
              </button>
            </div>
          )}

          {!pricingData && !pricingLoading && (
            <p className="text-sm text-navy-400">
              See how your pricing compares to similar listings and get AI
              recommendations.
            </p>
          )}
        </div>

        {/* Location */}
        <div className="bg-white rounded-2xl p-6 shadow-[var(--shadow-card)]">
          <h2 className="font-bold text-navy-700 mb-4">Location</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="edit-address" className="block text-sm font-medium text-navy-600 mb-1.5">Address</label>
              <input
                id="edit-address"
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="w-full px-4 py-3 rounded-xl bg-cream-50 text-navy-700 outline-none focus:ring-2 focus:ring-gold-500/50"
              />
            </div>
            <div>
              <label htmlFor="edit-parish" className="block text-sm font-medium text-navy-600 mb-1.5">Parish / Area</label>
              <input
                id="edit-parish"
                type="text"
                value={parish}
                onChange={(e) => setParish(e.target.value)}
                className="w-full px-4 py-3 rounded-xl bg-cream-50 text-navy-700 outline-none focus:ring-2 focus:ring-gold-500/50"
              />
            </div>
          </div>
        </div>

        {/* Pricing */}
        <div className="bg-white rounded-2xl p-6 shadow-[var(--shadow-card)]">
          <h2 className="font-bold text-navy-700 mb-4">Pricing</h2>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label htmlFor="edit-price" className="block text-sm font-medium text-navy-600 mb-1.5">Price ({currency})</label>
              <div className="relative">
                <input
                  id="edit-price"
                  ref={priceInput}
                  type="number"
                  step="0.01"
                  inputMode="decimal"
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  className="w-full scroll-mt-32 px-4 py-3 rounded-xl bg-cream-50 text-navy-700 outline-none focus:ring-2 focus:ring-gold-500/50"
                />
              </div>
            </div>
            <div>
              <label htmlFor="edit-priceUnit" className="block text-sm font-medium text-navy-600 mb-1.5">Per</label>
              <select
                id="edit-priceUnit"
                value={priceUnit}
                onChange={(e) => setPriceUnit(e.target.value)}
                className="w-full px-4 py-3 rounded-xl bg-cream-50 text-navy-700 outline-none focus:ring-2 focus:ring-gold-500/50 appearance-none"
              >
                <option value="">Select...</option>
                {BOOKABLE_PRICE_UNITS.map(unit => <option key={unit} value={unit}>{priceUnitLabel(unit)}</option>)}
                {priceUnit && !isBookablePriceUnit(priceUnit) && <option value={priceUnit}>{priceUnitLabel(priceUnit)} (cannot be booked: choose another)</option>}
              </select>
            </div>
          </div>
          {listing.status !== "draft" && (rateConflict || (
            <div className="mt-4 text-sm text-navy-600">
              {priceChanged && status !== "draft" ? <>
                <p>This saves all your listing changes. Check the saved price and calendar rates before confirming separately.</p>
                <button type="submit" disabled={saving}
                  className="mt-2 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-teal-600 px-4 py-3 font-semibold text-white hover:bg-teal-700 disabled:opacity-60 sm:w-auto">
                  {saving && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
                  Save changes and review prices
                </button>
                {error && <p className="mt-2 text-red-700">{error}</p>}
              </> : <a className="inline-flex min-h-11 items-center font-semibold text-teal-700 underline" href="#confirm-prices">Back to saved prices</a>}
            </div>
          ))}
          {price && (
            <div className="mt-4 p-4 bg-cream-50 rounded-xl text-sm">
              <div className="flex justify-between">
                <span className="text-navy-400">Your price</span>
                <span className="text-navy-700 font-medium">{unitPrefix}{parseFloat(price || "0").toFixed(2)}</span>
              </div>
              <div className="flex justify-between mt-1">
                <span className="text-navy-400">VakayGo commission ({((CATEGORY_RATES[listing?.type || "tour"]?.operatorFee || 0.05) * 100).toFixed(0)}%)</span>
                <span className="text-navy-700">-{unitPrefix}{(parseFloat(price || "0") * (CATEGORY_RATES[listing?.type || "tour"]?.operatorFee || 0.05)).toFixed(2)}</span>
              </div>
              <div className="flex justify-between mt-1 pt-2 border-t border-cream-200 font-semibold">
                <span className="text-navy-700">You earn</span>
                <span className="text-teal-600">{unitPrefix}{(parseFloat(price || "0") * (1 - (CATEGORY_RATES[listing?.type || "tour"]?.operatorFee || 0.05))).toFixed(2)}</span>
              </div>
            </div>
          )}
        </div>

        {/* Cancellation Policy */}
        <div className="bg-white rounded-2xl p-6 shadow-[var(--shadow-card)]">
          <h2 className="font-bold text-navy-700 mb-4">Cancellation Policy</h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              { value: "flexible", label: "Flexible", desc: CANCELLATION_POLICIES.flexible.summary },
              { value: "moderate", label: "Moderate", desc: CANCELLATION_POLICIES.moderate.summary },
              { value: "strict", label: "Strict", desc: CANCELLATION_POLICIES.strict.summary },
              { value: "non_refundable", label: "Non-Refundable", desc: CANCELLATION_POLICIES.non_refundable.summary },
            ].map((p) => (
              <button
                key={p.value}
                type="button"
                onClick={() => setCancellationPolicy(p.value)}
                className={`p-3 rounded-xl text-left transition-all border-2 ${
                  cancellationPolicy === p.value
                    ? "border-gold-500 bg-gold-50"
                    : "border-cream-200 hover:border-cream-300"
                }`}
              >
                <p className="text-sm font-semibold text-navy-700">{p.label}</p>
                <p className="text-xs text-navy-400 mt-0.5">{p.desc}</p>
              </button>
            ))}
          </div>
        </div>

        {/* Booking Rules */}
        <div className="bg-white rounded-2xl p-6 shadow-[var(--shadow-card)]">
          <h2 className="font-bold text-navy-700 mb-4">Booking Rules</h2>
          <div className="grid grid-cols-2 gap-4">
            {listing?.type === "stay" && (
              <>
                <div>
                  <label htmlFor="edit-minStay" className="block text-sm font-medium text-navy-600 mb-1.5">Min. Nights</label>
                  <input
                id="edit-minStay"
                    type="number"
                    min="0"
                    value={minStay}
                    onChange={(e) => setMinStay(e.target.value)}
                    className="w-full px-4 py-3 rounded-xl bg-cream-50 text-navy-700 outline-none focus:ring-2 focus:ring-gold-500/50"
                    placeholder="No minimum"
                  />
                </div>
                <div>
                  <label htmlFor="edit-maxStay" className="block text-sm font-medium text-navy-600 mb-1.5">Max. Nights</label>
                  <input
                id="edit-maxStay"
                    type="number"
                    min="0"
                    value={maxStay}
                    onChange={(e) => setMaxStay(e.target.value)}
                    className="w-full px-4 py-3 rounded-xl bg-cream-50 text-navy-700 outline-none focus:ring-2 focus:ring-gold-500/50"
                    placeholder="No maximum"
                  />
                </div>
              </>
            )}
            <div>
              <label htmlFor="edit-advanceNotice" className="block text-sm font-medium text-navy-600 mb-1.5">Advance Notice (hours)</label>
              <input
                id="edit-advanceNotice"
                type="number"
                min="0"
                value={advanceNotice}
                onChange={(e) => setAdvanceNotice(e.target.value)}
                className="w-full px-4 py-3 rounded-xl bg-cream-50 text-navy-700 outline-none focus:ring-2 focus:ring-gold-500/50"
                placeholder="No requirement"
              />
            </div>
            <div>
              <label htmlFor="edit-maxGuests" className="block text-sm font-medium text-navy-600 mb-1.5">Max. Guests</label>
              <input
                id="edit-maxGuests"
                type="number"
                min="1"
                value={maxGuests}
                onChange={(e) => setMaxGuests(e.target.value)}
                className="w-full px-4 py-3 rounded-xl bg-cream-50 text-navy-700 outline-none focus:ring-2 focus:ring-gold-500/50"
                placeholder="e.g. 8"
                aria-describedby="edit-maxGuests-help"
              />
              <p id="edit-maxGuests-help" className="mt-1 text-xs text-navy-400">Needed before travelers can book.</p>
            </div>
          </div>
        </div>

        {/* What's Included / Excluded (tour types) */}
        {["tour", "excursion", "vip", "guide"].includes(listing?.type || "") && (
          <div className="bg-white rounded-2xl p-6 shadow-[var(--shadow-card)]">
            <h2 className="font-bold text-navy-700 mb-4">What&apos;s Included / Excluded</h2>

            {/* Included */}
            <div className="mb-6">
              <label htmlFor="edit-newIncluded" className="block text-sm font-semibold text-navy-600 mb-2">Included</label>
              <div className="flex flex-wrap gap-2 mb-3">
                {includedItems.map((item, i) => (
                  <span key={i} className="inline-flex items-center gap-1.5 bg-teal-50 text-teal-700 text-sm px-3 py-1.5 rounded-full">
                    {item}
                    <button
                      type="button"
                      aria-label={`Remove included item: ${item}`}
                      onClick={() => setIncludedItems(includedItems.filter((_, idx) => idx !== i))}
                      className="text-teal-400 hover:text-teal-600"
                    >
                      &times;
                    </button>
                  </span>
                ))}
              </div>
              <div className="flex gap-2">
                <input
                id="edit-newIncluded"
                  type="text"
                  value={newIncluded}
                  onChange={(e) => setNewIncluded(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      if (newIncluded.trim()) {
                        setIncludedItems([...includedItems, newIncluded.trim()]);
                        setNewIncluded("");
                      }
                    }
                  }}
                  className="flex-1 px-4 py-2.5 rounded-xl bg-cream-50 text-navy-700 outline-none focus:ring-2 focus:ring-gold-500/50 text-sm"
                  placeholder="e.g. Hotel pickup, Lunch, Equipment"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (newIncluded.trim()) {
                      setIncludedItems([...includedItems, newIncluded.trim()]);
                      setNewIncluded("");
                    }
                  }}
                  className="px-4 py-2.5 bg-teal-500 text-white rounded-xl text-sm font-semibold hover:bg-teal-600 transition-colors"
                >
                  Add
                </button>
              </div>
            </div>

            {/* Excluded */}
            <div className="mb-6">
              <label htmlFor="edit-newExcluded" className="block text-sm font-semibold text-navy-600 mb-2">Not Included</label>
              <div className="flex flex-wrap gap-2 mb-3">
                {excludedItems.map((item, i) => (
                  <span key={i} className="inline-flex items-center gap-1.5 bg-red-50 text-red-700 text-sm px-3 py-1.5 rounded-full">
                    {item}
                    <button
                      type="button"
                      aria-label={`Remove excluded item: ${item}`}
                      onClick={() => setExcludedItems(excludedItems.filter((_, idx) => idx !== i))}
                      className="text-red-400 hover:text-red-600"
                    >
                      &times;
                    </button>
                  </span>
                ))}
              </div>
              <div className="flex gap-2">
                <input
                id="edit-newExcluded"
                  type="text"
                  value={newExcluded}
                  onChange={(e) => setNewExcluded(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      if (newExcluded.trim()) {
                        setExcludedItems([...excludedItems, newExcluded.trim()]);
                        setNewExcluded("");
                      }
                    }
                  }}
                  className="flex-1 px-4 py-2.5 rounded-xl bg-cream-50 text-navy-700 outline-none focus:ring-2 focus:ring-gold-500/50 text-sm"
                  placeholder="e.g. Gratuities, Alcoholic beverages"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (newExcluded.trim()) {
                      setExcludedItems([...excludedItems, newExcluded.trim()]);
                      setNewExcluded("");
                    }
                  }}
                  className="px-4 py-2.5 bg-red-400 text-white rounded-xl text-sm font-semibold hover:bg-red-500 transition-colors"
                >
                  Add
                </button>
              </div>
            </div>

            {/* Meeting Point */}
            <div>
              <label htmlFor="edit-meetingPoint" className="block text-sm font-semibold text-navy-600 mb-2">Meeting Point</label>
              <input
                id="edit-meetingPoint"
                type="text"
                value={meetingPoint}
                onChange={(e) => setMeetingPoint(e.target.value)}
                className="w-full px-4 py-3 rounded-xl bg-cream-50 text-navy-700 outline-none focus:ring-2 focus:ring-gold-500/50"
                placeholder="e.g. St. George's Cruise Port, Grenada"
              />
            </div>
          </div>
        )}

        {listing.status !== "draft" && <p className="text-sm text-navy-600">
          {priceChanged ? "Save your changes first, then confirm the new prices." : <a href="#confirm-prices" className="font-semibold text-teal-700 underline">Review and confirm saved prices</a>}
        </p>}
        {/* Save */}
        <div className="flex items-center justify-between">
          <button
            type="button"
            className="text-red-500 hover:text-red-600 text-sm font-medium flex items-center gap-1"
          >
            <Trash2 size={14} />
            Delete Listing
          </button>
          <div className="flex items-center gap-4">
            {saved && (() => {
              const missing = bookingFieldGaps({ price, unit: priceUnit, maxGuests, policy: cancellationPolicy });
              return missing.length
                ? <span role="status" data-testid="booking-gaps" className="max-w-xs text-right text-sm font-medium text-gold-800">Saved. Before travelers can book, add: {missing.join(", ")}.</span>
                : <span role="status" className="text-sm text-teal-600 font-medium">Saved!</span>;
            })()}
            <button
              type="submit"
              disabled={saving || outdated}
              className="bg-gold-700 hover:bg-gold-800 disabled:opacity-60 text-white px-6 py-3 rounded-xl font-semibold transition-colors flex items-center gap-2"
            >
              {saving ? <Loader2 size={18} className="animate-spin" /> : <Save size={18} />}
              Save Changes
            </button>
          </div>
        </div>
        </fieldset>
      </form>
    </div>
  );
}
