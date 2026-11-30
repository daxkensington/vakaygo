// @vitest-environment node
import { createRequire } from "node:module";
import { expect, it } from "vitest";

const require = createRequire(import.meta.url);
const picomatch = require("picomatch") as (pattern: string, options?: Record<string, unknown>) => (input: string) => boolean;

it("bounds repeated-extglob adversarial inputs (GHSA-fc5q-39xc-vjpf)", () => {
  const input = "a".repeat(60_000) + "/";
  const patterns = ["+(*a)", "*(*a)", "+(*)b", "+(a*)b", "+(@(*a))", "+(@(*)a)", "+(*a|b)", "+(*a|b)b", "*(*a|b)b", "+(a*a*a*a*a*)", "*(a*|b)z", "+(a*|b)z"];
  const options = [{}, { dot: true }, { windows: true }, { bash: true }, { capture: true }];
  for (const option of options) {
    for (const pattern of patterns) expect(picomatch(pattern, option)(input)).toBe(false);
  }
});
