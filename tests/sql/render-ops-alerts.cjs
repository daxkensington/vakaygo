// Execute only against an isolated synthetic database. Everything rolls back.
// Usage: node tests/sql/render-ops-alerts.cjs | psql <fixture URL> -v ON_ERROR_STOP=1
//
// Runs the exact statements the stall alerts use (server/ops-alert.ts,
// server/ops-stalls.ts) on a real Postgres: the unit tests mock the database,
// so this is where the de-duplication claim and the review-queue queries are
// proved against the migrated schema.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const root = path.resolve(__dirname, "../..");

function load(file) {
  const source = fs.readFileSync(path.join(root, file), "utf8");
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 } }).outputText;
  const context = vm.createContext({ exports: {}, require: () => ({}), process: { env: {} } });
  vm.runInContext(compiled, context, { timeout: 1000 });
  return context.exports;
}
const alert = load("server/ops-alert.ts");
const stalls = load("server/ops-stalls.ts");

const statements = {
  claim: alert.CLAIM_ALERT_SQL, release: alert.RELEASE_ALERT_SQL,
  mark: stalls.MARK_UNHEALTHY_SINCE_SQL, since: stalls.READ_UNHEALTHY_SINCE_SQL, clear: stalls.CLEAR_UNHEALTHY_SQL,
  control: stalls.OUTREACH_CONTROL_SQL,
};
const queues = stalls.REVIEW_QUEUE_SQL;
for (const [name, text] of [...Object.entries(statements), ...Object.entries(queues || {})]) {
  if (typeof text !== "string" || !text.trim() || text.includes("$q$")) throw new Error(`Stall alert SQL binding changed (${name}); review the guard harness.`);
}
if (Object.keys(queues).length !== 6) throw new Error("Review queues changed; review the guard harness.");
const quoted = text => `$q$${text}$q$`;

