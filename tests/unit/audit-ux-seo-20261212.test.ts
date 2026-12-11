// @vitest-environment node
import { describe, expect, it } from "vitest";
import { buildGuideTitle, dedupeLocationInText, stripTemplatedDescription } from "@/lib/listing-seo";
import { foldAccents, parseSearchQuery, stemTerm } from "@/lib/search-terms";

describe("duplicate location cleanup (857 live listings)", () => {
  it("collapses adjacent repeated island spellings in body and meta copy", () => {
    expect(
      stripTemplatedDescription(
        "Mongoose Beach is located in St Kitts & Nevis, St. Kitts & Nevis and welcomes visitors."
      )
    ).toBe("Mongoose Beach is located in St. Kitts & Nevis and welcomes visitors.");

    expect(
      stripTemplatedDescription(
        "DADS is a popular restaurant & local dining in St Lucia, St. Lucia, serving dinner."
      )
    ).toBe("DADS is a restaurant & local dining in St. Lucia, serving dinner.");

    expect(
      dedupeLocationInText("Located in St Vincent and the Grenadines, St. Vincent & the Grenadines.")
    ).toBe("Located in St. Vincent & the Grenadines.");

    expect(
      dedupeLocationInText("Enjoy beachfront views in Barbados, Barbados.")
    ).toBe("Enjoy beachfront views in Barbados.");
  });

  it("preserves distinct town + island locations untouched", () => {
    expect(
      dedupeLocationInText("Located at Arikok National Park, Savaneta, Aruba.")
    ).toBe("Located at Arikok National Park, Savaneta, Aruba.");
    expect(
      dedupeLocationInText("Based in Grand Anse, Grenada.")
    ).toBe("Based in Grand Anse, Grenada.");
  });
});

describe("guide SEO title budget & dynamic year", () => {
  it("caps long DB guide titles to <= 60 chars and updates stale (2026) year", () => {
    const samples = [
      "St. Vincent & the Grenadines Travel Guide (2026): Local Stays, Charters & Dining",
      "Hvar, Split & Dalmatian Coast Travel Guide (2026): Dalmatian Palaces & Yachting",
      "Mallorca Travel Guide (2026): Serra de Tramuntana Cliffs, Turquoise Coves & Local Eats",
      "Amalfi Coast & Capri Travel Guide (2026): Cliffside Lemon Groves & Sea Caves",
    ];
    for (const raw of samples) {
      const formatted = buildGuideTitle(null, raw, 2027);
      expect(formatted.length).toBeLessThanOrEqual(60);
      expect(formatted).toContain("(2027)");
      expect(formatted).not.toContain("(2026)");
      expect(formatted).not.toMatch(/\| VakayGo.*\| VakayGo/);
    }
  });

  it("strips duplicate | VakayGo suffixes from stored metaTitle", () => {
    expect(buildGuideTitle("Grenada Travel Guide (2026) | VakayGo", "Fallback", 2027)).toBe(
      "Grenada Travel Guide (2027) | VakayGo"
    );
  });
});

describe("search accent folding and plural stemming", () => {
  it("folds accents in search terms and phrases", () => {
    expect(foldAccents("Curaçao Medellín Cancún Café")).toBe("Curacao Medellin Cancun Cafe");
    expect(parseSearchQuery("Curaçao fishing").terms).toEqual(["curacao", "fish"]);
    expect(parseSearchQuery("Medellín tours").terms).toEqual(["medellin", "tour"]);
  });

  it("stems buses, passes, and dishes cleanly", () => {
    expect(stemTerm("buses")).toBe("bus");
    expect(stemTerm("passes")).toBe("pass");
    expect(stemTerm("dishes")).toBe("dish");
    expect(stemTerm("beaches")).toBe("beach");
  });
});

describe("guides layout canonical isolation (404 protection)", () => {
  it("keeps canonical on guides/page.tsx and off guides/layout.tsx so /guides/* 404s do not leak canonical", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const layoutSrc = fs.readFileSync(path.join(process.cwd(), "app/(marketing)/guides/layout.tsx"), "utf8");
    const pageSrc = fs.readFileSync(path.join(process.cwd(), "app/(marketing)/guides/page.tsx"), "utf8");
    expect(layoutSrc).not.toContain("canonical");
    expect(pageSrc).toContain('canonical: "https://vakaygo.com/guides"');
  });
});
