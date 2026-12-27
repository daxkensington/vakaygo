"use client";

import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { claimStartHref } from "@/lib/claim-return";
import { useParams } from "next/navigation";
import Link from "next/link";
import { Header } from "@/components/layout/header";
import { Footer } from "@/components/layout/footer";
import { useCurrentBookingEligibility } from "@/components/listings/booking-eligibility";
import { ListingInterest } from "@/components/listings/listing-interest";
import { ListingInquiry } from "@/components/listings/listing-inquiry";
import { PhoneActionBar } from "@/components/listings/phone-action-bar";
import { BookingWidget } from "@/components/listings/booking-widget";
import { DiningReservation } from "@/components/listings/dining-reservation";
import { TransferBooking } from "@/components/listings/transfer-booking";
import { ContactInfo } from "@/components/listings/contact-info";
import { ReviewSection } from "@/components/listings/review-section";
import { ShareButton } from "@/components/listings/share-button";
import { PhotoGallery } from "@/components/listings/photo-gallery";
import { TrustBadges } from "@/components/listings/trust-badges";
import { ContactOperator } from "@/components/listings/contact-operator";
import { CancellationPolicy } from "@/components/listings/cancellation-policy";
import { WhatsIncluded } from "@/components/listings/whats-included";
import { TourItinerary } from "@/components/listings/tour-itinerary";
import { LazyMeetingPointMap as MeetingPointMap } from "@/components/listings/lazy-meeting-point-map";
import { LikelySellOutBadge } from "@/components/listings/likely-sell-out-badge";
import { DiningMenu } from "@/components/listings/dining-menu";
import { SuperhostBadge } from "@/components/shared/superhost-badge";
import { ImageWithFallback } from "@/components/shared/image-fallback";
import { Breadcrumbs } from "@/components/ui/breadcrumbs";
import { useSaved } from "@/lib/use-saved";
import { addRecentlyViewed } from "@/lib/recently-viewed";
import { getImageUrl } from "@/lib/image-utils";
import { getIslandFlag } from "@/lib/island-flags";
import { Flag } from "@/components/shared/flag";
import { analytics } from "@/lib/analytics";
import { useCurrency } from "@/lib/currency";
import { useListingViewBeacon } from "@/components/listings/use-listing-view-beacon";
import { displayedGuestCapacity } from "@/lib/listing-capacity";
import { displayedHeadline, isNaturalPublicPlace, isPublicAttraction, ratingCountLabel } from "@/lib/listing-display";
import { cleanLocationLabel } from "@/lib/listing-seo";
import {
  Star,
  MapPin,
  Clock,
  Users as UsersIcon,
  Check,
  Shield,
  Loader2,
  Heart,
  Zap,
  Sparkles,
  Compass,
} from "lucide-react";

export type ListingDetail = {
  id: string;
  title: string;
  slug: string;
  type: string;
  headline: string | null;
  description: string | null;
  address: string | null;
  latitude?: string | null;
  longitude?: string | null;
  parish: string | null;
  priceAmount: string | null;
  priceCurrency: string | null;
  priceUnit: string | null;
  avgRating: string | null;
  reviewCount: number | null;
  isFeatured: boolean | null;
  isInstantBook: boolean | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  typeData: Record<string, any> | null;
  islandSlug: string;
  islandName: string;
  claimVerified?: boolean;
  bookingEligible?: boolean;
  bookingEligibilityReason?: string;
  operatorName: string | null;
  operatorAvatar: string | null;
  operatorId: string;
  operatorSuperhost?: boolean;
  meetingPointLat: string | null;
  meetingPointLng: string | null;
  meetingPointNote: string | null;
  cancellationPolicy: string | null;
  minStay: number | null;
  maxStay: number | null;
  advanceNotice: number | null;
  maxGuests: number | null;
  images: { id: string; url: string; alt: string | null; type?: string | null }[];
};

type RelatedGuide = {
  id: string;
  slug: string;
  title: string;
  excerpt: string | null;
  coverImage: string | null;
  category: string;
};

export type SimilarListing = {
  priceCurrency?: string | null;
  id: string;
  title: string;
  slug: string;
  type: string;
  priceAmount: string | null;
  priceUnit: string | null;
  avgRating: string | null;
  reviewCount: number | null;
  /** Whose rating this is; imported listings carry Google's. */
  reviewSource?: "google" | "vakaygo";
  parish: string | null;
  latitude?: string | null;
  longitude?: string | null;
  bookingEligible?: boolean;
  islandSlug: string;
  image: string | null;
};

const typeLabels: Record<string, string> = {
  stay: "Stay",
  excursion: "Excursion",
  tour: "Tour",
  dining: "Restaurant",
  event: "Event",
  transfer: "Airport Transfer",
  transport: "Transport",
  vip: "VIP Service",
  guide: "Local Guide",
  spa: "Spa & Wellness",
};

