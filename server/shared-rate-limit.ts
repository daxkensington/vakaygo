import { neon } from "@neondatabase/serverless";
import { env } from "@/lib/env";
import { RATE_LIMITS, type EndpointType, type RateLimitResult } from "@/lib/rate-limit";

type SharedRow = { allowed: boolean; remaining: number | string; retryAfter: number | string };

/** Atomic, database-backed token buckets shared by every serverless instance. */
export async function sharedRateLimit(bucket: string, endpointType: EndpointType): Promise<RateLimitResult> {
  const config = RATE_LIMITS[endpointType];
  const key = `${bucket}:${endpointType}`;
  const [row] = await neon(env.DATABASE_URL)`SELECT allowed,remaining,retry_after AS "retryAfter" FROM vakaygo_rate_limit(${key},${config.maxTokens},${config.refillRate})` as SharedRow[];
  if (!row) throw new Error("Rate limiter returned no decision");
  return {
    allowed: row.allowed === true,
    remaining: Number(row.remaining),
    retryAfter: Number(row.retryAfter),
  };
}
