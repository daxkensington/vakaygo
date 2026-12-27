import { z } from "zod";
import { comparableBusinessName } from "../../lib/listing-import-guards";
import { importSlug, isImportType, IMPORTS_PER_MONTH, IMPORTS_PER_RUN } from "../../lib/listing-import-copy";

const slug = z.string().max(128).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const name = z.string().trim().min(1).max(256);
const timezone = z.string().max(64).refine(zone => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return zone.includes("/");
  } catch { return false; }
}, "Expected an IANA time zone");

const market = z.strictObject({
  slug, name, country: name.max(128), region: name.max(128), timezone,
  iso: z.string().regex(/^[A-Z]{2}$/),
  currency: z.string().regex(/^[A-Z]{3}$/),
  is_active: z.literal(false),
});
const prospect = z.strictObject({
  destination_slug: slug, name, type: z.string().refine(isImportType),
  source: z.url({ protocol: /^https$/ }).refine(value => {
    try {
      const url = new URL(value);
      return !url.username && !url.password;
    } catch { return false; }
  }),
});

export const reviewFile = z.strictObject({
  asOf: z.iso.date(), mode: z.literal("private_review"),
  outreach: z.literal(false), bookings: z.literal(false), marketStatus: z.literal("inactive"),
  markets: z.array(market).min(1),
  candidates: z.array(prospect.extend({
    status: z.literal("review"), place_id: z.string().trim().min(1).max(256),
    position: z.number().int().positive(),
  })),
  unresolved: z.array(prospect.extend({ reason: name })),
}).superRefine((plan, ctx) => {
  const known = new Set(plan.markets.map(m => m.slug));
  if (known.size !== plan.markets.length) ctx.addIssue({ code: "custom", message: "Repeated market" });
  const positions = new Set(plan.candidates.map(c => c.position));
  if (positions.size !== plan.candidates.length) ctx.addIssue({ code: "custom", message: "Repeated position" });
  for (const entry of [...plan.candidates, ...plan.unresolved]) {
    if (!known.has(entry.destination_slug)) ctx.addIssue({ code: "custom", message: "Missing market" });
  }
});

type Snapshot = {
  markets: { name: string; slug: string }[];
  listings: { title: string; website: string | null; gid: string | null; pid: string | null }[];
  queue: { place_id: string; status: string }[];
};

function domain(url: string | null) {
  if (!url) return "";
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return ""; }
}

function repeated(values: string[]) {
  const seen = new Set<string>(), duplicates = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) duplicates.add(value);
    seen.add(value);
  }
  return duplicates;
}

/** A possible match calls for review. No result from this report authorizes an import. */
export function reviewExpansion(plan: z.infer<typeof reviewFile>, db: Snapshot) {
  const marketSlugs = new Set(db.markets.map(x => x.slug));
  const marketNames = new Set(db.markets.map(x => comparableBusinessName(x.name)));
  const duplicateMarkets = repeated(plan.markets.map(x => comparableBusinessName(x.name)));
  const collisions = plan.markets.filter(m => marketSlugs.has(m.slug) ||
    marketNames.has(comparableBusinessName(m.name)) || duplicateMarkets.has(comparableBusinessName(m.name)));
  const taken = new Set(db.listings.flatMap(x => [x.gid, x.pid]).filter(Boolean));
  const queued = new Set(db.queue.map(x => x.place_id));
  const listedNames = new Set(db.listings.map(x => comparableBusinessName(x.title)));
  const listedDomains = new Set(db.listings.map(x => domain(x.website)).filter(Boolean));
  const all = [...plan.candidates, ...plan.unresolved];
  const duplicatePlaces = repeated(plan.candidates.map(x => x.place_id));
  const duplicateNames = repeated(all.map(x => comparableBusinessName(x.name)));
  const duplicateDomains = repeated(all.map(x => domain(x.source)));
  const conflicts = plan.candidates.flatMap(item => {
    const issues: string[] = [];
    const key = comparableBusinessName(item.name), host = domain(item.source);
    if (collisions.some(m => m.slug === item.destination_slug)) issues.push("existing or repeated destination");
    if (importSlug(item.name).length < 2) issues.push("name needs a usable slug");
    if (taken.has(item.place_id)) issues.push("listed place");
    if (queued.has(item.place_id)) issues.push("queued place");
    if (listedNames.has(key)) issues.push("listed name");
    if (listedDomains.has(host)) issues.push("listed website");
    if (duplicatePlaces.has(item.place_id)) issues.push("repeated place");
    if (duplicateNames.has(key)) issues.push("repeated name");
    if (duplicateDomains.has(host)) issues.push("shared website");
    return issues.length ? [{ position: item.position, issues }] : [];
  });
  return {
    destinations: plan.markets.length, destinationConflicts: collisions.map(m => m.slug),
    candidates: plan.candidates.length, unresolved: plan.unresolved.length, conflicts,
    listingsChecked: db.listings.length, queueChecked: db.queue.length,
    waiting: db.queue.filter(x => x.status === "waiting").length,
    perRun: IMPORTS_PER_RUN, perMonth: IMPORTS_PER_MONTH,
    minimumRuns: Math.ceil((plan.candidates.length - conflicts.length) / IMPORTS_PER_RUN),
  };
}
