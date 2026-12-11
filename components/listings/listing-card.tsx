"use client";

import Link from "next/link";
import { Star, MapPin, Loader2 } from "lucide-react";
import { useSaved } from "@/lib/use-saved";
import { useCurrency } from "@/lib/currency";
import { getImageUrl } from "@/lib/image-utils";
import { cleanLocationLabel } from "@/lib/listing-seo";
import { ImageWithFallback } from "@/components/shared/image-fallback";
import { getIslandFlag } from "@/lib/island-flags";
import { SuperhostBadge } from "@/components/shared/superhost-badge";

type ListingCardProps = {
  id: string;
  title: string;
  slug: string;
  type: string;
  priceAmount: string | null;
  priceCurrency?: string | null;
  priceUnit: string | null;
  avgRating: string | null;
  reviewCount: number | null;
  parish: string | null;
  islandSlug: string;
  islandName: string;
  image: string | null;
  isFeatured: boolean | null;
  operatorSuperhost?: boolean;
  bookingEligible?: boolean;
  /** "google" when the rating/count is imported from Google Places (every unclaimed listing). */
  reviewSource?: "google" | "vakaygo";
  showSaveButton?: boolean;
  /** Opt in only for cards expected above the fold; other images stay lazy. */
  priority?: boolean;
};

const typeConfig: Record<string, { color: string; bg: string }> = {
  stay: { color: "text-gold-800", bg: "bg-gold-50" },
  tour: { color: "text-teal-800", bg: "bg-teal-50" },
  excursion: { color: "text-teal-800", bg: "bg-teal-50" },
  dining: { color: "text-gold-800", bg: "bg-gold-50" },
  event: { color: "text-teal-800", bg: "bg-teal-50" },
  transport: { color: "text-navy-700", bg: "bg-navy-50" },
  transfer: { color: "text-navy-700", bg: "bg-navy-50" },
  vip: { color: "text-gold-800", bg: "bg-gold-50" },
  guide: { color: "text-gold-800", bg: "bg-gold-50" },
  spa: { color: "text-pink-800", bg: "bg-pink-50" },
};

const typeLabels: Record<string, string> = {
  stay: "Stay",
  tour: "Tour",
  excursion: "Excursion",
  dining: "Dining",
  event: "Event",
  transport: "Transport",
  transfer: "Transfer",
  vip: "VIP",
  guide: "Guide",
  spa: "Spa & Wellness",
};


export function ListingCard(props: ListingCardProps) {
  const config = typeConfig[props.type] || typeConfig.tour;
  const rating = props.avgRating ? parseFloat(props.avgRating) : 0;
  const { isSaved, toggle, pendingIds, loading: savedLoading } = useSaved();
  const { format } = useCurrency();
  const saved = isSaved(props.id);
  // Cards render at ~300-400 px wide; request 400 maxwidth from Google
  // Places so retina devices get ~2x without shipping 800 px hero JPGs.
  const imageUrl = getImageUrl(props.image, { width: 400 });

  return (
    <Link
      href={`/${props.islandSlug}/${props.slug}`}
      className="group bg-white rounded-2xl overflow-hidden shadow-[var(--shadow-card)] hover:shadow-[var(--shadow-card-hover)] transition-all duration-300 hover:-translate-y-1"
    >
      {/* Image */}
      <div className="relative h-48 overflow-hidden">
        <ImageWithFallback
          src={imageUrl}
          type={props.type}
          alt={props.title}
          priority={props.priority}
          className="absolute inset-0 transition-transform duration-500 group-hover:scale-110"
        />

        {/* Type badge */}
        <div className="absolute top-3 left-3">
          <span className={`${config.bg} ${config.color} text-xs font-semibold px-2.5 py-1 rounded-full backdrop-blur-sm`}>
            {typeLabels[props.type] || props.type}
          </span>
        </div>

        {/* Featured badge */}
        {props.isFeatured && (
          <div className="absolute top-3 right-3">
            <span className="bg-gold-700 text-white text-xs font-semibold px-2.5 py-1 rounded-full">
              Featured
            </span>
          </div>
        )}

        {/* Save button */}
        {props.showSaveButton !== false && <button
          aria-label={saved ? "Unsave listing" : "Save listing"}
          aria-busy={pendingIds.has(props.id)}
          disabled={savedLoading || pendingIds.size > 0}
          onClick={(e) => { e.preventDefault(); e.stopPropagation(); toggle(props.id); }}
          className="absolute bottom-3 right-3 w-10 h-10 bg-white/80 backdrop-blur-sm rounded-full flex items-center justify-center hover:bg-white transition-colors disabled:cursor-wait disabled:opacity-60"
        >
          {pendingIds.has(props.id) ? <Loader2 size={14} className="animate-spin text-navy-600" /> : <svg width="14" height="14" viewBox="0 0 24 24" fill={saved ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" className={saved ? "text-red-500" : "text-navy-600"}>
            <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
          </svg>}
        </button>}
      </div>

      {/* Content */}
      <div className="p-4">
        <div className="flex items-center justify-between mb-1">
          <p className="text-xs text-navy-400 flex items-center gap-1 truncate">
            <MapPin size={10} className="shrink-0" />
            {(() => {
              const clean = cleanLocationLabel(props.parish, props.islandName);
              const suffix = `, ${props.islandName.trim()}`;
              const prefix = clean.endsWith(suffix) ? clean.slice(0, -suffix.length) : null;
              return (
                <>
                  {prefix ? `${prefix}, ` : ""}<span aria-hidden="true" className="flag-emoji">{getIslandFlag(props.islandSlug)} </span>{props.islandName}
                </>
              );
            })()}
          </p>
          {rating > 0 && (
            <div
              className="flex items-center gap-1 shrink-0 ml-2"
              title={
                props.reviewCount && props.reviewCount > 0
                  ? `${rating.toFixed(1)} from ${props.reviewCount} ${props.reviewSource === "google" ? "Google reviews" : "reviews"}`
                  : undefined
              }
            >
              <Star size={12} className="text-gold-700 fill-gold-500" />
              <span className="text-xs font-semibold text-navy-700">
                {rating.toFixed(1)}
              </span>
              {props.reviewCount && props.reviewCount > 0 && (
                <span className="text-xs text-navy-300">
                  ({props.reviewCount}{props.reviewSource === "google" ? " Google" : ""})
                </span>
              )}
            </div>
          )}
        </div>
        <div className="flex items-center gap-2">
          <h2 className="font-semibold text-navy-700 leading-snug line-clamp-2 group-hover:text-gold-600 transition-colors flex-1">
            {props.title}
          </h2>
          {props.operatorSuperhost && <SuperhostBadge variant="card" />}
        </div>
        {props.bookingEligible !== true && <p className="mt-2 text-xs text-navy-400">Information only · Online booking unavailable</p>}
        {props.bookingEligible === true && props.priceAmount && parseFloat(props.priceAmount) > 0 && (
          <p className="mt-2">
            <span className="font-bold text-navy-700">
              {format(parseFloat(props.priceAmount), props.priceCurrency || "USD")}
            </span>
            <span className="text-navy-400 text-sm"> / {props.priceUnit}</span>
          </p>
        )}
      </div>
    </Link>
  );
}
