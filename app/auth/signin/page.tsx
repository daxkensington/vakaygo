"use client";

import { Suspense, useState, useEffect } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { claimIdFromPath } from "@/lib/claim-return";
import { safeAuthNext } from "@/lib/auth-return";
import { Eye, EyeOff, Loader2 } from "lucide-react";

const OAUTH_ERROR_MESSAGES: Record<string, string> = {
  two_factor_required: "This account uses two-factor authentication. Sign in with your password and authenticator code.",
  unverified_google_email: "Google could not verify your email address. Please use another sign-in method.",
  google_denied: "Google sign-in was cancelled or denied.",
  invalid_callback: "Invalid OAuth callback. Please try again.",
  invalid_state: "Session expired. Please try signing in again.",
  token_exchange_failed: "Failed to complete Google sign-in. Please try again.",
  profile_fetch_failed: "Could not retrieve your Google profile. Please try again.",
  no_email: "No email address found on your Google account.",
  callback_failed: "Something went wrong during sign-in. Please try again.",
  oauth_not_configured: "Google sign-in is not available at this time.",
  server_error: "A server error occurred. Please try again later.",
  invalid_link: "That sign-in link is invalid or has expired. Please request a new one.",
  use_password: "This account uses two-factor authentication. Please sign in with your password below.",
};

export default function SignInPage() {
  return (
    <Suspense fallback={<div className="min-h-screen flex items-center justify-center bg-cream-50"><Loader2 size={32} className="animate-spin text-gold-700" /></div>}>
      <SignInContent />
    </Suspense>
  );
}

function SignInContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { refresh } = useAuth();
  const emailRecovery = searchParams.get("method") === "email";
  const operatorSignup = searchParams.get("role") === "operator";
  const returnPath = safeAuthNext(searchParams.get("next"));
  const claimFromNext = claimIdFromPath(returnPath);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  // Someone sent here to sign in by email gets only that; Google and the password are one press away.
  const [byEmail, setByEmail] = useState(emailRecovery);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  // A rejected password is also what an unverified account gets; offer the way out right there.
  const [credentialsRejected, setCredentialsRejected] = useState(false);
  const [loading, setLoading] = useState(false);
  const [requires2fa, setRequires2fa] = useState(false);
  const [totpCode, setTotpCode] = useState("");
  const [magicLoading, setMagicLoading] = useState(false);
  const [magicSent, setMagicSent] = useState(false);
  const [magicCooldown, setMagicCooldown] = useState(0);

  useEffect(() => {
    if (magicCooldown <= 0) return;
    const timer = setTimeout(() => setMagicCooldown((remaining) => Math.max(0, remaining - 1)), 1000);
    return () => clearTimeout(timer);
  }, [magicCooldown]);

  useEffect(() => {
    const errorParam = searchParams.get("error");
    if (errorParam) {
      setError(
        OAUTH_ERROR_MESSAGES[errorParam] ||
          "Something went wrong. Please try again."
      );
    }
  }, [searchParams]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (loading || magicLoading) return;
    setError("");
    setCredentialsRejected(false);
    setLoading(true);

    try {
      const res = await fetch("/api/auth/signin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          requires2fa ? { email, password, totpCode } : { email, password }
        ),
      });

      const data = await res.json();

      if (!res.ok) {
        // The account has 2FA enabled — surface the code field and let the
        // user complete the challenge before a session is issued.
        if (data.requires2fa) {
          setRequires2fa(true);
          setError(totpCode ? data.error || "Invalid two-factor code" : "");
          return;
        }
        setError(data.error || "Something went wrong");
        setCredentialsRejected(res.status === 401);
        return;
      }

      await refresh();
      if (returnPath) {
        router.push(returnPath);
        return;
      }
      router.push(data.user.role === "operator" ? "/operator" : "/explore");
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  async function handleMagicLink() {
    if (magicLoading || loading || magicCooldown > 0) return;
    setError("");
    if (!email) {
      setError("Enter your email first, then request a sign-in link.");
      return;
    }
    setMagicLoading(true);
    try {
      const res = await fetch("/api/auth/magic-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, ...(claimFromNext ? { claimListingId: claimFromNext } : returnPath ? { next: returnPath } : {}) }),
      });
      const data = await res.json();
      if (!res.ok || data.ok !== true) {
        setError(data.error || "Could not send a sign-in link.");
        return;
      }
      setMagicSent(true);
      setMagicCooldown(60);
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setMagicLoading(false);
    }
  }

  const signupUrl = new URL("/auth/signup", "https://vakaygo.com");
  if (claimFromNext || operatorSignup) signupUrl.searchParams.set("role", "operator");
  if (claimFromNext) signupUrl.searchParams.set("claim", claimFromNext);
  else if (returnPath) signupUrl.searchParams.set("next", returnPath);
  const signupHref = signupUrl.pathname + signupUrl.search;

  return (
    <main className="min-h-[calc(100dvh_-_var(--privacy-box-room))] bg-cream-50 flex items-center justify-center px-6 py-4">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <Link href="/" className="text-3xl font-bold text-navy-700">
            Vakay<span className="text-gold-700">Go</span>
          </Link>
          <h1
            className="text-2xl font-bold text-navy-700 mt-6"
            style={{ fontFamily: "var(--font-display)" }}
          >
            Welcome back
          </h1>
          <p className="text-navy-400 mt-2">
            {byEmail ? "We'll email you a link that signs you in. No password needed." : "Sign in to your account to continue"}
          </p>
        </div>

        <div className="bg-white rounded-2xl p-8 shadow-[var(--shadow-card)]">
          {error && (
            <div role="alert" className="bg-red-50 text-red-600 text-sm px-4 py-3 rounded-xl mb-6">
              {error}
              {credentialsRejected && !requires2fa && !magicSent && (
                <button
                  type="button"
                  data-testid="signin-link-recovery"
                  onClick={handleMagicLink}
                  disabled={magicLoading || loading || magicCooldown > 0}
                  className="mt-2 block font-semibold text-red-700 underline disabled:opacity-60"
                >
                  {magicCooldown > 0 ? `Try again in ${magicCooldown}s` : "Email me a sign-in link instead"}
                </button>
              )}
            </div>
          )}

          {/* Google OAuth */}
          {!byEmail && <><button type="button" onClick={() => {
            const url = new URL("/api/auth/google", window.location.origin);
            if (operatorSignup) url.searchParams.set("role", "operator");
            if (claimFromNext) url.searchParams.set("claim", claimFromNext);
            else if (returnPath) url.searchParams.set("next", returnPath);
            window.location.assign(url.href);
          }}
            className="w-full flex items-center justify-center gap-3 bg-white border border-cream-300 hover:bg-cream-50 text-navy-700 py-3 rounded-xl font-semibold transition-colors mb-6"
          >
            <svg width="18" height="18" viewBox="0 0 18 18" xmlns="http://www.w3.org/2000/svg">
              <path d="M17.64 9.2c0-.637-.057-1.251-.164-1.84H9v3.481h4.844a4.14 4.14 0 01-1.796 2.716v2.259h2.908c1.702-1.567 2.684-3.875 2.684-6.615z" fill="#4285F4"/>
              <path d="M9 18c2.43 0 4.467-.806 5.956-2.18l-2.908-2.259c-.806.54-1.837.86-3.048.86-2.344 0-4.328-1.584-5.036-3.711H.957v2.332A8.997 8.997 0 009 18z" fill="#34A853"/>
              <path d="M3.964 10.71A5.41 5.41 0 013.682 9c0-.593.102-1.17.282-1.71V4.958H.957A8.996 8.996 0 000 9c0 1.452.348 2.827.957 4.042l3.007-2.332z" fill="#FBBC05"/>
              <path d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0A8.997 8.997 0 00.957 4.958L3.964 7.29C4.672 5.163 6.656 3.58 9 3.58z" fill="#EA4335"/>
            </svg>
            Continue with Google
          </button>

          <div className="flex items-center gap-3 mb-6">
            <div className="flex-1 h-px bg-cream-200" />
            <span className="text-sm text-navy-300">or continue with email</span>
            <div className="flex-1 h-px bg-cream-200" />
          </div></>}

          <form onSubmit={byEmail ? (event) => { event.preventDefault(); void handleMagicLink(); } : handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="signin-email" className="block text-sm font-medium text-navy-600 mb-1.5">
                Email
              </label>
              <input
                type="email" id="signin-email" autoComplete="email"
                required
                value={email}
                disabled={loading || magicLoading}
                onChange={(e) => { setEmail(e.target.value); setMagicSent(false); setMagicCooldown(0); setRequires2fa(false); setTotpCode(""); }}
                className="w-full px-4 py-3 rounded-xl bg-cream-50 text-navy-700 placeholder:text-navy-300 outline-none focus:ring-2 focus:ring-gold-500/50"
                placeholder="you@example.com"
              />
            </div>

            {!byEmail && <div>
              <label htmlFor="signin-password" className="block text-sm font-medium text-navy-600 mb-1.5">
                Password
              </label>
              <div className="relative">
                <input
                  id="signin-password" autoComplete="current-password" type={showPassword ? "text" : "password"}
                  required
                  value={password}
                  disabled={loading || magicLoading}
                  onChange={(e) => { setPassword(e.target.value); setRequires2fa(false); setTotpCode(""); }}
                  className="w-full px-4 py-3 rounded-xl bg-cream-50 text-navy-700 placeholder:text-navy-300 outline-none focus:ring-2 focus:ring-gold-500/50 pr-12"
                  placeholder="Your password"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  aria-pressed={showPassword}
                  className="absolute right-1 top-1/2 -translate-y-1/2 w-10 h-10 flex items-center justify-center text-navy-300 hover:text-navy-500"
                >
                  {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </div>}

            {requires2fa && (
              <div>
                <label htmlFor="signin-totp" className="block text-sm font-medium text-navy-600 mb-1.5">
                  Two-factor code
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  id="signin-totp" autoComplete="one-time-code"
                  required
                  value={totpCode}
                  onChange={(e) =>
                    setTotpCode(e.target.value.replace(/\D/g, "").slice(0, 6))
                  }
                  className="w-full px-4 py-3 rounded-xl bg-cream-50 text-navy-700 placeholder:text-navy-300 outline-none focus:ring-2 focus:ring-gold-500/50 tracking-widest text-center"
                  placeholder="123456"
                  autoFocus
                />
                <p className="text-xs text-navy-400 mt-1.5">
                  Enter the 6-digit code from your authenticator app.
                </p>
              </div>
            )}

            {byEmail ? <button
              type="submit"
              disabled={magicLoading || magicCooldown > 0}
              className="w-full bg-gold-700 hover:bg-gold-800 disabled:opacity-60 text-white py-3 rounded-xl font-semibold transition-colors flex items-center justify-center gap-2"
            >
              {magicLoading ? <Loader2 size={18} className="animate-spin" aria-label="Sending" />
                : magicCooldown > 0 ? `Try again in ${magicCooldown}s` : magicSent ? "Send another sign-in link" : "Email me a sign-in link"}
            </button> : <button
              type="submit"
              disabled={loading || (requires2fa && totpCode.length !== 6)}
              className="w-full bg-gold-700 hover:bg-gold-800 disabled:opacity-60 text-white py-3 rounded-xl font-semibold transition-colors flex items-center justify-center gap-2"
            >
              {loading ? (
                <Loader2 size={18} className="animate-spin" />
              ) : requires2fa ? (
                "Verify & Sign In"
              ) : (
                "Sign In"
              )}
            </button>}
          </form>

          {byEmail && (
            <div className="mt-4 text-center">
              {magicSent && (
                <p role="status" className="mb-3 text-sm text-teal-700 bg-teal-50 rounded-xl px-4 py-3">
                  Check your email. If an account exists, a one-time sign-in link is on its way.
                </p>
              )}
              <button type="button" onClick={() => { setByEmail(false); setError(""); }} className="text-sm text-gold-700 font-semibold hover:text-gold-600">
                Other ways to sign in
              </button>
            </div>
          )}

          {!byEmail && !requires2fa && (
            <div className="mt-4 text-center">
              <p className="mb-3 text-sm text-navy-500">Email not verified, or cannot use your password? Enter your email above and request a sign-in link to verify your inbox.</p>
              {magicSent && (
                <p className="text-sm text-teal-700 bg-teal-50 rounded-xl px-4 py-3">
                  Check your email — if an account exists, a one-time sign-in link is on its way.
                </p>
              )}
                <button
                  type="button"
                  onClick={handleMagicLink}
                  disabled={magicLoading || loading || magicCooldown > 0}
                  className="text-sm text-gold-700 font-semibold hover:text-gold-600 disabled:opacity-60 inline-flex items-center gap-2"
                >
                  {magicLoading && <Loader2 size={14} className="animate-spin" />}
                  {magicCooldown > 0 ? `Try again in ${magicCooldown}s` : magicSent ? "Send another sign-in link" : "Email me a sign-in link"}
                </button>
            </div>
          )}
        </div>

        <p className="text-center text-navy-400 text-sm mt-6">
          Don&apos;t have an account?{" "}
          <Link href={signupHref} className="text-gold-700 font-semibold hover:text-gold-600">
            Sign up
          </Link>
        </p>
      </div>
    </main>
  );
}
