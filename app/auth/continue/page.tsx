"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { claimListingPath, signInHref } from "@/lib/claim-return";
import { safeAuthNext } from "@/lib/auth-return";
import { Loader2 } from "lucide-react";

export default function ContinuePage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-cream-50">
          <Loader2 size={32} className="animate-spin text-gold-700" />
        </div>
      }
    >
      <ContinueContent />
    </Suspense>
  );
}

function ContinueContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { refresh } = useAuth();
  const token = searchParams.get("token") || "";
  const returnPath = safeAuthNext(searchParams.get("next"));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [retryable, setRetryable] = useState(false);

  async function handleContinue() {
    if (loading || !token) return;
    setError("");
    setRetryable(false);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/magic-link/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.requiresPassword) {
          router.push(signInHref(searchParams.get("claim"), { error: "use_password", next: returnPath }));
          return;
        }
        setError(data.error || "This sign-in link is invalid or has expired.");
        setRetryable(res.status >= 500 || res.status === 429);
        return;
      }
      if (data.ok !== true) throw new Error("Incomplete sign-in response");
      await refresh();
      router.push(claimListingPath(searchParams.get("claim")) || returnPath || safeAuthNext(data.redirect) || "/explore");
    } catch {
      setError("Something went wrong. Please try again.");
      setRetryable(true);
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="min-h-[calc(100dvh_-_var(--privacy-box-room))] bg-cream-50 flex items-center justify-center px-6 py-4">
      <div className="w-full max-w-md">
        <div className="text-center mb-5 sm:mb-8">
          <Link href="/" className="text-3xl font-bold text-navy-700">
            Vakay<span className="text-gold-700">Go</span>
          </Link>
        </div>

        <div className="bg-white rounded-2xl p-6 sm:p-8 shadow-[var(--shadow-card)] text-center">
          <h1
            className="text-2xl font-bold text-navy-700"
            style={{ fontFamily: "var(--font-display)" }}
          >
            Sign in to VakayGo
          </h1>
          <p className="text-navy-400 mt-2 mb-6">
            Click below to finish signing in to your account.
          </p>

          {error || !token ? (
            <>
              <div role="alert" className="bg-red-50 text-red-600 text-sm px-4 py-3 rounded-xl mb-4">
                {error || "This sign-in link is missing its token. Please request a new link."}
              </div>
              {retryable && <button type="button" onClick={handleContinue} disabled={loading} className="mb-4 w-full bg-gold-700 hover:bg-gold-800 disabled:opacity-60 text-white py-3 rounded-xl font-semibold">{loading ? "Signing in…" : "Try again"}</button>}
              <Link
                href={signInHref(searchParams.get("claim"), { method: "email", next: returnPath })}
                className="text-gold-700 font-semibold hover:text-gold-600"
              >
                Request a new sign-in link
              </Link>
            </>
          ) : (
            <button
              onClick={handleContinue}
              disabled={loading || !token}
              className="w-full bg-gold-700 hover:bg-gold-800 disabled:opacity-60 text-white py-3 rounded-xl font-semibold transition-colors flex items-center justify-center gap-2"
            >
              {loading ? <Loader2 size={18} className="animate-spin" /> : "Continue to my account"}
            </button>
          )}
        </div>
      </div>
    </main>
  );
}