export function ListingDetailClient({
  initialListing,
  initialSimilar,
}: {
  initialListing: ListingDetail | null;
  initialSimilar: SimilarListing[];
}) {
  const params = useParams();
  const { user } = useAuth();
  const { format: formatCurrency } = useCurrency();
  const [listing, setListing] = useState<ListingDetail | null>(initialListing);
  const bookingState = useCurrentBookingEligibility(listing?.id);
  const bookingEligible = bookingState.eligible === true;
  const priceRequest = listing?.claimVerified === true && !bookingEligible && (
    bookingState.reason === "price_unconfirmed" ||
    (bookingState.reason === "checking" && listing.bookingEligibilityReason === "price_unconfirmed")
  );
  // During SSR and initial live-eligibility fetch, avoid flashing "Bookings unavailable"
  // for a listing the server already confirmed as bookable (payment controls stay gated on live check).
  const displayBookingEligible = bookingEligible || (bookingState.reason === "checking" && listing?.bookingEligible === true);
  const [similar, setSimilar] = useState<SimilarListing[]>(initialSimilar);
  const [relatedGuides, setRelatedGuides] = useState<RelatedGuide[]>([]);
  const [loading, setLoading] = useState(!initialListing);
  const { isSaved, toggle } = useSaved();

  useEffect(() => {
    // The server component already fetched the listing — only fetch
    // client-side on soft navigations where no initial data was passed.
    if (initialListing) return;
    async function fetchListing() {
      try {
        const res = await fetch(`/api/listings/${params.slug}`);
        if (!res.ok) throw new Error("Not found");
        const data = await res.json();
        setListing(data.listing);
        setSimilar(data.similar || []);
      } catch {
        setListing(null);
      } finally {
        setLoading(false);
      }
    }
    if (params.slug) fetchListing();
  }, [params.slug, initialListing]);

  // Fetch related guides by island
  useEffect(() => {
    if (!listing) return;
    fetch(`/api/blog?island=${listing.islandSlug}&limit=3`)
      .then((res) => (res.ok ? res.json() : { posts: [] }))
      .then((data) => setRelatedGuides(data.posts || []))
      .catch(() => {});
  }, [listing]);

  // Count the view once a person is actually looking at the page.
  useListingViewBeacon(
    typeof params.slug === "string" ? params.slug : undefined,
    typeof params.island === "string" ? params.island : undefined,
  );

  // Track recently viewed in localStorage
  useEffect(() => {
    if (!listing) return;
    analytics.viewListing(listing.title, listing.type);
    addRecentlyViewed({
      id: listing.id,
      title: listing.title,
      slug: listing.slug,
      type: listing.type,
      priceAmount: listing.priceAmount,
      priceUnit: listing.priceUnit,
      islandSlug: listing.islandSlug,
      image: listing.images.length > 0 ? listing.images[0].url : null,
    });
  }, [listing]);

  if (loading) {
    return (
      <>
        <Header />
        <div className="min-h-screen flex items-center justify-center bg-cream-50">
          <Loader2 size={40} className="animate-spin text-gold-700" />
        </div>
      </>
    );
  }

  if (!listing) {
    return (
      <>
        <Header />
        <div className="min-h-screen flex flex-col items-center justify-center bg-cream-50 px-6">
          <h1 className="text-2xl font-bold text-navy-700">Listing not found</h1>
          <p className="text-navy-400 mt-2">This experience may no longer be available.</p>
          <Link href="/explore" className="mt-6 bg-gold-700 text-white px-6 py-3 rounded-xl font-semibold">
            Back to Explore
          </Link>
        </div>
      </>
    );
  }

  const td = listing.typeData || {};
  const amenities = Array.isArray(td.amenities)
    ? td.amenities.filter((item: unknown): item is string => typeof item === "string")
    : [];
  const includes = Array.isArray(td.includes)
    ? td.includes.filter((item: unknown): item is string => typeof item === "string")
    : [];
  const languages = Array.isArray(td.languages)
    ? td.languages.filter((item: unknown): item is string => typeof item === "string")
    : [];
  // Imported listings carry a type-default capacity nobody stated; only a verified business's is shown.
  const guestCapacity = displayedGuestCapacity(listing.claimVerified, listing.maxGuests, td.maxGuests);
  // Imported headlines are a category label ("Tours & activities in Grenada"), not the business's words.
  const headline = displayedHeadline(listing.headline, listing.title);
  const publicPlace = !listing.claimVerified && isNaturalPublicPlace(td);
  const publicAttraction = !listing.claimVerified && isPublicAttraction(td);
  const images = listing.images.length > 0
    ? listing.images.map((img: { id: string; url: string; alt: string | null; type?: string | null }) => ({
        id: img.id,
        url: img.url,
        alt: img.alt,
        type: img.type ?? undefined,
      }))
    : [{ id: "placeholder", url: "", alt: listing.title as string | null }];
  const mapPair =
    listing.meetingPointLat && listing.meetingPointLng
      ? {
          lat: listing.meetingPointLat,
          lng: listing.meetingPointLng,
          title: "Meeting Point",
        }
      : listing.latitude && listing.longitude
        ? {
            lat: listing.latitude,
            lng: listing.longitude,
            title: "Location",
          }
        : null;
  const mapLat = mapPair ? parseFloat(mapPair.lat) : Number.NaN;
  const mapLng = mapPair ? parseFloat(mapPair.lng) : Number.NaN;
  const showMap =
    mapPair !== null && Number.isFinite(mapLat) && Number.isFinite(mapLng);

  // Re-read confirmed rates after an edit, even when this page came from ISR.
  const pricedListing = bookingState.price ? {
    ...listing, priceAmount: bookingState.price.amount, priceCurrency: bookingState.price.currency, priceUnit: bookingState.price.unit,
  } : listing;
  const price = pricedListing.priceAmount ? parseFloat(pricedListing.priceAmount) : 0;
  const phoneAction = bookingEligible
    ? {
        targetId: "booking",
        label: listing.type === "dining" ? "Reserve a table" : "Check dates",
        note: price > 0
          ? `From ${formatCurrency(price, pricedListing.priceCurrency || "USD")}${pricedListing.priceUnit ? ` / ${pricedListing.priceUnit}` : ""}`
          : "Request a date",
      }
    : displayBookingEligible || publicAttraction
      ? null
      : !listing.claimVerified
        ? { targetId: "listing-inquiry-mobile", label: "Ask availability", note: "No account needed" }
        : listing.operatorId
          ? { targetId: "contact-operator", label: priceRequest ? "Ask for a price" : "Message", note: priceRequest ? "Price on request" : "Ask this business a question" }
          : null;

  return (
    <>
      <Header />
      {phoneAction && <PhoneActionBar key={phoneAction.targetId} {...phoneAction} listingId={listing.id} />}
      <main className="pt-20 bg-cream-50 min-h-screen">
        {/* Breadcrumb */}
        <div className="mx-auto max-w-7xl px-6 py-4">
          <Breadcrumbs
            items={[
              { label: "Home", href: "/" },
              { label: listing.islandName, href: `/${listing.islandSlug}` },
              { label: listing.title },
            ]}
          />
        </div>

        {/* Image Gallery */}
        <PhotoGallery photos={images} title={listing.title} type={listing.type} />

        <div className="mx-auto max-w-7xl px-6 pb-20">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-10">
            {/* Left Content */}
            <div className="lg:col-span-2">
              {/* Header */}
              <div className="flex items-start justify-between">
                <div>
                  <div className="flex items-center gap-3 mb-3">
                    <span className="bg-gold-700 text-white text-xs font-semibold px-3 py-1 rounded-full">
                      {typeLabels[listing.type] || listing.type}
                    </span>
                    {bookingEligible && listing.isInstantBook && (
                      <span className="flex items-center gap-1 bg-teal-50 text-teal-600 text-xs font-semibold px-3 py-1 rounded-full">
                        <Zap size={12} /> Instant Book
                      </span>
                    )}
                  </div>
                  <h1
                    className="text-3xl md:text-4xl font-bold text-navy-700 leading-tight"
                    style={{ fontFamily: "var(--font-display)" }}
                  >
                    {listing.title}
                  </h1>
                  <div className="flex flex-wrap items-center gap-4 mt-3 text-sm text-navy-400">
                    <div className="flex items-center gap-1">
                      <MapPin size={14} className="text-gold-700" />
                      {(() => {
                        const clean = cleanLocationLabel(listing.parish, listing.islandName);
                        const suffix = `, ${listing.islandName.trim()}`;
                        const prefix = clean.endsWith(suffix) ? clean.slice(0, -suffix.length) : null;
                        return (
                          <>
                            {prefix ? `${prefix}, ` : ""}
                            <Flag>{getIslandFlag(listing.islandSlug)}</Flag> {listing.islandName}
                          </>
                        );
                      })()}
                    </div>
                    {listing.avgRating && parseFloat(listing.avgRating) > 0 && (
                      <div className="flex items-center gap-1">
                        <Star size={14} className="text-gold-700 fill-gold-500" />
                        <span className="font-semibold text-navy-700">
                          {parseFloat(listing.avgRating).toFixed(1)}
                        </span>
                        ({listing.reviewCount} {td.unclaimed || td.source === "google-places" ? "Google reviews" : "reviews"})
                      </div>
                    )}
                  </div>

                  {/* Likely to sell out badge for bookable types */}
                  {bookingEligible && ["tour", "excursion", "event", "vip"].includes(listing.type) && td.bookingCount7Days !== undefined && (
                    <div className="mt-3">
                      <LikelySellOutBadge
                        bookingCount7Days={td.bookingCount7Days as number}
                        spotsRemaining={td.spotsRemaining as number | undefined}
                      />
                    </div>
                  )}
                </div>
                <div className="flex gap-2">
                  <ShareButton
                    title={listing.title}
                    url={typeof window !== "undefined" ? window.location.href : ""}
                  />
                  <button
                    type="button"
                    onClick={() => listing && toggle(listing.id)}
                    aria-label={
                      listing && isSaved(listing.id)
                        ? "Remove from saved"
                        : "Save listing"
                    }
                    aria-pressed={listing ? isSaved(listing.id) : false}
                    className={`w-10 h-10 bg-white rounded-xl shadow-sm flex items-center justify-center transition-colors ${
                      listing && isSaved(listing.id)
                        ? "text-red-500"
                        : "text-navy-400 hover:text-red-500"
                    }`}
                  >
                    <Heart
                      size={18}
                      fill={listing && isSaved(listing.id) ? "currentColor" : "none"}
                    />
                  </button>
                </div>
              </div>

              {/* Ask AI Button */}
              <div className="mt-4 flex flex-wrap items-center gap-3">
                <button
                  onClick={() => {
                    // Set listing context for the concierge
                    // eslint-disable-next-line @typescript-eslint/no-explicit-any
                    (window as any).__vakaygo_listing_context = {
                      title: listing.title,
                      slug: listing.slug,
                      island: listing.islandSlug,
                      type: listing.type,
                      price: bookingEligible ? pricedListing.priceAmount || undefined : undefined,
                      bookingEligible,
                    };
                    // eslint-disable-next-line @typescript-eslint/no-explicit-any
                    const open = (window as any).__vakaygo_concierge_open;
                    if (open) {
                      open(`Tell me about "${listing.title}"`);
                    }
                  }}
                  className="inline-flex items-center gap-2 bg-gradient-to-r from-gold-500 to-gold-400 text-white text-sm font-semibold px-4 py-2.5 rounded-xl shadow-[0_2px_12px_rgba(200,145,46,0.3)] hover:shadow-[0_4px_20px_rgba(200,145,46,0.4)] hover:scale-[1.02] transition-all duration-200"
                >
                  <Sparkles size={16} />
                  Ask AI about this
                </button>
                <Link
                  href={`/trips/new?island=${encodeURIComponent(listing.islandSlug)}&spot=${encodeURIComponent(listing.title)}`}
                  // A per-listing URL to a noindex page: do not hand crawlers 8,000 of them.
                  rel="nofollow"
                  className="inline-flex items-center gap-2 bg-navy-800 hover:bg-navy-700 text-white text-sm font-semibold px-4 py-2.5 rounded-xl shadow-sm transition-all duration-200"
                >
                  <Compass size={16} className="text-gold-400" />
                  Plan a Trip Here
                </Link>
              </div>

              {/* Trust Badges */}
              <div className="mt-4">
                <TrustBadges
                  isInstantBook={listing.isInstantBook}
                  bookingEligible={bookingEligible}
                  cancellationPolicy={listing.cancellationPolicy}
                  avgRating={listing.avgRating}
                  reviewCount={listing.reviewCount}
                  isFeatured={listing.isFeatured}
                  type={listing.type}
                  unclaimed={!listing.claimVerified}
                  claimVerified={listing.claimVerified === true}
                  ratingSource={td.unclaimed === true || td.source === "google-places" ? "google" : "vakaygo"}
                />
              </div>

              {/* Headline */}
              {headline && (
                <p className="mt-4 text-lg text-navy-500 italic">
                  &ldquo;{headline}&rdquo;
                </p>
              )}

              {/* Traveler contact comes before business-owner actions. */}
              <ContactInfo typeData={listing.typeData} listingId={listing.id} bookingEligible={displayBookingEligible} unclaimed={!listing.claimVerified} publicAttraction={publicAttraction} />
              {!displayBookingEligible && !listing.claimVerified && !publicAttraction && (
                <div className="mt-6 lg:hidden"><ListingInquiry listingId={listing.id} listingTitle={listing.title} sectionId="listing-inquiry-mobile" /></div>
              )}

              {/* Operator / Claim Banner */}
              {publicPlace ? (
                <div data-testid="public-place-note" className="mt-8 rounded-2xl border border-cream-200 bg-white p-6">
                  <h2 className="font-bold text-lg text-navy-700">A public place</h2>
                  <p className="mt-1 text-sm text-navy-500">
                    {listing.title} is a place to visit, not a business, so there is nothing to book here.
                    The details on this page come from public data. If you manage this site officially and
                    something is wrong, email support@vakaygo.com.
                  </p>
                </div>
              ) : !listing.claimVerified ? (
                <div className="mt-8 p-6 bg-gradient-to-r from-gold-700 to-gold-800 rounded-2xl text-white">
                  <h2 className="font-bold text-lg">Is this your business?</h2>
                  <p className="text-white/80 text-sm mt-1">
                    Business ownership has not been verified on VakayGo. Claim it for free
                    to manage its information and complete business onboarding.
                    Online booking opens for a listing once its business finishes setup.
                  </p>
                  <a
                    href={claimStartHref(listing.id, Boolean(user))}
                    className="inline-flex items-center gap-2 bg-white text-gold-700 px-5 py-2.5 rounded-xl font-semibold mt-4 hover:bg-cream-100 transition-colors text-sm"
                  >
                    Claim This Business — Free
                  </a>
                  <p className="text-white/70 text-xs mt-3">
                    Already have a business account?{" "}
                    <a href={`/auth/signin?next=/operator/claim/${listing.id}`} rel="nofollow" className="underline">Sign in to claim</a>
                  </p>
                </div>
              ) : (
                <div className="flex items-center gap-4 mt-8 p-5 bg-white rounded-2xl shadow-[var(--shadow-card)]">
                  <div className="w-14 h-14 bg-gold-100 rounded-full flex items-center justify-center text-gold-700 font-bold text-xl">
                    {String(listing.operatorName || listing.title || "V").trim().charAt(0).toUpperCase()}
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <p className="font-semibold text-navy-700">
                        {String(listing.operatorName || listing.title || "Local Operator")}
                      </p>
                      {listing.operatorSuperhost && (
                        <SuperhostBadge variant="small" />
                      )}
                    </div>
                    <p className="text-sm text-navy-400">
                      Local business on VakayGo
                    </p>
                  </div>
                  <div className="ml-auto">
                    <Shield size={20} className="text-teal-500" />
                  </div>
                </div>
              )}

              {/* Quick Info */}
              {(listing.typeData || guestCapacity !== null) && (
                <div className="flex flex-wrap gap-4 mt-8">
                  {td.duration && (
                    <div className="flex items-center gap-2 bg-white rounded-xl px-4 py-3 shadow-sm">
                      <Clock size={16} className="text-gold-700" />
                      <span className="text-sm font-medium text-navy-600">
                        {td.duration as string}
                      </span>
                    </div>
                  )}
                  {td.maxGroupSize && (
                    <div className="flex items-center gap-2 bg-white rounded-xl px-4 py-3 shadow-sm">
                      <UsersIcon size={16} className="text-gold-700" />
                      <span className="text-sm font-medium text-navy-600">
                        Max {td.maxGroupSize as number} people
                      </span>
                    </div>
                  )}
                  {guestCapacity !== null && (
                    <div className="flex items-center gap-2 bg-white rounded-xl px-4 py-3 shadow-sm">
                      <UsersIcon size={16} className="text-gold-700" />
                      <span className="text-sm font-medium text-navy-600">
                        Up to {guestCapacity} guest{guestCapacity > 1 ? "s" : ""}
                      </span>
                    </div>
                  )}
                  {td.bedrooms && (
                    <div className="flex items-center gap-2 bg-white rounded-xl px-4 py-3 shadow-sm">
                      <span className="text-sm font-medium text-navy-600">
                        {td.bedrooms as number} bed · {td.bathrooms as number} bath
                      </span>
                    </div>
                  )}
                  {td.difficulty && (
                    <div className="flex items-center gap-2 bg-white rounded-xl px-4 py-3 shadow-sm">
                      <span className="text-sm font-medium text-navy-600">
                        {td.difficulty as string}
                      </span>
                    </div>
                  )}
                  {td.cuisineType && (
                    <div className="flex items-center gap-2 bg-white rounded-xl px-4 py-3 shadow-sm">
                      <span className="text-sm font-medium text-navy-600">
                        {td.cuisineType as string}
                      </span>
                    </div>
                  )}
                  {!td.cuisineType &&
                    typeof td.category === "string" &&
                    !/establishment|point_of_interest|point of interest|store|premise/i.test(td.category) && (
                      <div className="flex items-center gap-2 bg-white rounded-xl px-4 py-3 shadow-sm">
                        <span className="text-sm font-medium text-navy-600 capitalize">
                          {td.category.replace(/_/g, " ")}
                        </span>
                      </div>
                    )}
                  {typeof td.priceLevel === "string" && td.priceLevel.trim() && (
                    <div className="flex items-center gap-2 bg-white rounded-xl px-4 py-3 shadow-sm">
                      <span className="text-sm font-medium text-navy-600">
                        Price range: {td.priceLevel}
                      </span>
                    </div>
                  )}
                </div>
              )}

              {/* Description */}
              <div className="mt-8">
                <h2 className="text-xl font-bold text-navy-700 mb-4">About</h2>
                <p className="text-navy-500 leading-relaxed whitespace-pre-line">
                  {listing.description}
                </p>
              </div>

              {/* Service & Dining Highlights (td.serves) */}
              {Array.isArray(td.serves) && td.serves.length > 0 && (
                <div className="mt-8">
                  <h2 className="text-xl font-bold text-navy-700 mb-4">Highlights &amp; Offerings</h2>
                  <div className="flex flex-wrap gap-2.5">
                    {(td.serves as string[]).map((item) => (
                      <span
                        key={item}
                        className="inline-flex items-center gap-2 bg-white border border-cream-200 text-navy-600 px-3.5 py-2 rounded-xl text-sm font-medium shadow-sm"
                      >
                        <Check size={14} className="text-teal-500 shrink-0" />
                        {item}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Tour Itinerary (tour/excursion types) */}
              <section className="mt-8 rounded-2xl border border-cream-200 bg-white p-6">
                <h2 className="text-xl font-bold text-navy-700">Useful information</h2>
                <h3 className="mt-5 font-semibold text-navy-700">Where is {listing.title}?</h3>
                <p className="mt-2 text-navy-500">{listing.address || cleanLocationLabel(listing.parish, listing.islandName)}</p>
                {priceRequest ? <><h3 className="mt-5 font-semibold text-navy-700">How do I get a current price?</h3><p className="mt-2 text-navy-500"><a href="#contact-operator" className="font-semibold text-gold-700 underline">Ask the business</a> about your dates and group size. You can book online once the business confirms its price and your dates are available.</p></> :
                  !displayBookingEligible && !publicAttraction && <><h3 className="mt-5 font-semibold text-navy-700">Can I book this listing on VakayGo?</h3><p className="mt-2 text-navy-500">Online bookings and payments are currently unavailable. You can save this listing or register interest while planning your trip. Interest and inquiries are not reservations and do not unlock direct operator contact details.</p></>}
                {!listing.claimVerified && !publicAttraction && <><h3 className="mt-5 font-semibold text-navy-700">Does this business manage its VakayGo listing?</h3><p className="mt-2 text-navy-500">Ownership has not been verified on VakayGo. Business information may need updating. If you own or represent this business, <Link className="font-semibold text-gold-700 underline" href={claimStartHref(listing.id, Boolean(user))}>start a free listing claim</Link>.</p></>}
              </section>

              {["tour", "excursion"].includes(listing.type) && td.itinerary && Array.isArray(td.itinerary) && (
                <TourItinerary itinerary={td.itinerary as { stopNumber: number; title: string; description: string; duration?: string; time?: string }[]} />
              )}

              {/* Dining / Venue Menu */}
              {Array.isArray(td.menu) && td.menu.length > 0 && (
                <DiningMenu menu={td.menu as { section: string; items: { name: string; description?: string; price?: string }[] }[]} />
              )}

              {/* What's Included / Excluded (tour types) */}
              <WhatsIncluded typeData={listing.typeData} listingType={listing.type} />

              {/* Interactive Location / Meeting Point Map */}
              {showMap && mapPair && (
                <MeetingPointMap
                  lat={mapLat}
                  lng={mapLng}
                  title={mapPair.title}
                  note={
                    listing.meetingPointNote ||
                    listing.address ||
                    cleanLocationLabel(listing.parish, listing.islandName) ||
                    undefined
                  }
                />
              )}

              {/* Legacy: What's Included (simple list from td.includes) */}
              {includes.length > 0 && !td.included && (
                <div className="mt-8">
                  <h2 className="text-xl font-bold text-navy-700 mb-4">
                    What&apos;s Included
                  </h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {includes.map((item) => (
                      <div key={item} className="flex items-center gap-3">
                        <div className="w-6 h-6 bg-teal-50 rounded-full flex items-center justify-center">
                          <Check size={14} className="text-teal-500" />
                        </div>
                        <span className="text-navy-600">{item}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Booking Rules */}
              {bookingEligible && (listing.minStay || listing.maxStay || listing.advanceNotice || guestCapacity) && (
                <div className="mt-8">
                  <h2 className="text-xl font-bold text-navy-700 mb-4">Booking Rules</h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {listing.minStay && listing.minStay > 0 && (
                      <div className="flex items-center gap-3 bg-white rounded-xl px-4 py-3 shadow-sm">
                        <Clock size={16} className="text-gold-700" />
                        <span className="text-sm font-medium text-navy-600">
                          Minimum stay: {listing.minStay} night{listing.minStay > 1 ? "s" : ""}
                        </span>
                      </div>
                    )}
                    {listing.maxStay && listing.maxStay > 0 && (
                      <div className="flex items-center gap-3 bg-white rounded-xl px-4 py-3 shadow-sm">
                        <Clock size={16} className="text-gold-700" />
                        <span className="text-sm font-medium text-navy-600">
                          Maximum stay: {listing.maxStay} night{listing.maxStay > 1 ? "s" : ""}
                        </span>
                      </div>
                    )}
                    {listing.advanceNotice && listing.advanceNotice > 0 && (
                      <div className="flex items-center gap-3 bg-white rounded-xl px-4 py-3 shadow-sm">
                        <Clock size={16} className="text-gold-700" />
                        <span className="text-sm font-medium text-navy-600">
                          Book at least {listing.advanceNotice} hour{listing.advanceNotice > 1 ? "s" : ""} in advance
                        </span>
                      </div>
                    )}
                    {guestCapacity !== null && (
                      <div className="flex items-center gap-3 bg-white rounded-xl px-4 py-3 shadow-sm">
                        <UsersIcon size={16} className="text-gold-700" />
                        <span className="text-sm font-medium text-navy-600">
                          Up to {guestCapacity} guest{guestCapacity > 1 ? "s" : ""}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Amenities */}
              {amenities.length > 0 && (
                <div className="mt-8">
                  <h2 className="text-xl font-bold text-navy-700 mb-4">
                    Amenities
                  </h2>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    {amenities.map((item) => (
                      <div key={item} className="flex items-center gap-3">
                        <div className="w-6 h-6 bg-gold-50 rounded-full flex items-center justify-center">
                          <Check size={14} className="text-gold-700" />
                        </div>
                        <span className="text-navy-600">{item}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Languages (guides) */}
              {languages.length > 0 && (
                <div className="mt-8">
                  <h2 className="text-xl font-bold text-navy-700 mb-4">
                    Languages
                  </h2>
                  <div className="flex gap-2">
                    {languages.map((lang) => (
                      <span
                        key={lang}
                        className="bg-cream-100 text-navy-600 px-4 py-2 rounded-full text-sm font-medium"
                      >
                        {lang}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Cancellation Policy — a request on a public-data listing has
                  nothing to cancel, so don't promise a policy nobody set. */}
              {bookingEligible && (
                <div className="mt-8">
                  <CancellationPolicy policy={listing.cancellationPolicy} />
                </div>
              )}

              {/* Contact Operator */}
              {listing.claimVerified && listing.operatorId && (
                <div id="contact-operator" className="mt-8 scroll-mt-24">
                  {priceRequest && <div className="mb-3">
                    <h2 className="text-xl font-bold text-navy-700">Price on request</h2>
                    <p className="mt-2 text-sm text-navy-600">Ask the business for a current price and availability. Sending a message won’t reserve a date or charge you.</p>
                  </div>}
                  <ContactOperator
                    operatorId={listing.operatorId}
                    operatorName={String(listing.operatorName || listing.title || "Operator")}
                    listingId={listing.id}
                    listingTitle={listing.title}
                    priceRequest={priceRequest}
                    listingPath={`/${listing.islandSlug}/${listing.slug}#contact-operator`}
                  />
                </div>
              )}

              {/* Reviews */}
              <ReviewSection listingId={listing.id} listingTitle={listing.title} listingType={listing.type} />

              {/* Related Guides */}
              {relatedGuides.length > 0 && (
                <div className="mt-12">
                  <h2
                    className="text-xl font-bold text-navy-700 mb-4"
                    style={{ fontFamily: "var(--font-display)" }}
                  >
                    Related Guides
                  </h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    {relatedGuides.map((guide) => (
                      <Link
                        key={guide.id}
                        href={`/guides/${guide.slug}`}
                        className="group bg-white rounded-2xl overflow-hidden shadow-[var(--shadow-card)] hover:shadow-[var(--shadow-card-hover)] transition-all duration-300 hover:-translate-y-1"
                      >
                        {guide.coverImage && (
                          <div className="relative h-32 overflow-hidden">
                            <ImageWithFallback
                              src={getImageUrl(guide.coverImage, { width: 400 })}
                              type="tour"
                              className="absolute inset-0 transition-transform duration-500 group-hover:scale-110"
                            />
                          </div>
                        )}
                        <div className="p-4">
                          <span className="text-xs font-semibold text-gold-700 uppercase tracking-wide">
                            {guide.category}
                          </span>
                          <h3 className="font-semibold text-navy-700 mt-1 line-clamp-2 group-hover:text-gold-600 transition-colors">
                            {guide.title}
                          </h3>
                          {guide.excerpt && (
                            <p className="text-sm text-navy-400 mt-1 line-clamp-2">
                              {guide.excerpt}
                            </p>
                          )}
                        </div>
                      </Link>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Right Sidebar — Type-Specific Booking Widget */}
            {priceRequest ? (
              <aside id="booking" aria-label="Price on request" className="hidden lg:block lg:col-span-1">
                <div className="sticky top-24 rounded-2xl border border-cream-200 bg-white p-6 shadow-[var(--shadow-card)]">
                  <h2 className="text-xl font-bold text-navy-700">Price on request</h2>
                  <p className="mt-2 text-sm text-navy-600">The business needs to confirm its price before online booking opens.</p>
                  <a href="#contact-operator" className="mt-4 block rounded-xl bg-gold-700 px-4 py-3 text-center font-semibold text-white hover:bg-gold-800">Ask for a price</a>
                </div>
              </aside>
            ) : !bookingEligible && publicAttraction ? null : !bookingEligible ? (
              <aside aria-label={!listing.claimVerified ? "Listing inquiry" : "Listing interest"} className={!listing.claimVerified ? "hidden lg:block lg:col-span-1" : "lg:col-span-1"}>
                <div className="sticky top-24">
                  {!listing.claimVerified ? (
                    <ListingInquiry listingId={listing.id} listingTitle={listing.title} />
                  ) : (
                    <div className="space-y-4">
                      <ListingInterest listingId={listing.id} listingPath={`/${listing.islandSlug}/${listing.slug}`} operatorId={listing.operatorId} />
                      {listing.operatorId && (
                        <a
                          href="#contact-operator"
                          className="block w-full rounded-xl border border-gold-500/40 bg-white px-4 py-3 text-center text-sm font-semibold text-navy-700 shadow-sm hover:border-gold-600 hover:bg-cream-50 transition-colors"
                        >
                          Message business directly
                        </a>
                      )}
                    </div>
                  )}
                </div>
              </aside>
            ) : listing.type === "dining" ? (
              <div id="booking" className="scroll-mt-24 lg:col-span-1">
                <div className="sticky top-24">
                  <DiningReservation
                    bookingEligible={bookingEligible}
                    listingId={listing.id}
                    listingTitle={listing.title}
                    operatorId={listing.operatorId}
                    unclaimed={!listing.claimVerified}
                  />
                </div>
              </div>
            ) : listing.type === "transfer" ? (
              <div id="booking" className="scroll-mt-24 lg:col-span-1">
                <div className="sticky top-24">
                  <TransferBooking
                    priceCurrency={pricedListing.priceCurrency}
                    bookingEligible={bookingEligible}
                    operatorId={listing.operatorId}
                    listingId={listing.id}
                    listingTitle={listing.title}
                    priceAmount={pricedListing.priceAmount}
                    priceUnit={pricedListing.priceUnit}
                    maxGuests={listing.maxGuests}
                    typeData={listing.typeData}
                    unclaimed={!listing.claimVerified}
                  />
                </div>
              </div>
            ) : (
              <div id="booking" className="scroll-mt-24 lg:contents">
                <BookingWidget
                  listing={pricedListing}
                  listingPath={`/${listing.islandSlug}/${listing.slug}#booking`}
                  bookingEligible={bookingEligible}
                  unclaimed={!listing.claimVerified}
                />
              </div>
            )}
          </div>

          {/* Same-destination, same-type directory suggestions */}
          {similar.length > 0 && (
            <div className="mt-16">
              <div className="flex items-center justify-between mb-6">
                <h2
                  className="text-2xl font-bold text-navy-700"
                  style={{ fontFamily: "var(--font-display)" }}
                >
                  Similar {typeLabels[listing.type] || listing.type} listings in {listing.islandName}
                </h2>
                <Link
                  href={`/${listing.islandSlug}`}
                  className="text-sm font-semibold text-gold-700 hover:text-gold-600 transition-colors"
                >
                  Explore all {listing.islandName} →
                </Link>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                {similar.map((item) => {
                  const hasPrice = item.bookingEligible && item.priceAmount && parseFloat(item.priceAmount) > 0;

                  return (
                    <Link
                      key={item.id}
                      href={`/${item.islandSlug}/${item.slug}`}
                      className="group bg-white rounded-2xl overflow-hidden shadow-[var(--shadow-card)] hover:shadow-[var(--shadow-card-hover)] transition-all duration-300 hover:-translate-y-1"
                    >
                      <div className="relative h-44 overflow-hidden">
                        <ImageWithFallback
                          src={getImageUrl(item.image, { width: 400 })}
                          type={item.type}
                          className="absolute inset-0 transition-transform duration-500 group-hover:scale-110"
                        />
                        <div className="absolute top-3 left-3 flex items-center gap-1.5">
                          <span className="bg-navy-900/80 backdrop-blur-sm text-white text-[11px] font-semibold px-2.5 py-1 rounded-full">
                            {typeLabels[item.type] || item.type}
                          </span>

                        </div>
                      </div>
                      <div className="p-4">
                        <p className="text-xs text-navy-400">{item.parish || listing.islandName}</p>
                        <h3 className="font-semibold text-navy-700 mt-1 line-clamp-1 group-hover:text-gold-600 transition-colors">
                          {item.title}
                        </h3>
                        <div className="flex items-center justify-between mt-2">
                          <span className="font-bold text-navy-700 text-sm">
                            {hasPrice ? (
                              <>
                                {formatCurrency(parseFloat(item.priceAmount!), item.priceCurrency || "USD")}
                                {item.priceUnit && (
                                  <span className="text-navy-400 text-xs font-normal">/{item.priceUnit}</span>
                                )}
                              </>
                            ) : (
                              <span className="text-gold-700 text-xs font-semibold">Explore details →</span>
                            )}
                          </span>
                          {item.avgRating && parseFloat(item.avgRating) > 0 && (
                            <div className="flex items-center gap-1">
                              <Star size={12} className="text-gold-700 fill-gold-500" />
                              <span className="text-xs font-semibold">
                                {parseFloat(item.avgRating).toFixed(1)}
                              </span>
                              {ratingCountLabel(item.reviewCount, item.reviewSource ?? "vakaygo") ? (
                                <span className="text-xs text-navy-400">({ratingCountLabel(item.reviewCount, item.reviewSource ?? "vakaygo")})</span>
                              ) : null}
                            </div>
                          )}
                        </div>
                      </div>
                    </Link>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </main>
      <Footer />
    </>
  );
}
