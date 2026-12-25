"use client";

import { useEffect, useState } from "react";
import { analytics } from "@/lib/analytics";

/**
 * Keeps the page's one main action (book, reserve, ask, message) within thumb
 * reach on phones, where the form itself is several screens down. It steps aside
 * while that form is on screen. Bottom right stays free for the chat button.
 */
export function PhoneActionBar({ targetId, label, note, listingId }: {
  targetId: string;
  label: string;
  note: string;
  listingId: string;
}) {
  const [formOnScreen, setFormOnScreen] = useState(false);

  // The trip-planner announcement uses the same spot; see globals.css.
  useEffect(() => {
    document.documentElement.dataset.phoneAction = "1";
    return () => { delete document.documentElement.dataset.phoneAction; };
  }, []);

  useEffect(() => {
    const target = document.getElementById(targetId);
    if (!target || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setFormOnScreen(entry.isIntersecting), { rootMargin: "0px 0px -80px 0px" });
    observer.observe(target);
    return () => { observer.disconnect(); setFormOnScreen(false); };
  }, [targetId]);

  if (formOnScreen) return null;

  return (
    <div
      data-testid="phone-action-bar"
      className="fixed left-4 right-20 z-[60] flex items-center gap-3 rounded-2xl border border-cream-200 bg-white p-2 pl-4 shadow-[0_8px_30px_rgba(27,42,74,0.25)] lg:hidden"
      style={{ bottom: "calc(1rem + var(--privacy-box-height, 0px) + env(safe-area-inset-bottom, 0px))" }}
    >
      <p className="min-w-0 flex-1 text-xs font-semibold leading-tight text-navy-600 line-clamp-2">{note}</p>
      <a
        href={`#${targetId}`}
        onClick={() => analytics.phoneActionTapped(listingId, targetId)}
        className="shrink-0 rounded-xl bg-gold-700 px-4 py-3 text-sm font-semibold text-white hover:bg-gold-800"
      >
        {label}
      </a>
    </div>
  );
}
