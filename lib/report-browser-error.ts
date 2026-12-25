/** Reports an error an error page is showing. The reporter is fetched only when needed. */
export function reportBrowserError(error: unknown): void {
  if (!process.env.NEXT_PUBLIC_SENTRY_DSN) return;
  import("@/lib/browser-error-reporter").then(({ captureException }) => captureException(error), () => {});
}
