import * as Sentry from "@sentry/nextjs";
import { describeError, safeContext } from "./error-report";

type LogContext = Record<string, unknown>;

const isProd = process.env.NODE_ENV === "production";

function fmt(level: string, msg: string, ctx?: LogContext): string {
  const ts = new Date().toISOString();
  const ctxStr = ctx ? ` ${JSON.stringify(ctx)}` : "";
  return `[${ts}] ${level} ${msg}${ctxStr}`;
}

/** Production writes to the Vercel log as well as Sentry, so one of them failing hides nothing. */
export const logger = {
  debug(msg: string, ctx?: LogContext): void {
    if (!isProd) console.debug(fmt("DEBUG", msg, ctx));
  },
  info(msg: string, ctx?: LogContext): void {
    if (!isProd) console.info(fmt("INFO", msg, ctx));
  },
  warn(msg: string, ctx?: LogContext): void {
    if (!isProd) return void console.warn(fmt("WARN", msg, ctx));
    const extra = safeContext(ctx);
    console.warn(fmt("WARN", msg, extra));
    Sentry.captureMessage(msg, { level: "warning", tags: { log: msg }, extra });
  },
  error(msg: string, error?: unknown, ctx?: LogContext): void {
    if (!isProd) return void console.error(fmt("ERROR", msg, ctx), error);
    const hasError = error instanceof Error;
    // Callers also pass { id, err } or a provider's reply where the error goes.
    const extra = { ...(hasError ? {} : safeContext(error)), ...safeContext(ctx) };
    console.error(fmt("ERROR", msg, hasError ? { error: describeError(error), ...extra } : extra));
    if (hasError) Sentry.captureException(error, { tags: { log: msg }, extra });
    else Sentry.captureMessage(msg, { level: "error", tags: { log: msg }, extra });
  },
};
