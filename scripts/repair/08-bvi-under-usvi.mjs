/**
 * British Virgin Islands businesses filed under the US Virgin Islands (audit 2026-12-25).
 *
 * Moves a listing to british-virgin-islands when its address names the British
 * Virgin Islands AND its map point is there (east of the Narrows, or on Jost Van
 * Dyke to the north). The generated headline and description named the wrong
 * islands and are corrected too. The old URL goes to listing_slug_redirects, so it 301s.
 * Claimed listings are never changed; they are listed in the plan for a person.
 */
import { APPLY, database, listingRows, outputFile, summary, CLAIMED_SQL } from "./_lib.mjs";

const SCRIPT = "08-bvi-under-usvi";
const db = database();
const rows = await db.query(`SELECT l.id, l.slug, l.title, l.island_id, left(coalesce(l.address,''),120) address,
    l.latitude::float lat, l.longitude::float lng, ${CLAIMED_SQL} AS claimed
  FROM listings l JOIN islands i ON i.id=l.island_id
  WHERE l.status='active' AND i.slug='us-virgin-islands' AND l.address ~* 'british virgin islands' ORDER BY l.title`);
const inBvi = (r) => (r.lat > 18.3 && r.lat < 18.8 && r.lng > -64.705 && r.lng < -64.2) || (r.lat > 18.42 && r.lat < 18.48 && r.lng > -64.82 && r.lng <= -64.705);
const plan = {
  move: rows.filter((r) => !r.claimed && inBvi(r)),
  claimed: rows.filter((r) => r.claimed),
  pointElsewhere: rows.filter((r) => !r.claimed && !inBvi(r)),
};
summary(SCRIPT, { "move to British Virgin Islands": plan.move.length, "claimed, left alone": plan.claimed.length, "map point disagrees, left alone": plan.pointElsewhere.length });
console.log("  plan:", outputFile(SCRIPT, "plan", plan));

if (APPLY && plan.move.length) {
  const [bvi] = await db.query(`SELECT id FROM islands WHERE slug='british-virgin-islands' AND is_active`);
  if (!bvi) { console.error("british-virgin-islands destination missing"); process.exit(1); }
  const slugs = plan.move.map((m) => m.slug);
  const taken = await db.query(`SELECT slug FROM listings WHERE island_id=$1 AND slug=ANY($2::text[])
    UNION SELECT slug FROM listing_slug_redirects WHERE island_id=$1 AND slug=ANY($2::text[])`, [bvi.id, slugs]);
  if (taken.length) { console.error("slug already used on british-virgin-islands:", taken.map((t) => t.slug).join(", ")); process.exit(1); }
  console.log("  backup:", outputFile(SCRIPT, "backup", await listingRows(db, plan.move.map((m) => m.id))));
  const statements = plan.move.flatMap((m) => [
    [`UPDATE listings SET island_id=$2, updated_at=now(),
        headline=replace(headline,'US Virgin Islands','British Virgin Islands'),
        description=replace(description,'US Virgin Islands','British Virgin Islands')
      WHERE id=$1::uuid AND island_id=$3`, [m.id, bvi.id, m.island_id]],
    [`INSERT INTO listing_slug_redirects(island_id, slug, target_listing_id, reason) VALUES($1,$2,$3::uuid,'moved')
      ON CONFLICT (island_id, slug) DO UPDATE SET target_listing_id=EXCLUDED.target_listing_id, reason=EXCLUDED.reason`, [m.island_id, m.slug, m.id]],
  ]);
  await db.transaction(statements);
  console.log(`  applied ${statements.length} statements`);
}
