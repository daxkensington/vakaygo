import crypto from "crypto";
import { neon } from "@neondatabase/serverless";
import { deliverClaimInvitation } from "@/server/outreach-campaign-send";
import { claimInvitationUrl, unsubscribeInvitationUrl } from "@/server/outreach-attribution";
import { safeWebUrl } from "@/lib/listing-structured-data";
import { isListingId } from "@/lib/listing-interest";
import { OPERATING_BUSINESS } from "@/lib/brand";
import { buildInvitationMessage, type InvitationInquiry } from "@/lib/outreach-invitation-copy";
import { openInquirySql } from "@/lib/inquiry-relay";
import { issueInquiryAnswerUrl } from "@/server/inquiry-answer";
import { isValidBusinessEmail } from "@/lib/outreach-email-validation";
import { evaluateOutreachCountryGate, requiresSolicitationNotice, type OutreachPermissionRecord } from "@/lib/outreach-country-policy";

export { isValidBusinessEmail };


const PREFERRED_LOCAL_PREFIXES = [
  "bookings",
  "booking",
  "reservations",
  "reserve",
  "info",
  "hello",
  "contact",
  "charters",
  "tours",
  "concierge",
  "frontdesk",
  "stay",
  "welcome",
  "admin",
  "office",
  "sales",
  "inquiries",
  "enquiries",
];

function getHmacSecret(): string {
  const secret = process.env.AUTH_SECRET || process.env.CRON_SECRET;
  if (secret) return secret;
  if (process.env.NODE_ENV === "test") return "vakaygo-outreach-test-secret";
  throw new Error("AUTH_SECRET or CRON_SECRET must be configured for outreach tokens");
}

export function createOutreachUnsubscribeToken(listingId: string): string {
  return crypto
    .createHmac("sha256", getHmacSecret())
    .update(`outreach-unsub:${listingId}`)
    .digest("hex");
}

export function verifyOutreachUnsubscribeToken(listingId: string, token: string): boolean {
  if (!isListingId(listingId) || typeof token !== "string" || !/^[0-9a-f]{64}$/i.test(token)) {
    return false;
  }
  const expected = createOutreachUnsubscribeToken(listingId);
  try {
    return crypto.timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(token.toLowerCase(), "hex"));
  } catch {
    return false;
  }
}

function decodeCfEmail(hex: string): string {
  try {
    const r = parseInt(hex.slice(0, 2), 16);
    let email = "";
    for (let n = 2; n < hex.length; n += 2) {
      const charCode = parseInt(hex.slice(n, n + 2), 16) ^ r;
      email += String.fromCharCode(charCode);
    }
    return email;
  } catch {
    return "";
  }
}

