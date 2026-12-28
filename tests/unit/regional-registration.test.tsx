import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Registration } from "@/app/(marketing)/for-businesses/southeast-asia/registration";
import type { RegionalLanguage, RegionalMarket, RegionalSource } from "@/lib/regional-registration";

vi.mock("next/link", () => ({ default: (props: React.ComponentProps<"a">) => <a {...props} /> }));

let root: Root;
let container: HTMLDivElement;
const send = vi.fn();
const input = (name: string) => container.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
const form = () => container.querySelector<HTMLFormElement>("form#registration-form")!;

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", send);
  send.mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function render(market: RegionalMarket, language: RegionalLanguage, source: RegionalSource = "direct") {
  await act(async () => root.render(<Registration market={market} language={language} source={source} />));
}

function fill(service = "tour") {
  input("name").value = " Owner ";
  input("businessName").value = " Local Business ";
  input("email").value = "owner@example.invalid";
  container.querySelector("select")!.value = service;
  input("consent").checked = true;
}

async function submit() {
  await act(async () => {
    form().dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

const referral = () => container.querySelector<HTMLInputElement>("input[readonly]");
const copyButton = () => container.querySelector<HTMLButtonElement>('button[type="button"]');

it.each([
  ["koh-samui", "en", "Koh Samui", "Referral link", "Copy link", "Link copied"],
  ["krabi", "th", "กระบี่", "ลิงก์แนะนำโครงการ", "คัดลอกลิงก์", "คัดลอกลิงก์แล้ว"],
  ["bali", "id", "Bali", "Tautan rujukan", "Salin tautan", "Tautan disalin"],
  ["da-nang", "vi", "Đà Nẵng", "Liên kết giới thiệu", "Sao chép liên kết", "Đã sao chép liên kết"],
] as const)("copies only a public %s registration link in %s after an explicit click", async (market, language, place, label, action, done) => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  await render(market, language, "partner");
  expect(referral()).toBeNull();
  expect(copyButton()).toBeNull();
  fill();
  send.mockResolvedValueOnce(Response.json({ success: true }));
  await submit();
  const url = `https://vakaygo.com/for-businesses/southeast-asia?market=${market}&lang=${language}&via=referral`;
  expect(document.activeElement).toBe(container.querySelector("h2"));
  expect(container.querySelector("h3")?.textContent).toContain(place);
  expect(referral()?.getAttribute("aria-label")).toBe(label);
  expect(referral()?.value).toBe(url);
  expect(copyButton()?.textContent).toBe(action);
  expect(writeText).not.toHaveBeenCalled();
  await act(async () => copyButton()!.click());
  expect(writeText).toHaveBeenCalledExactlyOnceWith(url);
  expect(copyButton()?.querySelector('[aria-live="polite"]')?.textContent).toBe(done);
  expect(send).toHaveBeenCalledTimes(1);
  expect(JSON.parse(send.mock.calls[0][1].body).source).toBe("partner");
  await render("bangkok", "en");
  expect(referral()).toBeNull();
  expect(input("consent").checked).toBe(false);
});

it.each(["unavailable", "denied"])("selects a manual link if clipboard access is %s", async reason => {
  const writeText = vi.fn().mockRejectedValue(new Error("Clipboard blocked"));
  vi.stubGlobal("navigator", reason === "denied" ? { clipboard: { writeText } } : {});
  await render("bali", "id");
  fill();
  send.mockResolvedValueOnce(Response.json({ success: true }));
  await submit();
  await act(async () => copyButton()!.click());
  const field = referral()!;
  expect(document.activeElement).toBe(field);
  expect(field.selectionStart).toBe(0);
  expect(field.selectionEnd).toBe(field.value.length);
  expect(field.value).toBe("https://vakaygo.com/for-businesses/southeast-asia?market=bali&lang=id&via=referral");
  expect(container.querySelector('[role="status"]')?.textContent).toContain("salin secara manual");
  expect(copyButton()?.textContent).toBe("Salin tautan");
  expect(send).toHaveBeenCalledTimes(1);
});

it.each([
  ["bangkok", "th", "กรุงเทพฯ", "tour", "สถานีรถไฟฟ้า"],
  ["krabi", "th", "กระบี่", "excursion", "ฤดูกาล"],
  ["koh-samui", "th", "เกาะสมุย", "stay", "ชื่อหาด"],
  ["bali", "id", "Bali", "spa", "hari raya"],
  ["da-nang", "vi", "Đà Nẵng", "transfer", "Hội An"],
  ["bangkok", "en", "Bangkok", "dining", "allergens"],
  ["bali", "en", "Bali", "transport", "luggage"],
  ["krabi", "en", "Krabi", "other", "cancellation"],
  ["thailand", "th", "ประเทศไทย", "stay", "จังหวัดและอำเภอ"],
  ["thailand", "en", "Thailand", "tour", "Thai spelling"],
  ["vietnam", "vi", "Việt Nam", "tour", "tiếng Việt có dấu"],
  ["vietnam", "en", "Vietnam", "excursion", "Vietnamese accents"],
  ["indonesia-west", "id", "Indonesia Barat (WIB)", "tour", "jam buka dalam WIB"],
  ["indonesia-west", "en", "Western Indonesia (WIB)", "dining", "opening times in WIB"],
  ["indonesia-central", "id", "Indonesia Tengah (WITA)", "transport", "sambungan feri"],
  ["indonesia-central", "en", "Central Indonesia (WITA)", "transfer", "ferry connections"],
  ["indonesia-east", "id", "Indonesia Timur (WIT)", "stay", "bandara terdekat"],
  ["indonesia-east", "en", "Eastern Indonesia (WIT)", "transport", "nearest port or airport"],
  ["brunei", "en", "Brunei", "transfer", "riverside"],
  ["cambodia", "en", "Cambodia", "tour", "Khmer name"],
  ["laos", "en", "Laos", "excursion", "wet season"],
  ["malaysia", "en", "Malaysia", "stay", "state and town"],
  ["myanmar", "en", "Myanmar", "spa", "township"],
  ["philippines", "en", "the Philippines", "excursion", "barangay"],
  ["singapore", "en", "Singapore", "dining", "MRT station"],
  ["timor-leste", "en", "Timor-Leste", "transfer", "municipality and village"],
] as const)("collects scoped consent in %s (%s) and offers a %s checklist", async (market, language, place, service, tip) => {
  await render(market, language, "referral");
  expect(container.querySelector("h1")?.textContent).toContain(place);
  expect(input("consent").checked).toBe(false);
  expect(input("consent").required).toBe(true);
  const consent = input("consent").closest("label")!.textContent;
  expect(consent).toContain(place);
  expect(consent).toContain("09:00–17:00");
  expect([input("name").maxLength, input("businessName").maxLength, input("email").maxLength]).toEqual([120, 200, 254]);
  expect(input("website").closest("[hidden]")).toBeTruthy();
  expect(send).not.toHaveBeenCalled();
  send.mockResolvedValueOnce(Response.json({ success: true }));
  fill(service);
  await submit();
  expect(send).toHaveBeenCalledTimes(1);
  const [url, options] = send.mock.calls[0];
  expect(url).toBe("/api/regional-interest");
  expect(options.method).toBe("POST");
  expect(options.headers["Content-Type"]).toBe("application/json");
  expect(JSON.parse(options.body)).toEqual({
    market, language, source: "referral", service, name: "Owner", businessName: "Local Business",
    email: "owner@example.invalid", consent: true, website: "",
  });
  expect(form()).toBeNull();
  expect(container.querySelectorAll("ol li")).toHaveLength(3);
  expect(container.querySelector("ol")?.textContent).toContain(tip);
  expect(container.querySelector("h3")?.textContent).toContain(place);
  expect(referral()?.value).toBe(`https://vakaygo.com/for-businesses/southeast-asia?market=${market}&lang=${language}&via=referral`);
  expect(container.querySelector('a[href="/privacy"]')).toBeTruthy();
  expect(container.querySelector('a[href="mailto:support@vakaygo.com"]')).toBeTruthy();
});

it.each([
  ["indonesia-west", "WIB (UTC+7)"],
  ["indonesia-central", "WITA (UTC+8)"],
  ["indonesia-east", "WIT (UTC+9)"],
] as const)("explains contact hours for %s before consent", async (market, zone) => {
  await render(market, "en");
  expect(form().textContent).toContain(zone);
  expect(form().textContent).toContain("Email hours follow this local time.");
  fill();
  await render(market, "id");
  expect(form().textContent).toContain(zone);
  expect(form().textContent).toContain("Jadwal email mengikuti waktu setempat.");
  expect(input("consent").checked).toBe(false);
  expect(send).not.toHaveBeenCalled();
});

it("keeps an English-only destination in English when a previous language is unavailable", async () => {
  await render("philippines", "id");
  expect(container.querySelector("h1")?.textContent).toContain("in the Philippines");
  expect(input("consent").closest("label")?.textContent).toContain("local time in the Philippines");
  fill(); send.mockResolvedValueOnce(Response.json({ success: true }));
  await submit();
  expect(JSON.parse(send.mock.calls[0][1].body)).toMatchObject({ market: "philippines", language: "en" });
  expect(referral()?.value).toContain("market=philippines&lang=en&via=referral");
});

it("does not submit missing consent, whitespace or an unspecified service", async () => {
  await render("bangkok", "en");
  fill();
  input("consent").checked = false;
  await submit();
  fill();
  input("businessName").value = "  ";
  await submit();
  fill("");
  await submit();
  expect(send).not.toHaveBeenCalled();
  expect(container.querySelector('[role="alert"]')).toBeTruthy();
});

it("starts with a fresh form after a market, language or referral change", async () => {
  await render("krabi", "th");
  fill();
  await render("bangkok", "th");
  expect(input("consent").checked).toBe(false);
  expect(input("email").value).toBe("");
  fill();
  await render("bangkok", "en");
  expect(input("consent").checked).toBe(false);
  fill();
  await render("bangkok", "en", "partner");
  expect(input("consent").checked).toBe(false);
});

it("retains fields on throttling or unsuccessful responses and retries without a false confirmation", async () => {
  await render("bali", "id", "partner");
  fill("stay");
  send.mockResolvedValueOnce(new Response(null, { status: 429 }))
    .mockResolvedValueOnce(Response.json({ success: false }))
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(Response.json({ success: true }));
  await submit();
  expect(container.textContent).toContain("Terlalu banyak");
  expect(referral()).toBeNull();
  await submit();
  expect(container.querySelector("ol")).toBeNull();
  expect(copyButton()).toBeNull();
  await submit();
  expect(input("businessName").value.trim()).toBe("Local Business");
  await submit();
  expect(JSON.parse(send.mock.calls[3][1].body).source).toBe("partner");
  expect(container.textContent).toContain("Terima kasih");
});
