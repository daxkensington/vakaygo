/**
 * Checks shared by the listing import and enrichment scripts and the enrich
 * cron, so the data problems repaired by scripts/repair/ cannot come back:
 * - a Google place ID belongs to one listing per destination and type;
 * - a point on the synthetic coordinate grid is not a real location;
 * - a business Google reports as permanently closed is paused, not listed.
 */

/** The synthetic grid seen on imported Bonaire hotels: latitudes end ...452/...952, longitudes ...145/...645. */
export function hasSyntheticGridSignature(latitude: string | number | null | undefined, longitude: string | number | null | undefined): boolean {
  if (latitude == null || longitude == null) return false;
  const lat = typeof latitude === "number" ? latitude.toFixed(7) : String(latitude).trim();
  const lng = typeof longitude === "number" ? longitude.toFixed(7) : String(longitude).trim();
  return /\.\d{4}(452|952)$/.test(lat) && /\.\d{4}(145|645)$/.test(lng);
}

export type PlaceKey = { islandId: number; type: string; placeId: string };

/** Key under which a place ID may appear only once. */
export function placeKey(key: PlaceKey): string {
  return `${key.islandId}|${key.type}|${key.placeId.trim()}`;
}

/**
 * Tracks place IDs already used in an import run plus those already in the
 * database (load them with `SELECT island_id, type, coalesce(type_data->>'googlePlaceId',
 * type_data->>'placeId') FROM listings WHERE status='active'`). `claim` returns
 * false when the place is taken, and the caller must not attach it.
 */
export class PlaceIdRegistry {
  private readonly used = new Set<string>();
  constructor(existing: Iterable<PlaceKey> = []) {
    for (const key of existing) if (key.placeId) this.used.add(placeKey(key));
  }
  claim(key: PlaceKey): boolean {
    if (!key.placeId?.trim()) return true;
    const id = placeKey(key);
    if (this.used.has(id)) return false;
    this.used.add(id);
    return true;
  }
}

/**
 * What to do with a listing given Google's business_status. Only an
 * unclaimed directory record is paused automatically; a claimed business is
 * left to its owner.
 */
export function closedBusinessAction(businessStatus: string | null | undefined, unclaimed: boolean): { reason: "closed_permanently" } | null {
  return businessStatus === "CLOSED_PERMANENTLY" && unclaimed ? { reason: "closed_permanently" } : null;
}

/** Name reduced to letters and digits, so "Captain's Watersports" and "Captains Water Sports" compare equal. */
export function comparableBusinessName(name: string): string {
  return name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

export type PlaceSearchResult = { place_id?: unknown; name?: unknown; business_status?: unknown };

/**
 * A business that moves or re-registers often gets a new Google entry while the
 * old one is marked permanently closed. True when a search finds an open entry
 * with the same name, so the listing needs a person to look at it instead of
 * being hidden.
 */
export function hasOpenTwin(title: string, placeId: string, results: readonly PlaceSearchResult[]): boolean {
  const wanted = comparableBusinessName(title);
  return wanted.length > 0 && results.some((r) =>
    typeof r.name === "string" && comparableBusinessName(r.name) === wanted &&
    r.business_status === "OPERATIONAL" && r.place_id !== placeId);
}

/** Google said closed, but the listing is waiting for a person to decide. */
export const CLOSURE_NEEDS_REVIEW = "NEEDS_REVIEW";

/**
 * Place Details lookups the daily closure check may use in one calendar month.
 * Google gives 5,000 free lookups a month for the whole account and the photo
 * and enrichment jobs use about 1,100, so this keeps the check free.
 */
export const CLOSURE_CHECKS_PER_MONTH = 3_600;
export const CLOSURE_CHECKS_PER_RUN = 120;

export function closureCheckAllowance(usedThisMonth: number): number {
  if (!Number.isFinite(usedThisMonth)) return 0;
  return Math.max(0, Math.min(CLOSURE_CHECKS_PER_RUN, CLOSURE_CHECKS_PER_MONTH - usedThisMonth));
}