export function extractBusinessEmailsFromHtml(html: string, websiteUrl?: string | null): string[] {
  if (!html || typeof html !== "string") return [];

  let siteDomain = "";
  if (websiteUrl) {
    try {
      siteDomain = new URL(websiteUrl).hostname.toLowerCase().replace(/^www\./, "");
    } catch {
      siteDomain = "";
    }
  }

  const candidates = new Map<string, number>();
  const onSiteDomain = (domain: string) => !!siteDomain
    && (domain === siteDomain || domain.endsWith(`.${siteDomain}`) || siteDomain.endsWith(`.${domain}`));

  // What a visitor can read. Scripts, styles, comments, hidden page details (the author's login)
  // and form samples also hold addresses, but those belong to whoever made the font, the theme,
  // the page or the form. Structured data and descriptions stay: there a business describes itself.
  const readable = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, " ")
    .replace(/<meta\b(?![^>]*\bdescription\b)[^>]*>/gi, " ")
    .replace(/<script\b(?![^>]*application\/ld\+json)[^>]*>[\s\S]*?<\/script\s*>/gi, " ")
    .replace(/\splaceholder\s*=\s*(?:"[^"]*"|'[^']*')/gi, " ");

  const recordCandidate = (raw: string, bonus: number, onlyOnSiteDomain = false) => {
    let decoded = raw;
    try {
      decoded = decodeURIComponent(raw);
    } catch {
      // ignore malformed URI sequence
    }
    const cleaned = decoded
      .replace(/^mailto:/i, "")
      .replace(/\\u0040/gi, "@")
      .replace(/&#64;/g, "@")
      .replace(/&#46;/g, ".")
      .split(/[?&"'\s<>(),;]/)[0]
      .replace(/[.:,;]+$/, "")
      .trim()
      .toLowerCase();

    if (!isValidBusinessEmail(cleaned)) return;

    const [local, domain] = cleaned.split("@");
    if (onlyOnSiteDomain && !onSiteDomain(domain)) return;
    let score = bonus;

    if (onSiteDomain(domain)) {
      score += 50;
    }

    const prefixRank = PREFERRED_LOCAL_PREFIXES.findIndex((p) => local === p || local.startsWith(p));
    if (prefixRank !== -1) {
      score += 30 - prefixRank;
    }

    const prev = candidates.get(cleaned) ?? -999;
    if (score > prev) {
      candidates.set(cleaned, score);
    }
  };

  // 1. Cloudflare email-protection (data-cfemail and /cdn-cgi/l/email-protection#...)
  const cfRegex = /(?:data-cfemail=["']|\/cdn-cgi\/l\/email-protection#)([0-9a-fA-F]{10,200})/g;
  let match: RegExpExecArray | null;
  while ((match = cfRegex.exec(readable)) !== null) {
    const cfDecoded = decodeCfEmail(match[1]);
    if (cfDecoded) recordCandidate(cfDecoded, 45);
  }

  // 2. High-signal mailto: links
  const mailtoRegex = /mailto:([^\s"'<>?#]+)/gi;
  while ((match = mailtoRegex.exec(readable)) !== null) {
    recordCandidate(match[1], 40);
  }

  // 3. Obfuscated [at] / (at) addresses
  const obfRegex = /\b([a-zA-Z0-9._%+-]{1,64})\s*(?:\[at\]|\(at\))\s*([a-zA-Z0-9.-]{1,190})\s*(?:\[dot\]|\(dot\)|\.)\s*([a-zA-Z]{2,24})\b/gi;
  while ((match = obfRegex.exec(readable)) !== null) {
    recordCandidate(`${match[1]}@${match[2]}.${match[3]}`, 30);
  }

  // 4. Plain email addresses: anywhere a visitor can read them, and in code (many site
  // builders keep the page text there) only when they are on the site's own domain.
  for (const [text, onlyOnSiteDomain] of [[readable, false], [html, true]] as const) {
    // Undo script escapes first: "\\ninfo@hotel.com" holds info@, not ninfo@.
    const normalized = text.replace(/&#64;/g, "@").replace(/&#46;/g, ".")
      .replace(/\\+u([0-9a-f]{4})/gi, (_, code: string) => String.fromCharCode(parseInt(code, 16)))
      .replace(/\\+[nrt]/g, " ");
    const emailRegex = /\b([a-zA-Z0-9._%+-]{1,64}@[a-zA-Z0-9.-]{1,190}\.[a-zA-Z]{2,24})\b/g;
    while ((match = emailRegex.exec(normalized)) !== null) {
      recordCandidate(match[1], 10, onlyOnSiteDomain);
    }
  }

  return Array.from(candidates.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([email]) => email);
}

function isSafePublicWebsite(urlStr: string): boolean {
  try {
    const parsed = new URL(urlStr);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      host.endsWith(".invalid") ||
      /^(127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2[0-9]|3[0-1])\.)/.test(host) ||
      host.startsWith("[")
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function fetchHtmlWithTimeout(url: string, timeoutMs = 4500): Promise<string | null> {
  if (!isSafePublicWebsite(url)) return null;
  try {
    const res = await fetch(url, {
      method: "GET",
      redirect: "follow",
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; VakayGoDirectory/1.0; +https://vakaygo.com/for-businesses)",
        Accept: "text/html,application/xhtml+xml",
      },
    });
    if (!res.ok) return null;
    const contentType = res.headers.get("content-type") || "";
    if (!contentType.includes("text/html") && !contentType.includes("application/xhtml+xml")) {
      return null;
    }
    const text = await res.text();
    return text.slice(0, 2_000_000);
  } catch {
    return null;
  }
}

export async function enrichListingContactEmail(listingId: string): Promise<{
  email: string | null;
  enriched: boolean;
  source: "existing" | "website" | "none";
}> {
  if (!isListingId(listingId) || !process.env.DATABASE_URL) {
    return { email: null, enriched: false, source: "none" };
  }

  const db = neon(process.env.DATABASE_URL);
  const [row] = await db.query(
    `SELECT id, type_data->>'email' AS email, type_data->>'website' AS website
     FROM listings WHERE id = $1 LIMIT 1`,
    [listingId]
  );

  if (!row) return { email: null, enriched: false, source: "none" };
  if (isValidBusinessEmail(row.email)) {
    return { email: row.email.trim().toLowerCase(), enriched: false, source: "existing" };
  }

  const website = safeWebUrl(row.website);
  if (!website || !isSafePublicWebsite(website)) {
    return { email: null, enriched: false, source: "none" };
  }

  const homeHtml = await fetchHtmlWithTimeout(website, 4500);
  let emails = homeHtml ? extractBusinessEmailsFromHtml(homeHtml, website) : [];

  if (emails.length === 0) {
    try {
      const origin = new URL(website).origin;
      for (const path of ["/contact", "/contact-us", "/about"]) {
        const subHtml = await fetchHtmlWithTimeout(`${origin}${path}`, 3500);
        if (subHtml) {
          emails = extractBusinessEmailsFromHtml(subHtml, website);
          if (emails.length > 0) break;
        }
      }
    } catch {
      // ignore invalid URLs
    }
  }

  const bestEmail = emails[0] || null;
  if (!bestEmail) {
    return { email: null, enriched: false, source: "none" };
  }

  await db.query(
    `UPDATE listings
     SET type_data = jsonb_set(
       jsonb_set(coalesce(type_data::jsonb, '{}'::jsonb), '{email}', to_jsonb($2::text), true),
       '{emailSource}', '"website_auto"'::jsonb, true
     )::json,
     updated_at = now()
     WHERE id = $1`,
    [listingId, bestEmail]
  );

  return { email: bestEmail, enriched: true, source: "website" };
}

/** All callers, including admins and traveler-interest handlers, share the same delivery gates. */
export async function sendBusinessInterestOutreachEmail(
  listingId: string,
  // Kept for existing callers only. No legacy option can bypass campaign policy,
  // replace a recipient, trigger scraping or force a second invitation.
  _options?: {
    force?: boolean;
    bypassQuietHours?: boolean;
    triggeredBy?: "traveler_interest" | "traveler_inquiry" | "admin" | "cron";
    recipientOverride?: string;
    markStatusContacted?: boolean;
  }
): Promise<{ sent: boolean; email?: string; reason?: string; attemptId?: string }> {
  if (!isListingId(listingId) || !process.env.DATABASE_URL) {
    return { sent: false, reason: "invalid_listing" };
  }

  const db = neon(process.env.DATABASE_URL);
  // One read. The address-level history check keeps a business that was already
  // emailed (or opted out) for one listing from being invited again for another.
  const [row] = await db.query(
    `SELECT l.id, l.title, l.slug AS "listingSlug", l.status AS "listingStatus", l.type_data->>'email' AS email,
            i.slug AS "islandSlug", i.name AS "islandName", i.country AS "islandCountry",
            i.is_active AS "islandActive", o.status AS "outreachStatus", o.contacted_at AS "contactedAt",
            vakaygo_listing_claim_verified(l.id) AS "claimVerified",
            (SELECT json_build_object('id',q.id,'startDate',q.start_date::text,'endDate',q.end_date::text,'partySize',q.party_size)
               FROM listing_inquiries q WHERE q.listing_id=l.id AND ${openInquirySql("q")}
              ORDER BY q.created_at DESC LIMIT 1) AS "openInquiry",
            (SELECT coalesce(json_agg(json_build_object('kind',p.permission_kind,'country',p.recipient_country)),'[]'::json)
               FROM outreach_recipient_consents p JOIN outreach_campaign_control cc ON cc.id=true AND cc.provider=p.provider
              WHERE p.listing_id=l.id AND p.recipient_email=lower(btrim(l.type_data->>'email'))
                AND p.revoked_at IS NULL AND p.granted_at<=now()) AS permissions,
            EXISTS(SELECT 1 FROM business_outreach lo JOIN listings ll ON ll.id=lo.listing_id
              WHERE lo.listing_id<>l.id AND (lo.status='do_not_contact' OR lo.contacted_at IS NOT NULL)
                AND (lower(btrim(ll.type_data->>'email'))=lower(btrim(l.type_data->>'email'))
                  OR lower(btrim(l.type_data->>'email')) IN (SELECT lower(m[1])
                    FROM regexp_matches(lo.notes,'Claim invitation emailed to ([^[:space:]]+)','g') m))) AS "addressAlreadyContacted"
       FROM listings l
       JOIN islands i ON i.id=l.island_id
       LEFT JOIN business_outreach o ON o.listing_id=l.id
      WHERE l.id=$1 LIMIT 1`,
    [listingId]
  );
  if (!row || row.listingStatus !== "active" || row.islandActive !== true) {
    return { sent: false, reason: "listing_inactive" };
  }
  if (row.claimVerified !== false) return { sent: false, reason: "listing_already_claimed" };
  if (row.outreachStatus === "do_not_contact") return { sent: false, reason: "suppressed" };
  if (row.contactedAt) return { sent: false, reason: "already_contacted" };
  if (!isValidBusinessEmail(row.email)) return { sent: false, reason: "no_email_on_file" };
  if (row.addressAlreadyContacted === true) return { sent: false, reason: "address_already_contacted" };

  // An open traveler inquiry changes what the one invitation says, never whether
  // it may be sent. Only dates and party size are read.
  const rawInquiry = row.openInquiry && typeof row.openInquiry === "object" ? row.openInquiry as Record<string, unknown> : null;
  const openInquiry: InvitationInquiry | null = rawInquiry ? {
    startDate: typeof rawInquiry.startDate === "string" ? rawInquiry.startDate : null,
    endDate: typeof rawInquiry.endDate === "string" ? rawInquiry.endDate : null,
    partySize: typeof rawInquiry.partySize === "number" ? rawInquiry.partySize : null,
  } : null;
  const openInquiryId = rawInquiry && typeof rawInquiry.id === "string" ? rawInquiry.id : null;

  // Country policy applies to every caller before an attempt is reserved, so a
  // refused destination never consumes the one-invitation-per-address slot.
  const islandSlug = String(row.islandSlug || "");
  const countryGate = evaluateOutreachCountryGate({
    islandSlug,
    permissions: Array.isArray(row.permissions) ? row.permissions as OutreachPermissionRecord[] : [],
  });
  if (!countryGate.allowed) return { sent: false, reason: countryGate.reason };

  // Existing contact data is evidence, not permission. The delivery helper
  // rechecks recipient consent, suppression, caps, local hours and transport
  // configuration, and atomically reserves the single durable attempt.
  const recipient = row.email.trim().toLowerCase();
  if (_options?.recipientOverride && _options.recipientOverride.trim().toLowerCase() !== recipient) {
    return { sent: false, reason: "recipient_override_not_supported" };
  }
  // The private page where the business answers the inquiry. It is issued only
  // once every gate above has passed, and its absence never blocks the message.
  if (openInquiry && openInquiryId) {
    openInquiry.answerUrl = await issueInquiryAnswerUrl(openInquiryId, (text, params) => db.query(text, params)).catch(() => null);
  }
  return deliverClaimInvitation({
    listingId,
    recipient,
    islandSlug,
    islandCountry: String(row.islandCountry || ""),
    buildMessage: (attemptId: string) => {
      const claimUrl = claimInvitationUrl(attemptId, listingId);
      const unsubscribeUrl = unsubscribeInvitationUrl(attemptId);
      const postalAddress = process.env.OUTREACH_SENDER_POSTAL_ADDRESS?.trim();
      if (!postalAddress || postalAddress.length < 8) throw new Error("Sender postal address is required");
      const title = String(row.title || "").replace(/[\r\n]+/g, " ").trim().slice(0, 160);
      const island = String(row.islandName || "").replace(/[\r\n]+/g, " ").trim().slice(0, 100);
      if (!title || !island) throw new Error("Listing name and destination are required");
      const listingSlug = String(row.listingSlug || "");
      const listingUrl = /^[a-z0-9-]{1,200}$/.test(islandSlug) && /^[a-z0-9-]{1,200}$/.test(listingSlug)
        ? `https://vakaygo.com/${islandSlug}/${listingSlug}` : null;
      // Copy in the language businesses at the destination use; US law (CAN-SPAM)
      // requires a commercial message to say that it is one (lib/outreach-invitation-copy.ts).
      const { subject, text, html } = buildInvitationMessage({
        title, island, islandSlug, listingUrl, claimUrl, unsubscribeUrl,
        operator: OPERATING_BUSINESS, postalAddress, solicitationRequired: requiresSolicitationNotice(islandSlug),
        inquiry: openInquiry,
      });
      return { subject, text, html };
    },
  });
}
