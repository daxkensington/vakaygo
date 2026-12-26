import Link from "next/link";
import { ArrowRight, MapPin } from "lucide-react";
import { ImageWithFallback } from "@/components/shared/image-fallback";
import { safeJsonLd } from "@/lib/json-ld";
import type { HomeBooking } from "@/server/home-bookings";

const types = {
  tour: "Tour", excursion: "Excursion", transfer: "Transfer", spa: "Spa", guide: "Local guide",
  stay: "Stay", transport: "Transport", vip: "VIP", event: "Event", dining: "Dining",
};

function baseRate({ price, currency, unit }: HomeBooking) {
  const amount = Number(price);
  if (!Number.isFinite(amount) || amount <= 0 || !currency || !/^[A-Z]{3}$/.test(currency) || !unit) return null;
  const formatted = amount.toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(amount) ? 0 : 2, maximumFractionDigits: 2 });
  return `${currency} ${formatted} / ${unit}`;
}

/** A crawlable shortlist. The detail page rechecks eligibility and exact dates.
 * No inventory, price or Offer claims in structured data from this cached page. */
export function BookNow({ options }: { options: HomeBooking[] }) {
  if (!options.length) return null;
  const trips = options.map(option => ({ ...option, href: `/${option.islandSlug}/${option.slug}` }));
  const list = {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: "Book now on VakayGo",
    itemListElement: trips.map(({ title, href }, index) => ({
      "@type": "ListItem", position: index + 1, name: title, url: `https://vakaygo.com${href}`,
    })),
  };
  return (
    <section id="book-now" aria-labelledby="book-now-title" className="scroll-mt-20 bg-white py-10 md:py-14">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(list) }} />
      <div className="mx-auto max-w-7xl px-5 sm:px-6">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="book-now-title" className="text-3xl font-bold tracking-tight text-navy-800 md:text-4xl">Book now</h2>
            <p className="mt-2 text-sm text-navy-500 sm:text-base">Choose a listing to check dates and the final price for your group.</p>
          </div>
          <Link href="/explore" prefetch={false} className="inline-flex items-center gap-2 py-2 text-sm font-semibold text-teal-600 hover:underline">
            Explore all listings <ArrowRight size={16} aria-hidden="true" />
          </Link>
        </div>
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {trips.map(trip => (
            <li key={trip.href}>
              <Link href={trip.href} prefetch={false}
                className="group flex h-full flex-col overflow-hidden rounded-2xl border border-cream-300 bg-cream-50 transition-shadow hover:shadow-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-teal-600">
                <ImageWithFallback src={trip.image} type={trip.type} className="aspect-[16/9] w-full" sizes="(max-width: 639px) 100vw, (max-width: 1023px) 50vw, 300px">
                  <span className="absolute top-3 left-3 rounded-full bg-navy-900/90 px-3 py-1 text-xs font-semibold text-white">{types[trip.type]}</span>
                </ImageWithFallback>
                <div className="flex flex-1 flex-col p-4">
                  <p className="flex items-center gap-1 text-xs font-semibold text-teal-600"><MapPin size={14} className="shrink-0" aria-hidden="true" />{trip.destination}</p>
                  <h3 className="mt-2 mb-5 text-lg leading-snug font-bold wrap-anywhere text-navy-800">{trip.title}</h3>
                  <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-cream-300 pt-3 text-sm">
                    <span className="text-navy-600">{baseRate(trip)}</span>
                    <span className="inline-flex items-center gap-1 font-semibold text-gold-800 group-hover:underline">Check dates <ArrowRight size={15} aria-hidden="true" /></span>
                  </div>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
