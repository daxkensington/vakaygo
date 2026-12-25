/**
 * Asks the database again when it says it could not take the query.
 *
 * Neon's compute can be briefly out of memory or connections when many pages
 * rebuild at once. Only refusals that prove nothing was saved are repeated (the
 * query never started, or PostgreSQL cancelled and rolled it back), so writes
 * are safe too. A dropped connection is NOT repeated: that query may have run.
 */
const RETRY_DELAYS_MS = [250, 900];
const REFUSED_CODES = new Set(["53200", "53300"]);
const REFUSED_MESSAGE = /couldn'?t connect to compute node/i;
const INSTALLED = Symbol.for("vakaygo.neon-retry");

export function databaseRefusedQuery(body: string): boolean {
  try {
    const { code, message, "neon:retryable": retryable } =
      JSON.parse(body) as { code?: unknown; message?: unknown; "neon:retryable"?: unknown };
    return retryable === true || (typeof code === "string" && REFUSED_CODES.has(code)) ||
      (typeof message === "string" && REFUSED_MESSAGE.test(message));
  } catch {
    return false;
  }
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function withNeonRetry(
  original: typeof fetch,
  wait: (ms: number) => Promise<void> = pause,
): typeof fetch {
  return async (input, init) => {
    const isQuery = Boolean(init?.headers) && typeof init?.body === "string" &&
      new Headers(init.headers).has("Neon-Connection-String");
    if (!isQuery) return original(input, init);
    let response = await original(input, init);
    for (const delay of RETRY_DELAYS_MS) {
      if (response.ok || init?.signal?.aborted) return response;
      if (!databaseRefusedQuery(await response.clone().text())) return response;
      // Spread out, so a burst does not come back as the same burst.
      await wait(delay * (0.5 + Math.random()));
      if (init?.signal?.aborted) return response;
      response = await original(input, init);
    }
    return response;
  };
}

/** Neon's driver looks up the global fetch on every query, so this reaches every caller. */
export function installNeonRetry(): void {
  const scope = globalThis as typeof globalThis & { [INSTALLED]?: boolean };
  if (scope[INSTALLED]) return;
  scope[INSTALLED] = true;
  globalThis.fetch = withNeonRetry(globalThis.fetch);
}
