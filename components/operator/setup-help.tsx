"use client";

import { useEffect, useState } from "react";
import { Check, Copy, Mail } from "lucide-react";

const referralUrl = "https://www.vakaygo.com/for-businesses?via=referral";
const support = "support@vakaygo.com";
const subject = "Request for a 15-minute setup call";
const body = [
  "Hello VakayGo,",
  "",
  "Could we arrange a 15-minute call to help me finish setting up my listing?",
  "My time zone is [time zone]. I’m available during the day on [date] at [local time].",
  "",
  "Please let me know if that works.",
].join("\r\n");
const draft = `mailto:${support}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;

export function SetupHelp() {
  const [copyState, setCopyState] = useState<"idle" | "copied" | "manual">("idle");

  useEffect(() => {
    if (copyState !== "copied") return;
    const timer = setTimeout(() => setCopyState("idle"), 2500);
    return () => clearTimeout(timer);
  }, [copyState]);

  async function copyReferral() {
    try {
      await navigator.clipboard.writeText(referralUrl);
      setCopyState("copied");
    } catch {
      setCopyState("manual");
    }
  }

  return (
    <aside
      aria-label="Setup help and referrals"
      className="mb-6 flex flex-col gap-4 rounded-2xl bg-white p-4 text-sm text-navy-600 shadow-[var(--shadow-card)] lg:flex-row lg:items-center lg:justify-between lg:px-6"
    >
      <div className="min-w-0">
        <h2 className="font-semibold text-navy-700">Need help finishing setup?</h2>
        <p className="mt-1">
          Ask for a 15-minute call. Include your time zone and a daytime slot that works for you.
        </p>
        <a
          href={draft}
          className="inline-flex min-h-11 max-w-full items-center gap-2 font-semibold text-gold-700 underline underline-offset-4 hover:text-gold-600"
        >
          <Mail size={16} aria-hidden="true" />
          <span className="break-words">Draft email to {support}</span>
        </a>
      </div>
      <div className="min-w-0 border-t border-cream-200 pt-4 lg:w-64 lg:shrink-0 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-6">
        <h2 className="font-semibold text-navy-700">Know another operator?</h2>
        <button
          type="button"
          onClick={copyReferral}
          className="mt-2 inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-teal-50 px-4 py-2 font-semibold text-teal-700 hover:bg-teal-100"
        >
          {copyState === "copied" ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
          <span aria-live="polite">{copyState === "copied" ? "Link copied" : "Copy referral link"}</span>
        </button>
        {copyState === "manual" && (
          <label className="mt-2 block">
            <span role="status">Select and copy the link manually.</span>
            <input
              readOnly
              value={referralUrl}
              onFocus={(event) => event.currentTarget.select()}
              className="mt-1 min-h-11 w-full rounded-lg border border-cream-300 px-2 text-base"
            />
          </label>
        )}
      </div>
    </aside>
  );
}
