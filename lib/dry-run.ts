/** A cron called with `?dryRun` in any form but 0 or false is a practice run: "?dryRun=true" must never send for real. */
export function isDryRun(request: Request): boolean {
  const value = new URL(request.url).searchParams.get("dryRun");
  return value !== null && value !== "0" && value !== "false";
}
