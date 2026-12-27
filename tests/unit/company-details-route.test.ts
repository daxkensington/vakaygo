// @vitest-environment node
import { createRequire } from "node:module";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { OPERATOR_TERMS_VERSION } from "@/lib/operator-terms";

// CI runs Node 24, while the project's Node 20 types predate node:sqlite.
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
const state = vi.hoisted(() => ({ auth: vi.fn(), query: vi.fn() }));
vi.mock("@/lib/env", () => ({ env: { DATABASE_URL: "unused" } }));
vi.mock("@neondatabase/serverless", () => ({ neon: () => ({ query: state.query }) }));
vi.mock("@/server/business-onboarding", () => ({
  requireCurrentOperator: state.auth,
  assertListingId: (id: string) => { if (!/^[0-9a-f-]{36}$/.test(id)) throw Error(); },
  onboardingErrorResponse: () => Response.json({}, { status: 400 }),
}));
import { GET } from "@/app/api/operator/onboarding/[listingId]/company-details/route";

const owner = "10000000-0000-4000-8000-000000000001";
const target = "20000000-0000-4000-8000-000000000001";
const source = "20000000-0000-4000-8000-000000000002";
const read = (id?: string) => GET(new Request("https://example.invalid/company-details" + (id ? "?source=" + id : "")), {
  params: Promise.resolve({ listingId: target }),
});
let db: InstanceType<typeof DatabaseSync>;
const verified = new Set<string>();
beforeEach(() => {
  state.auth.mockReset().mockResolvedValue({ ok: true, userId: owner });
  verified.clear(); verified.add(target); verified.add(source);
  db = new DatabaseSync(":memory:");
  db.function("vakaygo_listing_claim_verified", (id: string) => Number(verified.has(id)));
  db.exec(`
    CREATE TABLE listings(id, title, operator_id, status);
    CREATE TABLE listing_onboarding(listing_id, operator_id, suspended_at, provider_revoked_at,
      business_legal_name, business_country, business_address, representative_name,
      authority_accepted_at, terms_accepted_at, terms_version);
    CREATE TABLE operator_payout_profiles(listing_id, operator_id, revoked_at);
    INSERT INTO listings VALUES ('${target}','New tour','${owner}','pending_review'), ('${source}','Boat tour','${owner}','active');
    INSERT INTO listing_onboarding VALUES
      ('${target}','${owner}',NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL),
      ('${source}','${owner}',NULL,NULL,'Island Tours','GD','1 Harbour Road','Jo Example',1,1,'${OPERATOR_TERMS_VERSION}');
  `);
  // Exercise the actual authorization query, omitting just PostgreSQL's UUID cast.
  state.query.mockReset().mockImplementation((sql: string, [user, listing, selected, version]: string[]) =>
    db.prepare(sql.replace("::uuid", "")).all({ $1: user, $2: listing, $3: selected, $4: version }));
});
afterEach(() => db.close());

it("only lists titles until requested, then releases four fields with no stored approvals or payment information", async () => {
  const list = await read();
  expect(list.headers.get("cache-control")).toBe("private, no-store");
  expect(await list.json()).toEqual({ sources: [{ id: source, title: "Boat tour" }] });
  const result = await read(source);
  expect(result.headers.get("cache-control")).toBe("private, no-store");
  expect(await result.json()).toEqual({ business: {
    legalName: "Island Tours", country: "GD", address: "1 Harbour Road", representativeName: "Jo Example",
  } });
});

it.each([target, source])("checks ownership and verification again at fill time for %s", async id => {
  expect((await (await read()).json()).sources).toHaveLength(1);
  verified.delete(id);
  expect((await read(source)).status).toBe(404);
  verified.add(id);
  db.prepare("UPDATE listings SET operator_id='other' WHERE id=?").run(id);
  db.prepare("UPDATE listing_onboarding SET operator_id='other' WHERE listing_id=?").run(id);
  expect((await read(source)).status).toBe(404);
  expect(await (await read()).json()).toEqual({ sources: [] });
});

it.each([
  "operator_id='other'", "suspended_at=1", "provider_revoked_at=1", "business_country='ZZ'",
  "business_legal_name='  '", "business_address='short'", "representative_name=NULL",
  "authority_accepted_at=NULL", "terms_accepted_at=NULL", "terms_version='old'",
])("withholds invalid or incomplete sources (%s)", async change => {
  db.prepare(`UPDATE listing_onboarding SET ${change} WHERE listing_id=?`).run(source);
  expect(await (await read()).json()).toEqual({ sources: [] });
  expect((await read(source)).status).toBe(404);
});

it("rejects the target itself, paused sources, and revoked payout profiles", async () => {
  db.prepare("UPDATE listings SET status='active' WHERE id=?").run(target);
  db.prepare("UPDATE listing_onboarding SET business_legal_name='Company',business_country='GD',business_address='1 Harbour Road',representative_name='Jo Example',authority_accepted_at=1,terms_accepted_at=1,terms_version=? WHERE listing_id=?").run(OPERATOR_TERMS_VERSION, target);
  expect((await read(target)).status).toBe(404);
  db.prepare("UPDATE listings SET status='paused' WHERE id=?").run(source);
  expect((await read(source)).status).toBe(404);
  db.prepare("UPDATE listings SET status='active' WHERE id=?").run(source);
  db.prepare("INSERT INTO operator_payout_profiles VALUES(?,?,1)").run(source, owner);
  expect((await read(source)).status).toBe(404);
});

it("requires a signed-in operator and valid IDs before querying", async () => {
  state.auth.mockResolvedValueOnce({ ok: false, error: Response.json({}, { status: 401 }) });
  const denied = await read(source);
  expect(denied.status).toBe(401);
  expect(denied.headers.get("cache-control")).toBe("private, no-store");
  expect((await read("bad")).status).toBe(400);
  expect(state.query).not.toHaveBeenCalled();
});