process.stdout.write(`BEGIN;
DO $ops$
DECLARE
  n int; c int; t1 timestamptz; t2 timestamptz;
  today date := (now() AT TIME ZONE 'utc')::date;
  claim text := ${quoted(statements.claim)};
  release text := ${quoted(statements.release)};
  mark text := ${quoted(statements.mark)};
  since text := ${quoted(statements.since)};
  clear text := ${quoted(statements.clear)};
  control text := ${quoted(statements.control)};
BEGIN
  -- One alert per key per window.
  EXECUTE claim USING 'ops_alert','ci:key',24; GET DIAGNOSTICS n = ROW_COUNT;
  IF n<>1 THEN RAISE EXCEPTION 'the first claim must be granted'; END IF;
  EXECUTE claim USING 'ops_alert','ci:key',24; GET DIAGNOSTICS n = ROW_COUNT;
  IF n<>0 THEN RAISE EXCEPTION 'a second claim inside the window must be refused'; END IF;
  EXECUTE claim USING 'ops_alert','ci:other',24; GET DIAGNOSTICS n = ROW_COUNT;
  IF n<>1 THEN RAISE EXCEPTION 'another key must not be blocked'; END IF;

  -- Same day, window over: the existing row is claimed again.
  UPDATE usage_budget_counters SET updated_at=now()-interval '25 hours' WHERE feature='ops_alert' AND bucket='ci:key';
  EXECUTE claim USING 'ops_alert','ci:key',24; GET DIAGNOSTICS n = ROW_COUNT;
  SELECT calls INTO c FROM usage_budget_counters WHERE day=today AND feature='ops_alert' AND bucket='ci:key';
  IF n<>1 OR c<>2 THEN RAISE EXCEPTION 'a claim after the window must be granted on the same row (granted %, calls %)', n, c; END IF;
  EXECUTE claim USING 'ops_alert','ci:key',24; GET DIAGNOSTICS n = ROW_COUNT;
  IF n<>0 THEN RAISE EXCEPTION 'the renewed claim must block the next one'; END IF;

  -- A shorter window on the same row.
  UPDATE usage_budget_counters SET updated_at=now()-interval '2 hours' WHERE feature='ops_alert' AND bucket='ci:key';
  EXECUTE claim USING 'ops_alert','ci:key',1; GET DIAGNOSTICS n = ROW_COUNT;
  IF n<>1 THEN RAISE EXCEPTION 'a one-hour window must reopen after two hours'; END IF;

  -- Yesterday's claim still counts until the window is over.
  UPDATE usage_budget_counters SET day=today-1,updated_at=now()-interval '3 hours' WHERE feature='ops_alert' AND bucket='ci:key';
  EXECUTE claim USING 'ops_alert','ci:key',24; GET DIAGNOSTICS n = ROW_COUNT;
  IF n<>0 THEN RAISE EXCEPTION 'a claim made yesterday inside the window must still block'; END IF;
  UPDATE usage_budget_counters SET updated_at=now()-interval '30 hours' WHERE feature='ops_alert' AND bucket='ci:key';
  EXECUTE claim USING 'ops_alert','ci:key',24; GET DIAGNOSTICS n = ROW_COUNT;
  IF n<>1 THEN RAISE EXCEPTION 'a claim made yesterday outside the window must not block'; END IF;

  -- Giving a claim back removes today's row only, so the next run can send.
  EXECUTE release USING 'ops_alert','ci:key',today::text; GET DIAGNOSTICS n = ROW_COUNT;
  IF n<>1 THEN RAISE EXCEPTION 'release must remove exactly the claimed row'; END IF;
  EXECUTE claim USING 'ops_alert','ci:key',24; GET DIAGNOSTICS n = ROW_COUNT;
  IF n<>1 THEN RAISE EXCEPTION 'a released claim must be available again'; END IF;

  -- "Unhealthy since" is recorded once and read back unchanged.
  EXECUTE since INTO t1 USING 'ops_alert','since:ci';
  IF t1 IS NOT NULL THEN RAISE EXCEPTION 'no incident is recorded before the first failing check'; END IF;
  EXECUTE mark INTO t1 USING 'ops_alert','since:ci';
  UPDATE usage_budget_counters SET updated_at=now()-interval '3 hours' WHERE feature='ops_alert' AND bucket='since:ci';
  EXECUTE mark INTO t2 USING 'ops_alert','since:ci';
  SELECT count(*) INTO c FROM usage_budget_counters WHERE feature='ops_alert' AND bucket='since:ci';
  IF t1 IS NULL OR c<>1 OR t2<>now()-interval '3 hours' THEN RAISE EXCEPTION 'the first-seen time must be kept (rows %, first %, later %)', c, t1, t2; END IF;
  EXECUTE since INTO t1 USING 'ops_alert','since:ci';
  IF t1<>t2 THEN RAISE EXCEPTION 'a dry run must read the same first-seen time'; END IF;

  -- Recovery forgets the incident and reports whether an alert had gone out.
  EXECUTE claim USING 'ops_alert','ci_unhealthy',24;
  EXECUTE clear USING 'ops_alert',ARRAY['since:ci','ci_unhealthy']; GET DIAGNOSTICS n = ROW_COUNT;
  IF n<>2 THEN RAISE EXCEPTION 'recovery must clear the marker and the alert claim (cleared %)', n; END IF;
  EXECUTE clear USING 'ops_alert',ARRAY['since:ci','ci_unhealthy']; GET DIAGNOSTICS n = ROW_COUNT;
  IF n<>0 THEN RAISE EXCEPTION 'a second recovery has nothing to clear'; END IF;

  -- Every read the watch makes runs against the migrated schema.
  EXECUTE 'SELECT count(*) FROM (' || control || ') s' INTO n;
${Object.entries(queues).map(([kind, text]) => `  EXECUTE 'SELECT count(*) FROM (' || ${quoted(text)} || ') s' INTO n;
  IF n IS NULL THEN RAISE EXCEPTION 'review queue ${kind} is unreadable'; END IF;`).join("\n")}
END $ops$;
ROLLBACK;
`);
