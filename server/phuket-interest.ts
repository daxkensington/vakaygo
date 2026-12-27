import { and, asc, eq, gt, like, notExists, sql } from "drizzle-orm";
import { z } from "zod";
import { outreachEmailSuppressions, waitlist } from "@/drizzle/schema";
import { createDb } from "@/server/db";
import { checkCampaignSendingWindow } from "@/lib/outreach-campaign-policy";

// Only this form may write this source. Version 1 records consent to follow up
// by email about Phuket setup, weekdays 09:00–17:00 Bangkok time. It is not
// permission to add the address to the claim campaign or a newsletter.
const prefix = "phuket-v1:";
const service = z.enum(["transfer", "tour", "other"]);
const language = z.enum(["en", "th"]);
const channel = z.enum(["direct", "partner", "referral"]);
const name = z.string().trim().min(1).regex(/^[^\p{Cc}\p{Zl}\p{Zp}]+$/u);
export const pilotRequest = z.object({
  name: name.max(120), businessName: name.max(200),
  email: z.string().trim().max(254).email().toLowerCase(),
  service, language, source: channel, consent: z.literal(true),
  website: z.string().max(200).optional(),
}).strict();

export async function registerInterest(form: z.infer<typeof pilotRequest>) {
  // The first registration wins. A public request must never edit an existing
  // waitlist record, even when the visitor supplies the same email address.
  await createDb().insert(waitlist).values({
    type: "operator", island: "phuket", name: form.name, businessName: form.businessName,
    email: form.email, source: prefix + [form.language, form.service, form.source].join(":"),
  }).onConflictDoNothing({ target: waitlist.email });
}

const details = z.tuple([language, service, channel]);
const pageSize = 50;

export async function phuketInterest(after: number) {
  const db = createDb();
  const rows = await db.select({
    id: waitlist.id, business: waitlist.businessName, email: waitlist.email, name: waitlist.name,
    source: waitlist.source, createdAt: waitlist.createdAt,
  }).from(waitlist).where(and(
    eq(waitlist.type, "operator"), eq(waitlist.island, "phuket"), like(waitlist.source, prefix + "%"),
    gt(waitlist.id, after),
    notExists(db.select({ one: sql<number>`1` }).from(outreachEmailSuppressions)
      .where(eq(outreachEmailSuppressions.recipient, waitlist.email))),
  )).orderBy(asc(waitlist.id)).limit(pageSize + 1);
  const now = new Date();
  const window = checkCampaignSendingWindow("phuket", now);
  const requests = rows.slice(0, pageSize).flatMap(row => {
    const parsed = details.safeParse(row.source?.slice(prefix.length).split(":"));
    if (!parsed.success) return [];
    const [language, service, source] = parsed.data;
    return [{
      id: row.id, business: row.business, createdAt: row.createdAt, language, service, source,
      ...(window.allowed ? { contact: { name: row.name, email: row.email } } : {}),
    }];
  });
  return { requests, asOf: now, localTime: window.localTime, open: window.allowed,
    next: rows.length > pageSize ? rows[pageSize - 1].id : null };
}
