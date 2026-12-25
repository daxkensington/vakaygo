// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ query: vi.fn(), fetch: vi.fn(), put: vi.fn(), revalidate: vi.fn(), error: vi.fn() }));
vi.mock("@neondatabase/serverless", () => ({ neon: () => ({ query: state.query }) }));
vi.mock("@vercel/blob", () => ({ put: state.put }));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: state.error } }));
vi.mock("@/lib/revalidate-listing", () => ({ revalidateListing: state.revalidate }));

import { GET } from "@/app/api/cron/add-listings/route";
import { IMPORTS_PER_MONTH, IMPORTS_PER_RUN, buildImportedListing, businessKind, importSlug, plainLetters, usableTown } from "@/lib/listing-import-copy";

const request = (secret = "fixture-cron") => new Request("http://localhost/api/cron/add-listings", { headers: { authorization: `Bearer ${secret}` } });
const place = (extra: Record<string, unknown> = {}) => ({
  name: "Café del Mar", business_status: "OPERATIONAL", types: ["cafe", "food"], url: "https://maps.google.com/?cid=1",
  formatted_address: "1 Bay Street, Rodney Bay, St Lucia", website: "https://cafe.example", rating: 4.8, user_ratings_total: 312,
  address_components: [{ long_name: "Rodney Bay", types: ["locality", "political"] }],
  geometry: { location: { lat: 14.07, lng: -60.95 } }, photos: [{ photo_reference: "ref", width: 1600 }], ...extra,
});
const candidate = (placeId = "p1", extra = {}) => ({ placeId, islandId: 4, type: "dining", position: 1, island: "St. Lucia", ...extra });

let rows: unknown[]; let listed: unknown[][]; let flag: unknown[];
const calls = (text: string) => state.query.mock.calls.filter(([sql]) => String(sql).includes(text));
const isPhoto = (url: string) => url.includes("/place/photo");

