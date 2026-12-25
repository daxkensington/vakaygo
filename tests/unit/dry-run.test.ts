import { expect, it } from "vitest";
import { isDryRun } from "@/lib/dry-run";

it("takes every way of asking for a practice run as one", () => {
  const asked = (query: string) => isDryRun(new Request(`https://audit.invalid/api/cron/anything${query}`));
  expect(["?dryRun=1", "?dryRun=true", "?dryRun=yes", "?dryRun", "?at=x&dryRun="].map(asked)).toEqual([true, true, true, true, true]);
  expect(["", "?dryRun=0", "?dryRun=false", "?setupPage=1"].map(asked)).toEqual([false, false, false, false]);
});
