// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The Neon HTTP driver sends untyped bind parameters. In
 *   INSERT ... SELECT ...,$1,$2 WHERE NOT EXISTS (... feature=$1 AND bucket=$2 ...)
 * Postgres infers text for the select list and varchar for the comparison and
 * refuses the statement: "inconsistent types deduced for parameter $1". That
 * shipped once (2026-12-08): every alert failed in production while the dry
 * run, which only reads, passed. The SQL harness renders literals, so it cannot
 * see this; the cast in the select list is what makes the types agree.
 */
const source = (file: string) => readFileSync(resolve(process.cwd(), file), "utf8");

describe("alert statements that reuse a parameter in an INSERT ... SELECT", () => {
  it.each([
    ["server/ops-alert.ts", "CLAIM_ALERT_SQL"],
    ["server/ops-stalls.ts", "MARK_UNHEALTHY_SINCE_SQL"],
  ])("%s %s casts the reused parameters", (file, name) => {
    const text = source(file);
    const start = text.indexOf(`export const ${name} = \``);
    expect(start).toBeGreaterThan(-1);
    const statement = text.slice(start, text.indexOf("`;", start));
    expect(statement).toContain("$1::varchar,$2::varchar");
    expect(statement).not.toMatch(/::date,\$1,\$2/);
  });
});