beforeEach(() => {
  vi.resetAllMocks();
  rows = [candidate()]; listed = []; flag = [];
  for (const [key, value] of Object.entries({ CRON_SECRET: "fixture-cron", GOOGLE_PLACES_API_KEY: "fixture-key", BLOB_READ_WRITE_TOKEN: "fixture-blob", DATABASE_URL: "postgres://fixture" })) vi.stubEnv(key, value);
  vi.stubGlobal("fetch", state.fetch);
  state.query.mockImplementation(async (sql: string) => {
    if (sql.includes("feature_flags")) return flag;
    if (sql.includes("SKIP LOCKED")) return rows;
    if (sql.startsWith("SELECT 1 FROM listings")) return listed.shift() ?? [];
    if (sql.includes("INSERT INTO listings")) return [{ id: "new" }];
    return [];
  });
  state.put.mockResolvedValue({ url: "https://blob.example/p.jpg" });
  state.fetch.mockImplementation(async (url: string) => isPhoto(url)
    ? new Response(new Uint8Array(20_000), { headers: { "content-type": "image/jpeg" } })
    : Response.json({ status: "OK", result: place() }));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("daily listing import", () => {
  it("rejects a wrong or unconfigured secret before any query or lookup", async () => {
    expect((await GET(request("wrong"))).status).toBe(401);
    vi.stubEnv("CRON_SECRET", "");
    expect((await GET(request(""))).status).toBe(401);
    expect(state.query).not.toHaveBeenCalled();
    expect(state.fetch).not.toHaveBeenCalled();
  });

  it("does nothing when switched off", async () => {
    flag = [{ enabled: false }];
    expect(await (await GET(request())).json()).toMatchObject({ state: "off", taken: 0 });
    expect(calls("SKIP LOCKED")).toHaveLength(0);
  });

  it("reserves within the day's and month's limit, and makes no lookup when none is left", async () => {
    rows = [];
    expect(await (await GET(request())).json()).toMatchObject({ state: "nothing_due" });
    expect(calls("SKIP LOCKED")[0][1]).toEqual([IMPORTS_PER_RUN, IMPORTS_PER_MONTH]);
    expect(state.fetch).not.toHaveBeenCalled();
  });

  it("publishes an open business with one lookup and one photo", async () => {
    expect(await (await GET(request())).json()).toMatchObject({ ok: true, taken: 1, added: 1, skipped: 0, failed: 0 });
    expect(state.fetch).toHaveBeenCalledTimes(2);
    const values = calls("INSERT INTO listings")[0][1];
    expect(values.slice(1, 5)).toEqual([4, "dining", "Café del Mar", "cafe-del-mar"]);
    expect(values[14]).toBe("https://blob.example/p.jpg");
    expect(state.revalidate).toHaveBeenCalledTimes(1);
  });

  it("does not look up a business that is already listed", async () => {
    listed = [[{}]];
    expect(await (await GET(request())).json()).toMatchObject({ added: 0, skipped: 1 });
    expect(state.fetch).not.toHaveBeenCalled();
  });

  it("does not fetch a photo when the page address is taken", async () => {
    listed = [[], [{}]];
    expect(await (await GET(request())).json()).toMatchObject({ added: 0, skipped: 1 });
    expect(state.fetch).toHaveBeenCalledTimes(1);
  });

  it.each([["not_open", { business_status: "CLOSED_PERMANENTLY" }], ["no_contact", { website: undefined }], ["no_photo", { photos: [] }]])("skips a business for good: %s", async (reason, extra) => {
    state.fetch.mockResolvedValue(Response.json({ status: "OK", result: place(extra) }));
    expect(await (await GET(request())).json()).toMatchObject({ added: 0, skipped: 1 });
    expect(calls("status='skipped'")[0][1]).toEqual(["p1", reason]);
    expect(state.put).not.toHaveBeenCalled();
  });

  it("stops at once when Google refuses and leaves the rest waiting", async () => {
    rows = [candidate("p1"), candidate("p2"), candidate("p3")];
    state.fetch.mockResolvedValue(Response.json({ status: "OVER_QUERY_LIMIT" }));
    expect((await GET(request())).status).toBe(502);
    expect(state.fetch).toHaveBeenCalledTimes(1);
    expect(calls("status='skipped'")).toHaveLength(0);
  });

  it("leaves a business waiting when its photo fails, and carries on", async () => {
    rows = [candidate("p1"), candidate("p2")];
    let photos = 0;
    state.fetch.mockImplementation(async (url: string) => {
      if (!isPhoto(url)) return Response.json({ status: "OK", result: place() });
      if (photos++ === 0) throw new Error(`failed ${url}`);
      return new Response(new Uint8Array(20_000), { headers: { "content-type": "image/jpeg" } });
    });
    expect(await (await GET(request())).json()).toMatchObject({ added: 1, failed: 1, skipped: 0 });
    expect(JSON.stringify(state.error.mock.calls)).not.toContain("fixture-key");
  });
});

describe("listing copy", () => {
  const build = (extra = {}, type: "dining" | "tour" = "dining") => buildImportedListing({ type, placeId: "p1", island: "St. Lucia", result: place(extra), now: new Date("2027-01-02T00:00:00Z") });

  it("states only what Google returned and that the business has not joined", () => {
    const built = build({ editorial_summary: { overview: "Relaxed spot by the marina" } });
    if ("skip" in built) throw new Error("skipped");
    expect(built.listing.headline).toBe("Café in Rodney Bay, St. Lucia");
    expect(built.listing.description).toBe("Café del Mar is a café in Rodney Bay, St. Lucia. Relaxed spot by the marina. You will find it at 1 Bay Street, Rodney Bay, St Lucia. This business has not joined VakayGo yet, so please check opening hours, prices and availability with it directly before you go.");
    expect(built.listing.description).not.toMatch(/\$|best|top-rated|book/i);
    expect(built.listing).not.toHaveProperty("priceAmount");
    expect(built.listing.typeData).toMatchObject({ unclaimed: true, googlePlaceId: "p1", businessStatusCheckedAt: "2027-01-02T00:00:00.000Z" });
    expect(built.listing.typeData).not.toHaveProperty("email");
  });

  it("does not repeat a town that is already in the destination's name", () => {
    const built = buildImportedListing({ type: "dining", placeId: "p", island: "Medellín & Guatapé", result: place({ address_components: [{ long_name: "Medellín", types: ["locality"] }] }), now: new Date() });
    expect("listing" in built && built.listing.headline).toBe("Café in Medellín & Guatapé");
  });

  it("drops a town that is a road, a stray word or not in Latin script", () => {
    for (const bad of ["rd", "beach", "Main St", "garnnete nixonCalibishie", "Colombette ,Soufriere, St.Lucia", "Μύκονος", "12", null]) expect(usableTown(bad)).toBeNull();
    for (const good of ["Oía", "Old Road", "St. George’s", "Port d'Alcúdia", "Mykonos / Chora", "Bolands - Antigua"]) expect(usableTown(good)).toBe(good);
    const built = build({ address_components: [{ long_name: "rd", types: ["locality"] }] });
    expect("listing" in built && built.listing.headline).toBe("Café in St. Lucia");
    expect("listing" in built && built.listing.parish).toBeNull();
  });

  it("turns decorative letters into plain ones before naming the page", () => {
    const bold = [..."Tour"].map((c) => String.fromCodePoint(c.codePointAt(0)! + (c === "T" ? 0x1D5D4 - 65 : 0x1D5EE - 97))).join("");
    expect(bold).not.toBe("Tour");
    const built = build({ name: `${bold} por Medell\u00edn` });
    if ("skip" in built) throw new Error("skipped");
    expect(built.listing).toMatchObject({ title: "Tour por Medell\u00edn", slug: "tour-por-medellin" });
    expect(plainLetters("\uFF23af\u00e9 \u2112una")).toBe("Caf\u00e9 Luna");
    for (const untouched of ["Ca\u2019n Manolo\u2122", "\u00bd Moon", "Ta\u00edno N\u00ba 2", "\u039f\u03af\u03b1"]) expect(plainLetters(untouched)).toBe(untouched);
  });

  it("skips malformed results", () => {
    expect(build({ name: "★★★" })).toEqual({ skip: "incomplete" });
    expect(build({ name: "Ταβέρνα 2" })).toEqual({ skip: "incomplete" });
    expect(build({ geometry: {} })).toEqual({ skip: "incomplete" });
    expect(buildImportedListing({ type: "dining", placeId: "p", island: "X", result: null, now: new Date() })).toEqual({ skip: "not_open" });
  });

  it("names the kind of business from its type and name", () => {
    expect(businessKind("excursion", "Alizée plongée", [])).toBe("diving operator");
    expect(businessKind("excursion", "Provo Ponies", [])).toBe("horse riding operator");
    expect(businessKind("excursion", "Diversión Total", [])).toBe("activity operator");
    expect(businessKind("transport", "Azul Cars", ["car_rental"])).toBe("vehicle rental business");
    expect(businessKind("tour", "City Walks", ["travel_agency"])).toBe("tour operator");
    expect(importSlug("  Ca'n Manolo – Bar & Grill ")).toBe("ca-n-manolo-bar-grill");
  });
});
