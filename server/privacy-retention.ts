import { neon } from "@neondatabase/serverless";

/**
 * Retention for data that identifies a visitor but is only needed briefly.
 *
 * Listing views store the visitor's address so one person is counted once an
 * hour and crawler networks can be recognised. After 30 days neither use
 * needs the full address, so it is shortened to its network.
 *
 * Usage-budget counters are only read for the current day. Closed availability
 * inquiries are deleted after 24 months. Rate-limit buckets clean themselves
 * inside their atomic database function.
 */

export const VIEW_IP_RETENTION_DAYS = 30;
export const USAGE_COUNTER_RETENTION_DAYS = 35;
export const INQUIRY_RETENTION_DAYS = 730;
/** Rows per run; the daily cron works through any backlog over a few days. */
export const RETENTION_BATCH = 5000;

const FULL_ADDRESS = `(viewer_ip ~ '^[0-9]{1,3}\\.[0-9]{1,3}\\.[0-9]{1,3}\\.[0-9]{1,3}$' AND viewer_ip !~ '\\.0$')
  OR (viewer_ip LIKE '%:%' AND viewer_ip !~ '::$')`;

const COARSEN = `CASE
  WHEN viewer_ip ~ '^[0-9]{1,3}\\.[0-9]{1,3}\\.[0-9]{1,3}\\.[0-9]{1,3}$' THEN regexp_replace(viewer_ip,'\\.[0-9]{1,3}$','.0')
  ELSE regexp_replace(viewer_ip,'^((?:[0-9a-fA-F]{0,4}:){1,3}).*$','\\1:') END`;

export const COUNT_OLD_VIEW_ADDRESSES_SQL = `SELECT count(*)::int AS due FROM listing_views
  WHERE created_at < now() - ($1::int * interval '1 day') AND (${FULL_ADDRESS})`;

export const COARSEN_VIEW_ADDRESSES_SQL = `WITH due AS (
    SELECT id FROM listing_views
    WHERE created_at < now() - ($1::int * interval '1 day') AND (${FULL_ADDRESS})
    ORDER BY id LIMIT $2::int
  ), changed AS (
    UPDATE listing_views v SET viewer_ip = ${COARSEN.replace(/viewer_ip/g, "v.viewer_ip")} FROM due WHERE v.id = due.id RETURNING v.id
  ) SELECT count(*)::int AS changed FROM changed`;

export const COUNT_OLD_USAGE_COUNTERS_SQL = `SELECT count(*)::int AS due FROM usage_budget_counters
  WHERE day < (now() AT TIME ZONE 'utc')::date - $1::int`;

export const DELETE_OLD_USAGE_COUNTERS_SQL = `WITH gone AS (
    DELETE FROM usage_budget_counters WHERE day < (now() AT TIME ZONE 'utc')::date - $1::int RETURNING 1
  ) SELECT count(*)::int AS deleted FROM gone`;

export const COUNT_OLD_INQUIRIES_SQL = `SELECT count(*)::int AS due FROM listing_inquiries
  WHERE status='closed' AND created_at < now() - ($1::int * interval '1 day')`;

export const DELETE_OLD_INQUIRIES_SQL = `WITH gone AS (
    DELETE FROM listing_inquiries WHERE status='closed' AND created_at < now() - ($1::int * interval '1 day') RETURNING 1
  ) SELECT count(*)::int AS deleted FROM gone`;

export function coarsenAddress(address: string): string {
  const ipv4 = /^(\d{1,3}\.\d{1,3}\.\d{1,3})\.\d{1,3}$/.exec(address);
  if (ipv4) return `${ipv4[1]}.0`;
  if (address.includes(":")) {
    const groups = /^((?:[0-9a-fA-F]{0,4}:){1,3})/.exec(address);
    return groups ? `${groups[1]}:` : address;
  }
  return address;
}

type Query = (text: string, params: unknown[]) => Promise<unknown>;
const firstRow = (result: unknown): Record<string, unknown> => {
  const rows = Array.isArray(result) ? result : (result as { rows?: unknown[] })?.rows;
  return (Array.isArray(rows) ? rows[0] : undefined) as Record<string, unknown> ?? {};
};
const missingTable = (error: unknown) => {
  const failure = error as { code?: string; cause?: { code?: string }; message?: string };
  return (failure?.code ?? failure?.cause?.code) === "42P01" || /does not exist/i.test(String(failure?.message || ""));
};

export interface RetentionResult {
  dryRun: boolean;
  viewAddresses: { due: number; coarsened: number };
  usageCounters: { due: number; deleted: number; tableMissing: boolean };
  inquiries: { due: number; deleted: number };
}

export async function runPrivacyRetention(options: { dryRun?: boolean; query?: Query } = {}): Promise<RetentionResult> {
  const dryRun = options.dryRun === true;
  const query: Query = options.query ?? ((text, params) => neon(process.env.DATABASE_URL!).query(text, params));
  const result: RetentionResult = {
    dryRun,
    viewAddresses: { due: 0, coarsened: 0 },
    usageCounters: { due: 0, deleted: 0, tableMissing: false },
    inquiries: { due: 0, deleted: 0 },
  };

  result.viewAddresses.due = Number(firstRow(await query(COUNT_OLD_VIEW_ADDRESSES_SQL, [VIEW_IP_RETENTION_DAYS])).due) || 0;
  if (!dryRun && result.viewAddresses.due > 0) {
    result.viewAddresses.coarsened = Number(firstRow(await query(COARSEN_VIEW_ADDRESSES_SQL, [VIEW_IP_RETENTION_DAYS, RETENTION_BATCH])).changed) || 0;
  }

  try {
    result.usageCounters.due = Number(firstRow(await query(COUNT_OLD_USAGE_COUNTERS_SQL, [USAGE_COUNTER_RETENTION_DAYS])).due) || 0;
    if (!dryRun && result.usageCounters.due > 0) {
      result.usageCounters.deleted = Number(firstRow(await query(DELETE_OLD_USAGE_COUNTERS_SQL, [USAGE_COUNTER_RETENTION_DAYS])).deleted) || 0;
    }
  } catch (error) {
    if (!missingTable(error)) throw error;
    result.usageCounters.tableMissing = true;
  }

  result.inquiries.due = Number(firstRow(await query(COUNT_OLD_INQUIRIES_SQL, [INQUIRY_RETENTION_DAYS])).due) || 0;
  if (!dryRun && result.inquiries.due > 0) {
    result.inquiries.deleted = Number(firstRow(await query(DELETE_OLD_INQUIRIES_SQL, [INQUIRY_RETENTION_DAYS])).deleted) || 0;
  }
  return result;
}
