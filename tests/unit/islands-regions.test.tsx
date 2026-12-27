import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { drizzle } from "drizzle-orm/pg-proxy";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import IslandsPage, { metadata } from "@/app/(platform)/islands/page";

const query = vi.hoisted(() => vi.fn());
vi.mock("@/server/db", () => ({ createDb: () => drizzle(query) }));
vi.mock("@/components/layout/header", () => ({ Header: () => null }));
vi.mock("@/components/layout/footer", () => ({ Footer: () => null }));
vi.mock("next/link", () => ({ default: (props: React.ComponentProps<"a">) => React.createElement("a", props) }));
vi.mock("next/image", () => ({
  default: ({ src, alt }: { src: string; alt: string }) => React.createElement("img", { src, alt }),
}));

beforeEach(() => {
  vi.stubGlobal("React", React);
  query.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

// Supply the DB rows at the driver boundary so the page still builds the real public query.
async function render(rows: (string | number | null)[][]) {
  query.mockResolvedValueOnce({ rows });
  const container = document.createElement("div");
  container.innerHTML = renderToStaticMarkup(await IslandsPage());
  return container;
}

it("uses the active destination query, preserves established sections and includes new regions in HTML and structured data", async () => {
  const page = await render([
    [1, "phuket", "Phuket", "Thailand", null, null, "Southeast Asia", 1, 0],
    [2, "crete", "Crete", "Greece", null, null, "Mediterranean", 2, 6],
    [3, "grenada", "Grenada", "Grenada", null, null, "Caribbean", 3, 2],
    [4, "cartagena", "Cartagena", "Colombia", null, null, "Latin America", 4, 3],
    [5, "bali", "Bali", "Indonesia", null, "/images/islands/bali.jpg", " Southeast Asia ", 5, 1],
  ]);
  expect(query).toHaveBeenCalledTimes(1);
  const [sql, params] = query.mock.calls[0];
  const active = /where .*?"islands"\."is_active" = \$(\d+)/i.exec(sql);
  expect(active).toBeTruthy();
  expect(params[Number(active![1]) - 1]).toBe(true);
  expect(sql).toMatch(/count\(case when .*"listings"\."status"/i);
  expect(Array.from(page.querySelectorAll("h2"), h => h.textContent)).toEqual([
    "Caribbean Islands", "Latin America & Central America", "Mediterranean Islands & Coasts", "Southeast Asia",
  ]);
  expect(Array.from(page.querySelectorAll("a"), a => a.getAttribute("href")))
    .toEqual(["/grenada", "/cartagena", "/crete", "/phuket", "/bali"]);
  expect(page.textContent).toContain("4Global Regions");
  expect(page.textContent).toContain("2 destinations · 1 listing");
  expect(page.querySelector('a[href="/grenada"] img')?.getAttribute("src")).toBe("/images/islands/grenada.jpg");
  expect(page.querySelector('a[href="/bali"] img')?.getAttribute("src")).toBe("/images/islands/bali.jpg");
  expect(page.querySelector('a[href="/phuket"] img')).toBeNull();
  const jsonLd = JSON.parse(page.querySelector("script")!.textContent!);
  expect(jsonLd.includesAttraction.map((item: { name: string }) => item.name))
    .toEqual(["Phuket", "Crete", "Grenada", "Cartagena", "Bali"]);
  expect(jsonLd).not.toHaveProperty("geo");
  expect(JSON.stringify(metadata) + page.innerHTML).not.toMatch(/caribbean-hero|34 Caribbean/);
});

it("omits regions without public rows and keeps unnamed destinations outside the Caribbean", async () => {
  const page = await render([
    [1, "mauritius", "Mauritius", "Mauritius", null, null, "Indian Ocean", 1, 1],
    [2, "unknown", "Unassigned", "Example", null, null, null, 2, 0],
  ]);
  expect(Array.from(page.querySelectorAll("h2"), h => h.textContent)).toEqual(["Indian Ocean", "Other destinations"]);
  expect(page.textContent).not.toMatch(/Caribbean|Mediterranean|Latin America/);
  expect(page.querySelectorAll("a")).toHaveLength(2);
  expect(page.querySelectorAll("img")).toHaveLength(0);
});
