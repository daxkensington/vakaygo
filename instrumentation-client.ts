/**
 * Reports errors in a visitor's browser to Sentry.
 *
 * The reporter is fetched when the first error happens, so other visitors never
 * download it. From then on it listens for errors itself.
 */
const held: unknown[] = [];
let loading = false;

function hold(event: ErrorEvent | PromiseRejectionEvent) {
  const error = "reason" in event ? event.reason : event.error;
  if (!error) return;
  held.push(error);
  if (loading) return;
  loading = true;
  import("@/lib/browser-error-reporter").then(
    ({ captureException }) => {
      removeEventListener("error", hold);
      removeEventListener("unhandledrejection", hold);
      held.splice(0).forEach((heldError) => captureException(heldError));
    },
    // Offline, or this version of the site is gone. The next error tries again.
    () => { loading = false; },
  );
}

// Only Production has a DSN.
if (process.env.NEXT_PUBLIC_SENTRY_DSN) {
  addEventListener("error", hold);
  addEventListener("unhandledrejection", hold);
}
