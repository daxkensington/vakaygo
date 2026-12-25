import * as Sentry from "@sentry/nextjs";
import { errorReportFilter } from "@/lib/error-report";

/** Loaded only after a first error (see instrumentation-client.ts); then it listens by itself. */
Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  environment: process.env.NODE_ENV,
  maxBreadcrumbs: 0,
  // No account details and no IP address.
  dataCollection: { userInfo: false },
  // Browser extensions, in-app browsers and cancelled requests; nothing to fix here.
  ignoreErrors: [/^AbortError/, /ResizeObserver loop/, "Script error.", /webkit\.messageHandlers/],
  denyUrls: [/^chrome-extension:/, /^moz-extension:/, /^safari-(web-)?extension:/],
  beforeSend: errorReportFilter(),
});

export const captureException = Sentry.captureException;
