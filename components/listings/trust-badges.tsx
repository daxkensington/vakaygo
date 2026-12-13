"use client";

import { Shield, Clock, Star, Zap, Award, TrendingUp } from "lucide-react";

type TrustBadgesProps = {
  isInstantBook?: boolean | null;
  bookingEligible?: boolean;
  avgRating?: string | null;
  reviewCount?: number | null;
  isFeatured?: boolean | null;
  type?: string;
  /** No business has verified ownership of this listing: it is public
   *  data, nothing can be cancelled, and the rating is Google's. */
  unclaimed?: boolean;
  /** An approved claim verified who runs this business. */
  claimVerified?: boolean;
  /** Imported listings carry Google's rating, claimed or not. */
  ratingSource?: "google" | "vakaygo";
  /** Listing cancellation policy (free cancellation badge omitted for non_refundable/strict). */
  cancellationPolicy?: string | null;
};

export function TrustBadges({ isInstantBook, bookingEligible = false, avgRating, reviewCount, isFeatured, unclaimed = false, claimVerified = false, ratingSource = "vakaygo", cancellationPolicy }: TrustBadgesProps) {
  const rating = avgRating ? parseFloat(avgRating) : 0;
  const badges: { icon: typeof Shield; label: string; color: string }[] = [];

  if (unclaimed) {
    if (rating >= 4.5 && (reviewCount || 0) >= 10) {
      badges.push({ icon: Star, label: `${rating.toFixed(1)} on Google`, color: "bg-gold-50 text-gold-700" });
    }
    badges.push({ icon: Shield, label: "Listed from public data", color: "bg-cream-200 text-navy-600" });
    return (
      <div className="flex flex-wrap gap-2">
        {badges.map((badge) => (
          <span key={badge.label} className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold ${badge.color}`}>
            <badge.icon size={12} />
            {badge.label}
          </span>
        ))}
      </div>
    );
  }

  // Booking promises require current eligibility and a policy that actually allows free cancellation.
  const hasFreeCancellation = cancellationPolicy !== "non_refundable" && cancellationPolicy !== "strict";
  if (bookingEligible && hasFreeCancellation) badges.push({
    icon: Clock,
    label: "Free cancellation",
    color: "bg-teal-50 text-teal-700",
  });

  // Instant book
  if (bookingEligible === true && isInstantBook) {
    badges.push({
      icon: Zap,
      label: "Instant book",
      color: "bg-gold-50 text-gold-700",
    });
  }

  // A Google rating is named as one; "Top rated" is reserved for VakayGo reviews.
  if (ratingSource === "google") {
    if (rating >= 4.5 && (reviewCount || 0) >= 10) {
      badges.push({ icon: Star, label: `${rating.toFixed(1)} on Google`, color: "bg-gold-50 text-gold-700" });
    }
  } else if (rating >= 4.8 && (reviewCount || 0) >= 10) {
    badges.push({
      icon: Award,
      label: "Top rated",
      color: "bg-gold-50 text-gold-700",
    });
  } else if (rating >= 4.5 && (reviewCount || 0) >= 5) {
    badges.push({
      icon: Star,
      label: "Highly rated",
      color: "bg-gold-50 text-gold-700",
    });
  }

  // Featured
  if (isFeatured) {
    badges.push({
      icon: TrendingUp,
      label: "Featured",
      color: "bg-teal-50 text-teal-700",
    });
  }

  // Claim/onboarding evidence is required before presenting verification.
  if (bookingEligible) badges.push({
    icon: Shield,
    label: "Verified operator",
    color: "bg-cream-200 text-navy-600",
  });
  else if (claimVerified) badges.push({
    icon: Shield,
    label: "Ownership verified",
    color: "bg-teal-50 text-teal-700",
  });

  return (
    <div className="flex flex-wrap gap-2">
      {badges.map((badge) => (
        <span
          key={badge.label}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold ${badge.color}`}
        >
          <badge.icon size={12} />
          {badge.label}
        </span>
      ))}
    </div>
  );
}
