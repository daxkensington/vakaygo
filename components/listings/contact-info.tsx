"use client";

import { useAuth } from "@/lib/auth-context";
import { claimStartHref } from "@/lib/claim-return";
import {
  Clock,
  Info,
} from "lucide-react";

type ContactInfoProps = {
  listingId?: string;
  bookingEligible?: boolean;
  unclaimed?: boolean;
  publicAttraction?: boolean;
  typeData: Record<string, unknown> | null;
};

export function ContactInfo({ typeData, listingId, bookingEligible = false, unclaimed, publicAttraction = false }: ContactInfoProps) {
  const { user } = useAuth();
  if (!typeData) return null;

  const hours = Array.isArray(typeData.hours) ? typeData.hours : [typeData.hours];
  const hoursList = hours
    .filter((line): line is string => typeof line === "string" && Boolean(line.trim()))
    .map((line) => line.trim());
  const isUnclaimed = unclaimed ?? typeData.unclaimed === true;

  // Render if there are valid business hours or if listing context is provided
  const hasContent = hoursList.length > 0 || Boolean(listingId) || bookingEligible || isUnclaimed;
  if (!hasContent) return null;

  return (
    <section
      id="business-contact"
      aria-label={publicAttraction ? "Visitor information and hours" : "Contact details and business hours"}
      className="mt-8 p-6 bg-white rounded-2xl border border-cream-200 shadow-[var(--shadow-card)]"
    >
      <div className="flex items-start gap-3">
        <div className="w-9 h-9 bg-teal-50 rounded-full flex items-center justify-center shrink-0 mt-0.5">
          <Info size={18} className="text-teal-600" />
        </div>
        <div>
          <h2 className="text-lg font-bold text-navy-700">
            {publicAttraction ? "Visitor information and hours" : "Contact details and hours"}
          </h2>
          <p className="mt-1.5 text-sm leading-relaxed text-navy-500">
            {bookingEligible
              ? "Direct operator contact details and check-in instructions are shared after your booking is confirmed and paid. Have a question first? Message the operator in-app or ask our AI Concierge."
              : publicAttraction
                ? "Visitor information comes from public sources and may be outdated. Check official sources for current access, hours, and safety information before visiting."
                : !isUnclaimed
                  ? "This business has verified ownership on VakayGo, and online checkout is not yet active for this listing. Message the operator below or save this listing while planning your trip."
                  : "This listing is information only. Online bookings and payments are currently unavailable. Ask VakayGo to check availability or consult the business's official public channels. An inquiry is not a reservation, and direct operator contact details are not unlocked by an inquiry."}
          </p>
        </div>
      </div>

      {hoursList.length > 0 && (
        <div className="mt-5 pt-4 border-t border-cream-100">
          <p className="mb-3 text-xs leading-relaxed text-navy-400">
            Published hours may be outdated. Confirm current opening hours and visitor access with an official source before going.
          </p>
          {hoursList.length > 1 ? (
            <details>
              <summary className="flex items-center gap-3 w-full text-left cursor-pointer">
                <div className="w-9 h-9 bg-gold-50 rounded-full flex items-center justify-center shrink-0">
                  <Clock size={16} className="text-gold-700" />
                </div>
                <span className="text-navy-600 font-medium">Business Hours</span>
                <span className="ml-auto text-xs text-navy-400">View hours</span>
              </summary>
              <ul className="mt-3 ml-12 space-y-1.5">
                {hoursList.map((line, i) => (
                  <li key={i} className="text-sm text-navy-500">
                    {line}
                  </li>
                ))}
              </ul>
            </details>
          ) : (
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 bg-gold-50 rounded-full flex items-center justify-center shrink-0">
                <Clock size={16} className="text-gold-700" />
              </div>
              <span className="text-sm text-navy-600">{hoursList[0]}</span>
            </div>
          )}
        </div>
      )}

      {isUnclaimed && listingId && !publicAttraction && (
        <p className="mt-5 border-t border-cream-200 pt-4 text-xs text-navy-400">
          Own or represent this business?{" "}
          <a
            href={claimStartHref(listingId, Boolean(user))}
            className="font-semibold text-gold-700 underline hover:text-gold-800"
          >
            Claim this listing for free
          </a>{" "}
          to manage your business information on VakayGo. Claiming a listing does not enable bookings or payments.
        </p>
      )}
    </section>
  );
}
