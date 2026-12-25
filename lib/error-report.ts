import type { ErrorEvent } from "@sentry/nextjs";

/**
 * What may leave VakayGo in an error report or a production log line.
 *
 * Reports go to Sentry, so this copies known-safe fields and leaves the rest
 * behind: no traveler or operator contact details, cookies, form content, query
 * strings or private link tokens.
 */

/** One server or browser tab reports the same problem at most this often. */
const REPEAT_AFTER_MS = 60 * 60_000;
const MAX_REMEMBERED = 500;
const PRIVATE_KEY = /e-?mail|phone|mobile|name|address|street|postal|token|secret|password|cookie|authorization|session|picture|avatar|message$|notes?$|body|content|payload|profile|recipient|contact|\bip\b/i;

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export type SafeContext = Record<string, string | number | boolean | null>;

/** Takes personal details and secrets out of the text of an error or a log line. */
export function scrubText(text: string, limit = 300): string {
  return text
    .slice(0, 2_000)
    // Drizzle ends a failed query with every value in it.
    .replace(/\bparams:[\s\S]*/i, "params: [removed]")
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@]*@/gi, "$1")
    .replace(/(https?:\/\/[^\s?"'<>]*)\?[^\s"'<>]*/gi, "$1")
    .replace(/(\/answer\/)[^/?#\s"']+/g, "$1[token]")
    .replace(/[^\s@"'<>(),:;=]+@[^\s@"'<>(),:;=]+/g, "[email]")
    // Record ids stay (they identify a row, not a person); other long codes and phone numbers go.
    .replace(/\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b|\b(?=[\w-]*\d)[\w-]{32,}/gi, (found) => UUID.test(found) ? found : "[token]")
    .replace(/\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b|\+?\d(?:[\s().-]{0,2}\d){6,}/gi, (found) => UUID.test(found) ? found : "[number]")
    .slice(0, limit);
}

export function describeError(error: unknown): string {
  if (!(error instanceof Error)) return typeof error === "string" ? scrubText(error) : typeof error;
  const cause = error.cause instanceof Error ? ` (cause: ${error.cause.name}: ${scrubText(error.cause.message)})` : "";
  return `${error.name}: ${scrubText(error.message)}${cause}`;
}

/** Keeps ids, counts, codes and reasons; drops anything named or shaped like a person's data. */
export function safeContext(context: unknown): SafeContext {
  const safe: SafeContext = {};
  if (typeof context === "string") return { detail: scrubText(context) };
  if (!context || typeof context !== "object" || Array.isArray(context)) return safe;
  for (const [key, value] of Object.entries(context).slice(0, 25)) {
    if (value === undefined) continue;
    if (PRIVATE_KEY.test(key)) safe[key] = "[removed]";
    else if (value === null || typeof value === "number" || typeof value === "boolean") safe[key] = value;
    else if (typeof value === "string") safe[key] = scrubText(value);
    else if (value instanceof Error) safe[key] = describeError(value);
    else if (Array.isArray(value)) {
      const simple = value.slice(0, 10).filter((item) => typeof item === "string" || typeof item === "number");
      safe[key] = simple.length ? scrubText(simple.join(", ")) : `[${value.length} items]`;
    } else safe[key] = "[object]";
  }
  return safe;
}

function scrubPath(path: string): string {
  return path.split(/[?#]/)[0].replace(/(\/answer\/)(?!\[)[^/]+/, "$1[token]");
}

function safeRequest(request: ErrorEvent["request"]): ErrorEvent["request"] {
  if (!request) return undefined;
  const browser = request.headers?.["User-Agent"] ?? request.headers?.["user-agent"];
  return {
    method: request.method,
    url: request.url && scrubPath(request.url),
    headers: browser ? { "User-Agent": browser } : undefined,
  };
}

function safeException(exception: ErrorEvent["exception"]): ErrorEvent["exception"] {
  return exception && {
    values: exception.values?.map(({ type, value, mechanism, stacktrace }) => ({
      type,
      value: value && scrubText(value),
      mechanism: mechanism && { ...mechanism, data: undefined },
      stacktrace: stacktrace && {
        frames: stacktrace.frames?.map((frame) => ({
          ...frame,
          vars: undefined,
          // Inline scripts carry the page's whole address here.
          filename: frame.filename && scrubPath(frame.filename),
          abs_path: frame.abs_path && scrubPath(frame.abs_path),
        })),
      },
    })),
  };
}

export function withoutPrivateData(event: ErrorEvent): ErrorEvent {
  const log = event.tags?.log;
  return {
    type: undefined,
    event_id: event.event_id,
    timestamp: event.timestamp,
    platform: event.platform,
    level: event.level,
    logger: event.logger,
    release: event.release,
    environment: event.environment,
    dist: event.dist,
    sdk: event.sdk,
    debug_meta: event.debug_meta,
    transaction: event.transaction && scrubPath(event.transaction),
    tags: typeof log === "string" ? { log: scrubText(log, 200) } : undefined,
    extra: event.extra && safeContext(event.extra),
    request: safeRequest(event.request),
    message: event.message && scrubText(event.message),
    // A logged message brings a made-up exception, and Sentry then titles the report
    // after a minified function ("h") instead of the message.
    exception: event.message ? undefined : safeException(event.exception),
  };
}

/** Sentry's `beforeSend`: cleans a report, and drops one that was sent recently. */
export function errorReportFilter(now: () => number = Date.now) {
  const sentAt = new Map<string, number>();
  return (event: ErrorEvent): ErrorEvent | null => {
    const report = withoutPrivateData(event);
    const errors = report.exception?.values?.map(({ type, value }) => `${type}: ${value}`) ?? [];
    const key = [report.tags?.log, report.message, ...errors].join("|").replace(/\d+/g, "#");
    const time = now();
    const last = sentAt.get(key);
    if (last !== undefined && time - last < REPEAT_AFTER_MS) return null;
    if (sentAt.size >= MAX_REMEMBERED) sentAt.clear();
    sentAt.set(key, time);
    return report;
  };
}
