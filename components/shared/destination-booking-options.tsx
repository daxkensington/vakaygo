import Link from "next/link";
import { ArrowRight } from "lucide-react";
import type { getDestinationBookingOptions } from "@/server/destination-booking-options";

type Options = Awaited<ReturnType<typeof getDestinationBookingOptions>>;

// These pages are cached. Let the listing confirm current pricing and dates.
export function DestinationBookingOptions({ options }: { options: Options }) {
  if (!options.length) return null;
  return (
    <section className="mx-auto max-w-7xl px-6 pt-8" aria-labelledby="booking-options">
      <h2 id="booking-options" className="text-xl font-bold text-navy-700">
        Book online with VakayGo
      </h2>
      <div className="mt-3 grid gap-3">
        {options.map((option) => (
          <Link
            key={option.slug}
            href={`/${option.islandSlug}/${option.slug}`}
            prefetch={false}
            className="group flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-navy-800 p-5 text-white transition hover:bg-navy-700 focus-visible:outline-2 focus-visible:outline-offset-4"
          >
            <h3 className="min-w-0 font-semibold wrap-anywhere">{option.title}</h3>
            <span className="inline-flex items-center gap-2 rounded-full bg-gold-300 px-4 py-2 text-sm font-semibold text-navy-900">
              Check dates <ArrowRight size={16} aria-hidden="true" />
            </span>
          </Link>
        ))}
      </div>
    </section>
  );
}
