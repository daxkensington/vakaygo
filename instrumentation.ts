import * as Sentry from "@sentry/nextjs";
import { errorReportFilter } from "@/lib/error-report";
import { installNeonRetry } from "@/lib/neon-retry";

/** Runs once when a server starts. Without a DSN (previews, CI, local) nothing is sent. */
export function register() {
  installNeonRetry();

  const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
  if (!dsn || process.env.NODE_ENV !== "production") return;
  Sentry.init({
    dsn,
    environment: process.env.VERCEL_ENV || process.env.NODE_ENV,
    maxBreadcrumbs: 0,
    // No account details and no IP address.
    dataCollection: { userInfo: false },
    ignoreErrors: ["Failed to find Server Action"],
    beforeSend: errorReportFilter(),
  });

  // Vercel pauses the server as soon as it has answered, and the report is lost
  // with it. Ask it to wait the moment an error is recorded.
  Sentry.getClient()?.on("preprocessEvent", () => {
    vercelRequest()?.waitUntil?.(Sentry.flush(2_000));
  });
}

/** The request Vercel is serving, read the way its own waitUntil() helper reads it. */
function vercelRequest(): { waitUntil?: (work: Promise<unknown>) => void } | undefined {
  const scope = globalThis as unknown as Record<symbol, { get?: () => { waitUntil?: (work: Promise<unknown>) => void } } | undefined>;
  return scope[Symbol.for("@vercel/request-context")]?.get?.();
}

/** An error nothing caught. Next waits for this before it answers, so the report gets out. */
export async function onRequestError(...args: Parameters<typeof Sentry.captureRequestError>) {
  Sentry.captureRequestError(...args);
  await Sentry.flush(2_000);
}
