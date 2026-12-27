/** Read-only. Run with a database URL in the environment and a local JSON review file. */
import { readFile } from "node:fs/promises";
import { neon } from "@neondatabase/serverless";
import { reviewExpansion, reviewFile } from "./lib/destination-review";

async function main() {
  if (!process.argv[2] || !process.env.DATABASE_URL) {
    console.error("Usage with DATABASE_URL set: npx tsx scripts/review-destinations.ts <review.json>");
    process.exitCode = 1;
    return;
  }
  const parsed = reviewFile.safeParse(JSON.parse(await readFile(process.argv[2], "utf8")));
  if (!parsed.success) {
    console.error("Invalid review file", parsed.error.issues.map(issue => [issue.path, issue.code]));
    process.exitCode = 1;
    return;
  }
  const sql = neon(process.env.DATABASE_URL);
  const [markets, listings, queue] = await sql.transaction([
    sql`SELECT name, slug FROM islands`,
    sql`SELECT title, type_data->>'website' AS website, type_data->>'googlePlaceId' AS gid,
        type_data->>'placeId' AS pid FROM listings`,
    sql`SELECT place_id, status FROM listing_import_candidates`,
  ], { readOnly: true, isolationLevel: "RepeatableRead" });
  const report = reviewExpansion(parsed.data, {
    markets: markets.map(({ name, slug }) => ({ name, slug })),
    listings: listings.map(({ title, website, gid, pid }) => ({ title, website, gid, pid })),
    queue: queue.map(({ place_id, status }) => ({ place_id, status })),
  });
  console.log(JSON.stringify(report, null, 2));
  if (report.conflicts.length || report.destinationConflicts.length || report.unresolved) process.exitCode = 2;
}

main().catch(() => {
  // Never print raw connection strings, query results or business records.
  console.error("Unable to review destinations. Check the JSON file and database connection.");
  process.exitCode = 1;
});
