"use client";

import { Analytics } from "@vercel/analytics/next";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { GoogleAnalytics } from "@/components/analytics/google-analytics";
import { GA_MEASUREMENT_ID } from "@/lib/analytics";

const CONSENT_COOKIE = "vakaygo_analytics_consent";
const CONSENT_MAX_AGE = 60 * 60 * 24 * 180;

export function isAdminAnalyticsPath(pathname: string | null | undefined): boolean {
  return pathname === "/admin" || Boolean(pathname?.startsWith("/admin/"));
}

/** Pages whose address carries a one-time sign-in link. Analytics records the full address, so it stays off here. */
export function carriesSignInLink(pathname: string | null | undefined): boolean {
  return /^\/auth\/(?:continue|setup-link|verify-email)(?:\/|$)/.test(pathname || "");
}

type ConsentStatus = "pending" | "accepted" | "rejected";
type ConsentContextValue = {
  status: ConsentStatus;
  ready: boolean;
  accept: () => void;
  reject: () => void;
  openSettings: () => void;
};

const ConsentContext = createContext<ConsentContextValue | null>(null);

function savedConsent(): ConsentStatus | null {
  const value = document.cookie.split("; ").find((part) => part.startsWith(`${CONSENT_COOKIE}=`))?.split("=")[1];
  return value === "accepted" || value === "rejected" ? value : null;
}

/**
 * Google's script stays in the page once it has loaded and records address
 * changes by itself, so leaving the tag out of a page is not enough when someone
 * comes back to a sign-in link, opens the admin area or withdraws consent. This
 * is Google's own off switch, which it reads right before it records something;
 * it answers for the address and the choice of that moment.
 */
function installGoogleAnalyticsSwitch() {
  Object.defineProperty(window, `ga-disable-${GA_MEASUREMENT_ID}`, {
    configurable: true,
    get: () => savedConsent() !== "accepted" || isAdminAnalyticsPath(window.location.pathname) || carriesSignInLink(window.location.pathname),
    set: () => undefined,
  });
}

export function AnalyticsConsentProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const adminRoute = isAdminAnalyticsPath(pathname);
  const [status, setStatus] = useState<ConsentStatus>("pending");
  const [ready, setReady] = useState(false);
  const [visible, setVisible] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [draft, setDraft] = useState<ConsentStatus>("pending");
  const interacted = useRef(false);
  const box = useRef<HTMLElement>(null);
  const shown = visible && (!adminRoute || expanded);

  useEffect(() => {
    queueMicrotask(() => {
      const saved = savedConsent();
      if (saved) setStatus(saved);
      if (!interacted.current) setVisible(!saved);
      setDraft(saved ?? "pending");
      setReady(true);
    });
  }, []);

  useEffect(installGoogleAnalyticsSwitch, []);

  // Lets a listing page's phone Book / Ask bar sit above this box instead of under it.
  useEffect(() => {
    const element = box.current;
    if (!shown || !element || typeof ResizeObserver === "undefined") return;
    const style = document.documentElement.style;
    const observer = new ResizeObserver(() => {
      if (element.offsetHeight) style.setProperty("--privacy-box-height", `${element.offsetHeight + 4}px`);
    });
    observer.observe(element);
    return () => { observer.disconnect(); style.removeProperty("--privacy-box-height"); };
  }, [shown]);

  function save(next: Exclude<ConsentStatus, "pending">) {
    interacted.current = true;
    document.cookie = `${CONSENT_COOKIE}=${next}; Path=/; Max-Age=${CONSENT_MAX_AGE}; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
    setStatus(next);
    setDraft(next);
    setReady(true);
    setVisible(false);
    setExpanded(false);
  }

  function accept() { save("accepted"); }
  function reject() { save("rejected"); }
  function openSettings() {
    interacted.current = true;
    setDraft(status);
    setExpanded(true);
    setVisible(true);
  }

  return (
    <ConsentContext.Provider value={{ status, ready, accept, reject, openSettings }}>
      {children}
      {shown && (
        <section ref={box} id="cookie-preferences" aria-label="Cookie preferences" className="fixed inset-x-3 bottom-3 z-[110] mx-auto max-h-[calc(100dvh_-_1.5rem)] max-w-2xl overflow-y-auto rounded-2xl border border-cream-200 bg-white p-3.5 text-navy-700 shadow-2xl sm:p-6">
          <h2 className="text-sm font-bold sm:text-xl">Your privacy choices</h2>
          <p className="mt-1 text-xs leading-snug text-navy-500 sm:mt-2 sm:text-sm sm:leading-relaxed">
            Necessary cookies keep sign-in and security working. With your permission, we also use Google Analytics and Vercel Analytics to see how VakayGo is used. Rejecting them limits nothing.{" "}
            <Link href="/privacy#cookies" className="font-semibold text-gold-700 underline">Read the privacy policy</Link>
          </p>
          {expanded && (
            <div className="mt-4 rounded-xl bg-cream-50 p-4">
              <label className="flex items-start gap-3 text-sm font-semibold">
                <input type="checkbox" className="mt-1 h-4 w-4" checked={draft === "accepted"} onChange={(event) => setDraft(event.target.checked ? "accepted" : "rejected")} />
                <span>Allow optional analytics cookies</span>
              </label>
              <p className="mt-2 text-xs leading-relaxed text-navy-400">Analytics helps us improve search, maps, and trip planning. You can change this choice later under Cookie settings in the privacy policy.</p>
              <button type="button" onClick={() => save(draft === "accepted" ? "accepted" : "rejected")} className="mt-3 rounded-xl bg-navy-700 px-4 py-2 text-sm font-semibold text-white">Save preferences</button>
            </div>
          )}
          <div className="mt-2.5 flex flex-wrap gap-1.5 sm:mt-5 sm:gap-2">
            <button type="button" onClick={reject} className="rounded-xl border border-cream-300 px-2.5 py-2.5 text-xs font-semibold sm:px-4 sm:text-sm hover:bg-cream-50">Reject analytics</button>
            <button type="button" onClick={() => setExpanded((current) => !current)} aria-expanded={expanded} className="rounded-xl border border-cream-300 px-2.5 py-2.5 text-xs font-semibold sm:px-4 sm:text-sm hover:bg-cream-50">Manage</button>
            <button type="button" onClick={accept} className="rounded-xl bg-gold-700 px-2.5 py-2.5 text-xs font-semibold sm:px-4 sm:text-sm text-white hover:bg-gold-800">Accept analytics</button>
          </div>
          <script dangerouslySetInnerHTML={{ __html: `(function(){if(/(?:^|;\\s*)vakaygo_analytics_consent=(accepted|rejected)(?:;|$)/.test(document.cookie)){document.currentScript.parentElement.style.display='none';}})();` }} />
        </section>
      )}
    </ConsentContext.Provider>
  );
}

function useAnalyticsConsent() {
  const value = useContext(ConsentContext);
  if (!value) throw new Error("Analytics consent is missing its provider");
  return value;
}

export function AnalyticsGate({ isVercel = process.env.VERCEL === "1" }: { isVercel?: boolean } = {}) {
  const pathname = usePathname();
  const { ready, status } = useAnalyticsConsent();
  if (!ready || status !== "accepted" || isAdminAnalyticsPath(pathname) || carriesSignInLink(pathname)) return null;
  return <>{isVercel && <Analytics />}<GoogleAnalytics /></>;
}

export function CookieSettingsButton() {
  const { openSettings } = useAnalyticsConsent();
  return <button type="button" onClick={openSettings} className="font-semibold text-gold-700 underline hover:text-gold-800">Cookie settings</button>;
}
