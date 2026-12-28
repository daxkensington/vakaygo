import { and, asc, eq, gt, notExists } from "drizzle-orm";
import { z } from "zod";
import { outreachEmailSuppressions, regionalInterest as table } from "@/drizzle/schema";
import { createDb } from "@/server/db";
import { regionalMarkets, regionalSlugs, type RegionalMarket } from "@/lib/regional-registration";
import { checkRecipientSendingWindow, isRestDay } from "@/lib/outreach-timezone";
import { withinOperatorHours } from "@/lib/outreach-campaign-policy";

// Consent is specific to this destination and setup by email during local working hours.
// It grants no permission for a newsletter, claim invitation or another market.
const version = "regional-setup-v1";
const label = z.string().trim().min(1).regex(/^[^\p{Cc}\p{Zl}\p{Zp}]+$/u);
export const regionalRequest = z.strictObject({
  market: z.enum(regionalSlugs),
  language: z.enum(["en", "th", "id", "vi"]),
  source: z.enum(["direct", "partner", "referral"]),
  service: z.enum(["stay", "tour", "excursion", "dining", "spa", "transport", "transfer", "other"]),
  name: label.max(120), businessName: label.max(200),
  email: z.string().trim().max(254).email().toLowerCase(),
  consent: z.literal(true), website: z.string().max(200).optional(),
}).refine(r => r.language === "en" || regionalMarkets[r.market].language === r.language);

export async function registerRegionalInterest(request: z.infer<typeof regionalRequest>) {
  const { market, language, source, name, businessName, service, email } = request;
  await createDb().insert(table).values({
    market, language, source, name, businessName, service, email, consentVersion: version,
  }).onConflictDoNothing({ target: [table.market, table.email] });
}

export function regionalWindow(market: RegionalMarket, now: Date) {
  const zone = regionalMarkets[market].timeZone;
  // The shared outreach clock falls back to New York for unknown zones. Private
  // registration details must stay hidden if we cannot determine local time.
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
  } catch {
    return { open: false, localTime: "Unavailable", remainingMs: 0 };
  }
  const local = checkRecipientSendingWindow({ timeZoneOverride: zone }, now);
  const open = local.allowed && withinOperatorHours(local.localHour, local.localMinute) && !isRestDay(now, zone);
  // Calculate from local minutes, including half-hour offsets. Recheck on refresh.
  const remaining = ((17 - local.localHour) * 60 - local.localMinute) * 60000 -
    now.getUTCSeconds() * 1000 - now.getUTCMilliseconds();
  return { open, localTime: local.localTimeFormatted, remainingMs: open ? remaining : 0 };
}

const pageSize = 50;
export async function getRegionalInterest(market: RegionalMarket, after: number) {
  const db = createDb();
  const rows = await db.select({
    id: table.id, name: table.name, business: table.businessName, email: table.email,
    language: table.language, service: table.service, source: table.source, createdAt: table.createdAt,
  }).from(table).where(and(eq(table.market, market), eq(table.consentVersion, version), gt(table.id, after),
    notExists(db.select({ id: outreachEmailSuppressions.recipient }).from(outreachEmailSuppressions)
      .where(eq(outreachEmailSuppressions.recipient, table.email))),
  )).orderBy(asc(table.id)).limit(pageSize + 1);
  const window = regionalWindow(market, new Date());
  const requests = rows.slice(0, pageSize).map(({ name, business, email, ...item }) => ({
    ...item, contact: window.open ? { name, business, email } : null,
  }));
  return { market, ...window, requests, next: rows.length > pageSize ? rows[pageSize - 1].id : null };
}
