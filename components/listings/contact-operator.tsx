"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/lib/auth-context";
import { safeAuthNext } from "@/lib/auth-return";
import { MAX_MESSAGE_LENGTH } from "@/lib/message-input";
import { localDateInputValue } from "@/lib/listing-capacity";
import { formatBookingDate } from "@/lib/booking-time";
import { MessageCircle, Send, Loader2, X } from "lucide-react";

type ContactOperatorProps = {
  operatorId: string;
  operatorName: string;
  listingId: string;
  listingTitle: string;
  listingPath?: string;
  priceRequest?: boolean;
};

export function ContactOperator(props: ContactOperatorProps) {
  const { user } = useAuth();
  return <ContactOperatorForm key={`${user?.id || "guest"}:${props.operatorId}:${props.listingId}`} {...props} />;
}

function ContactOperatorForm({ operatorId, operatorName, listingId, listingTitle, listingPath, priceRequest }: ContactOperatorProps) {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  // Keep the draft intact while a tab-focus eligibility recheck runs.
  const [askingPrice, setAskingPrice] = useState(false);
  const [date, setDate] = useState("");
  const [guests, setGuests] = useState("1");
  const requestText = askingPrice
    ? `Could you confirm the current price and availability for ${guests} ${guests === "1" ? "guest" : "guests"}${date ? " on " + formatBookingDate(date) : " (flexible dates)"}?`
    : "";
  const content = [requestText, message.trim()].filter(Boolean).join("\n");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [authExpired, setAuthExpired] = useState(false);
  const messageId = useId();
  const messageInput = useRef<HTMLTextAreaElement>(null);
  const openButton = useRef<HTMLButtonElement>(null);
  const pending = useRef(false);
  const attempt = useRef<{ content: string; id: string } | null>(null);
  const controller = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const returnPath = safeAuthNext(listingPath);
  const signInHref = returnPath
    ? `/auth/signin?next=${encodeURIComponent(returnPath)}`
    : "/auth/signin";

  useEffect(() => {
    if (open) messageInput.current?.focus();
  }, [open]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; controller.current?.abort(); }; }, []);

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    if (!content || content.length > MAX_MESSAGE_LENGTH || !user || pending.current) return;
    pending.current = true;
    if (attempt.current?.content !== content) attempt.current = { content, id: crypto.randomUUID() };
    controller.current = new AbortController();
    setSending(true);
    setError(null);
    setAuthExpired(false);

    try {
      const res = await fetch("/api/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.any([controller.current.signal, AbortSignal.timeout(20000)]),
        body: JSON.stringify({
          receiverId: operatorId,
          content,
          listingId,
          clientMessageId: attempt.current.id,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!mounted.current) return;
      if (res.ok && data.message?.id) {
        setSent(true);
        setMessage("");
      } else {
        setAuthExpired(res.status === 401);
        setError(res.status === 401
          ? "Your session has expired. Sign in again to send your message."
          : res.status === 429
            ? "Too many messages. Please wait a moment and try again."
            : data.error || "Your message could not be sent. Please try again.");
      }
    } catch {
      if (mounted.current) setError("Your message could not be sent. Check your connection and try again.");
    } finally {
      pending.current = false;
      if (mounted.current) setSending(false);
    }
  }

  if (!user) {
    return (
      <Link
        href={signInHref}
        rel="nofollow"
        className="flex items-center gap-2 bg-white hover:bg-cream-50 text-navy-600 px-5 py-3 rounded-xl font-semibold shadow-[var(--shadow-card)] transition-colors w-full justify-center"
      >
        <MessageCircle size={18} />
        {priceRequest ? "Sign in to ask for a price" : "Sign in to message operator"}
      </Link>
    );
  }

  if (user.id === operatorId) return <Link href="/messages" className="font-semibold text-gold-700 underline">Open your business inbox</Link>;
  if (user.emailVerified === false) return <p className="text-sm text-navy-600"><Link href={`/auth/verify-email${returnPath ? `?next=${encodeURIComponent(returnPath)}` : ""}`} className="font-semibold text-gold-700 underline">Verify your email</Link> before messaging this business.</p>;

  if (sent) {
    return (
      <div role="status" className="bg-teal-50 text-teal-700 px-5 py-3 rounded-xl text-sm font-medium text-center">
        Message sent to {operatorName}.{" "}
        <Link href={`/messages?with=${encodeURIComponent(operatorId)}`} className="font-semibold underline">Check your inbox for replies</Link>.
      </div>
    );
  }

  return (
    <div>
      {!open ? (
        <button
          ref={openButton}
          type="button"
          onClick={() => { setAskingPrice(priceRequest === true); setOpen(true); }}
          className="flex items-center gap-2 bg-white hover:bg-cream-50 text-navy-600 px-5 py-3 rounded-xl font-semibold shadow-[var(--shadow-card)] transition-colors w-full justify-center"
        >
          <MessageCircle size={18} />
          {priceRequest ? "Ask for a price" : `Message ${operatorName}`}
        </button>
      ) : (
        <div className="bg-white rounded-xl shadow-[var(--shadow-card)] p-4">
          <div className="flex items-center justify-between mb-3">
            <p className="text-sm font-semibold text-navy-700">
              Message about {listingTitle}
            </p>
            <button type="button" aria-label="Close message form" disabled={sending} onClick={() => {
              setOpen(false);
              requestAnimationFrame(() => openButton.current?.focus());
            }} className="text-navy-300 hover:text-navy-500 disabled:opacity-50">
              <X size={16} />
            </button>
          </div>
          <form onSubmit={handleSend}>
            {askingPrice && <>
              <div className="mb-3 grid gap-3 sm:grid-cols-2">
                <label className="text-sm font-medium text-navy-600">Preferred date (optional)
                  <input type="date" min={localDateInputValue(new Date())} value={date} disabled={sending}
                    onChange={event => setDate(event.target.value)} className="mt-1 block w-full rounded-xl border border-cream-300 p-3 text-base" />
                </label>
                <label className="text-sm font-medium text-navy-600">Guests
                  <input type="number" min={1} max={100} required value={guests} disabled={sending}
                    onChange={event => setGuests(event.target.value)} className="mt-1 block w-full rounded-xl border border-cream-300 p-3 text-base" />
                </label>
              </div>
              <p className="mb-3 rounded-xl bg-teal-50 p-3 text-sm text-navy-700">{requestText}</p>
            </>}
            <label htmlFor={messageId} className="block mb-2 text-sm font-medium text-navy-600">{askingPrice ? "Additional details (optional)" : "Your message"}</label>
            <textarea
              ref={messageInput}
              id={messageId}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              rows={3}
              maxLength={askingPrice ? MAX_MESSAGE_LENGTH - 140 : MAX_MESSAGE_LENGTH}
              disabled={sending}
              aria-describedby={`${messageId}-notice${error ? ` ${messageId}-error` : ""}`}
              placeholder={askingPrice ? "Add a return date, preferred time or other details" : "Hi, I have a question about this listing..."}
              className="w-full px-3 py-2.5 rounded-lg bg-cream-50 text-navy-700 placeholder:text-navy-300 outline-none text-sm resize-none focus:ring-2 focus:ring-gold-500/50"
            />
            <p id={`${messageId}-notice`} className="mt-2 text-xs text-navy-400">
              Sending a message does not reserve anything or create a booking. For your safety, phone numbers, emails, and external links are hidden until a booking is confirmed.
            </p>
            {error && <p id={`${messageId}-error`} role="alert" className="mt-2 text-sm text-red-600">{error}{authExpired && <> <Link href={signInHref} className="font-semibold underline">Sign in</Link></>}</p>}
            <button
              type="submit"
              disabled={sending || !content || content.length > MAX_MESSAGE_LENGTH}
              className="mt-2 w-full bg-gold-700 hover:bg-gold-800 disabled:opacity-50 text-white py-2.5 rounded-lg font-semibold text-sm flex items-center justify-center gap-2 transition-colors"
            >
              {sending ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
              {sending ? "Sending message..." : askingPrice ? "Send price request" : "Send Message"}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
