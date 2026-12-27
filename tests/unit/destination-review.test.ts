import { describe, expect, it } from "vitest";
import { reviewExpansion, reviewFile } from "@/scripts/lib/destination-review";

const proposal = {
  asOf: "2026-12-27", mode: "private_review", marketStatus: "inactive", bookings: false, outreach: false,
  markets: [{ name: "Phuket", country: "Thailand", region: "Southeast Asia", currency: "THB", iso: "TH",
    slug: "phuket", timezone: "Asia/Bangkok", is_active: false }],
  candidates: [{ destination_slug: "phuket", position: 1, type: "tour", name: "Sea & Sky",
    source: "https://www.seasky.example/boat", status: "review", place_id: "sample" }],
  unresolved: [],
};
const snapshot = { markets: [], listings: [], queue: [] };

describe("private expansion review", () => {
  it("uses the import limits and separates unresolved prospects from single matches", () => {
    const data = reviewFile.parse({ ...proposal, unresolved: [{
      destination_slug: "phuket", type: "transfer", name: "Airport Cars",
      source: "https://cars.example/", reason: "ambiguous",
    }] });
    expect(reviewExpansion(data, snapshot)).toMatchObject({
      candidates: 1, unresolved: 1, conflicts: [], minimumRuns: 1, perRun: 24, perMonth: 700,
    });
  });

  it("refuses activation, contact, money and malformed or unlinked market data", () => {
    const m = proposal.markets[0], c = proposal.candidates[0];
    for (const patch of [
      { outreach: true }, { bookings: true }, { markets: [{ ...m, is_active: true }] },
      { markets: [{ ...m, timezone: "wrong/zone" }] }, { markets: [m, m] },
      { candidates: [c, c] }, { candidates: [{ ...c, destination_slug: "bali" }] },
      { candidates: [{ ...c, type: "other" }] }, { candidates: [{ ...c, status: "waiting" }] },
      { candidates: [{ ...c, price: 100 }] }, { candidates: [{ ...c, source: "file:///tmp" }] },
    ]) expect(reviewFile.safeParse({ ...proposal, ...patch }).success).toBe(false);
  });

  it("checks aliases, normalized names, sites, inactive destinations and every queue status", () => {
    const plan = reviewFile.parse(proposal);
    const result = reviewExpansion(plan, {
      markets: [{ name: "Phukét", slug: "elsewhere" }],
      listings: [{ title: "Séa Sky", website: "https://seasky.example", gid: null, pid: "sample" }],
      queue: [{ place_id: "sample", status: "skipped" }, { place_id: "other", status: "waiting" }],
    });
    expect(result.waiting).toBe(1);
    expect(result.minimumRuns).toBe(0);
    expect(result.destinationConflicts).toEqual(["phuket"]);
    expect(result.conflicts[0].issues).toEqual([
      "existing or repeated destination", "listed place", "queued place", "listed name", "listed website",
    ]);
    expect(reviewExpansion(plan, { ...snapshot, listings: [{
      title: "Changed", website: null, gid: "sample", pid: null,
    }] }).conflicts[0].issues).toEqual(["listed place"]);
  });

  it("flags both sides of a possible duplicate regardless of file order", () => {
    const c = proposal.candidates[0];
    const plan = reviewFile.parse({ ...proposal, candidates: [c, { ...c, position: 2 }] });
    const result = reviewExpansion(plan, snapshot);
    expect(result.conflicts).toHaveLength(2);
    for (const item of result.conflicts) expect(item.issues).toEqual(["repeated place", "repeated name", "shared website"]);
  });
});
