import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PhuketPilot } from "@/app/(marketing)/for-businesses/phuket/phuket-pilot";
import { readProfile } from "@/app/(marketing)/for-businesses/phuket/service-profile";

vi.mock("@/components/operator/operator-guide", () => ({
  OperatorGuide: ({ market, language }: { market: string; language: string }) =>
    <aside data-guide={market} lang={language} />,
}));

let root: Root;
let container: HTMLDivElement;
const send = vi.fn();
const input = (name: string) => container.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", send);
  send.mockReset();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
});

async function render(query = "") {
  window.history.replaceState(null, "", "/for-businesses/phuket" + query);
  await act(async () => root.render(<PhuketPilot />));
}

function fillFields() {
  input("name").value = "  Test Owner ";
  input("businessName").value = "Pilot Tours";
  input("email").value = "test@owner.invalid";
  container.querySelector<HTMLInputElement>('[value="tour"]')!.checked = true;
}

async function submit() {
  await act(async () => {
    container.querySelector("#pilot-form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

it("renders a static English page and reads Thai and partner attribution only on the client", async () => {
  window.history.replaceState(null, "", "/for-businesses/phuket?lang=th&via=partner");
  expect(renderToString(<PhuketPilot />)).toContain('lang="en" dir="ltr"');
  await render("?lang=th&via=partner&email=private");
  expect(container.querySelector("main")?.lang).toBe("th");
  expect(container.querySelector('[data-guide="phuket"][lang="th"]')).toBeTruthy();
  expect(container.querySelector('a[href*="southeast-asia"]')?.getAttribute("href"))
    .toBe("/for-businesses/southeast-asia?via=partner");
  expect(container.querySelector("#pilot-form aside")).toBeNull();
  expect(container.textContent).toContain("ภูเก็ต");
  expect(container.textContent).toContain("09:00–17:00");
  expect(container.querySelector('a[href="/privacy"]')).toBeTruthy();
  expect(input("name").maxLength).toBe(120);
  expect(input("businessName").maxLength).toBe(200);
  expect(input("email").maxLength).toBe(254);
  expect(input("consent").required).toBe(true);
  expect(input("consent").checked).toBe(false);
  fillFields();
  await submit();
  expect(send).not.toHaveBeenCalled();
  input("consent").checked = true;
  send.mockResolvedValue(new Response(JSON.stringify({ success: true })));
  await submit();
  expect(send).toHaveBeenCalledTimes(1);
  const [url, request] = send.mock.calls[0];
  expect(url).toEqual("/api/operator-interest");
  expect(request.method).toBe("POST");
  expect(JSON.parse(request.body)).toEqual({
    name: "Test Owner", email: "test@owner.invalid", businessName: "Pilot Tours",
    service: "tour", language: "th", source: "partner", consent: true, website: "",
  });
  expect(container.querySelector("form")).toBeNull();
  expect(container.querySelector("#pilot-form")).toBeTruthy();
  expect(container.textContent).toContain("สิ่งที่เตรียมได้ตอนนี้");
  expect(container.querySelector<HTMLInputElement>("input[readonly]")?.value)
    .toBe("https://vakaygo.com/for-businesses/phuket?via=referral&lang=th");
  expect(container.querySelector('a[href="mailto:support@vakaygo.com"]')).toBeTruthy();
  expect(container.querySelector('a[href="/privacy"]')).toBeTruthy();
});

it("leaves contact details and ambiguous sources out of the destination selector", async () => {
  await render("?via=partner&via=referral&email=private");
  expect(container.querySelector('a[href*="southeast-asia"]')?.getAttribute("href"))
    .toBe("/for-businesses/southeast-asia");
});

it("preserves the form during language changes, captures referrals and forwards the honeypot", async () => {
  await render("?lang=th&via=referral");
  expect(container.querySelector('a[href*="southeast-asia"]')?.getAttribute("href"))
    .toBe("/for-businesses/southeast-asia?via=referral");
  fillFields();
  input("consent").checked = true;
  input("website").value = "bot.invalid";
  const english = container.querySelector<HTMLButtonElement>('button[lang="en"]')!;
  await act(async () => english.click());
  expect(container.querySelector("main")?.lang).toBe("en");
  expect(input("businessName").value).toBe("Pilot Tours");
  expect(container.textContent).toContain("Monday to Friday, 09:00–17:00 Bangkok time");
  send.mockResolvedValue(new Response(JSON.stringify({ success: true })));
  await submit();
  expect(JSON.parse(send.mock.calls[0][1].body)).toMatchObject({ source: "referral", language: "en", website: "bot.invalid" });
  expect(container.querySelector<HTMLInputElement>("input[readonly]")?.value)
    .toBe("https://vakaygo.com/for-businesses/phuket?via=referral&lang=en");
});

it("fails safely on rejected or incomplete responses, preserves input, and ignores unknown query values", async () => {
  await render("?lang=unknown&via=untrusted");
  fillFields();
  input("consent").checked = true;
  send.mockResolvedValueOnce(new Response(JSON.stringify({ success: true }), { status: 429 }))
    .mockResolvedValueOnce(new Response(JSON.stringify({ success: false })))
    .mockRejectedValueOnce(new Error("network down"));
  await submit();
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("Too many requests");
  expect(JSON.parse(send.mock.calls[0][1].body)).toMatchObject({ source: "direct", language: "en" });
  await submit();
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("try again");
  await submit();
  expect(input("businessName").value).toBe("Pilot Tours");
  expect(container.querySelector("input[readonly]")).toBeNull();
});

const editor = () => container.querySelector<HTMLTextAreaElement>("#pilot-form textarea")!;
const button = (text: string) => Array.from(container.querySelectorAll("button")).find(item => item.textContent === text)!;
const click = async (text: string) => act(async () => button(text).click());

async function write(name: string, value: string) {
  const field = input(name);
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
  await act(async () => { field.dispatchEvent(new Event("input", { bubbles: true })); });
}

it("sends only service text for drafting and registers only a reviewed, edited profile", async () => {
  await render("?lang=th&via=partner");
  fillFields();
  const text = "รถรับส่งจากสนามบินภูเก็ตไปป่าตอง 900 บาทต่อคัน รับได้ 4 คน";
  expect(editor().maxLength).toBe(600);
  editor().value = text;
  send.mockResolvedValueOnce(Response.json({ engine: "ai", draft: {
    title: "รถรับส่งไปป่าตอง", priceTHB: 900, unit: "vehicle", capacity: 4, confirmed: true,
  } }));
  await click("ให้ AI ช่วยร่าง");
  const [url, request] = send.mock.calls[0];
  expect(url).toBe("/api/operator-guide");
  expect(JSON.parse(request.body)).toEqual({ language: "th", market: "phuket", description: text });
  expect(input("consent").checked).toBe(false);
  expect(input("confirmed").checked).toBe(false);
  expect(input("priceTHB").value).toBe("900");
  input("consent").checked = true;
  await submit();
  expect(send).toHaveBeenCalledTimes(1);
  await act(async () => input("confirmed").click());
  await write("priceTHB", "950.25");
  expect(input("confirmed").checked).toBe(false);
  await act(async () => input("confirmed").click());
  send.mockResolvedValueOnce(Response.json({ success: true }));
  await submit();
  expect(send.mock.calls[1][0]).toBe("/api/operator-interest");
  const body = JSON.parse(send.mock.calls[1][1].body);
  expect(body.profile).toEqual({ title: "รถรับส่งไปป่าตอง", priceTHB: 950.25, unit: "vehicle", capacity: 4, confirmed: true });
  expect(body).not.toHaveProperty("description");
  expect(body.source).toBe("partner");
});

it("keeps existing edits, preserves price and unit as a pair, and lets the owner skip a draft", async () => {
  await render();
  await click("Enter manually");
  await write("title", "Private boat tour");
  await write("priceTHB", "1500");
  editor().value = "Boat tour, 800 THB per person, up to 8 guests";
  send.mockResolvedValueOnce(Response.json({ engine: "ai", draft: {
    title: "Island tour", priceTHB: 800, unit: "person", capacity: 8,
  } }));
  await click("Draft with AI");
  expect(input("title").value).toBe("Private boat tour");
  expect(input("priceTHB").value).toBe("1500");
  expect(container.querySelector<HTMLSelectElement>('[name="unit"]')!.value).toBe("");
  expect(input("capacity").value).toBe("8");
  await click("Skip profile");
  fillFields();
  input("consent").checked = true;
  send.mockResolvedValueOnce(Response.json({ success: true }));
  await submit();
  expect(JSON.parse(send.mock.calls[1][1].body)).not.toHaveProperty("profile");
});

it("blocks contact details locally and allows manual registration if drafting is unavailable", async () => {
  await render();
  editor().value = "Boat trip contact me at test@example.org";
  await click("Draft with AI");
  expect(send).not.toHaveBeenCalled();
  expect(container.textContent).toContain("Remove personal");
  editor().value = "Private boat trip";
  send.mockResolvedValueOnce(Response.json({ engine: "guide", draft: null }));
  await click("Draft with AI");
  expect(container.textContent).toContain("No draft available");
  await write("title", "Boat trip");
  await act(async () => input("confirmed").click());
  fillFields();
  input("consent").checked = true;
  send.mockResolvedValueOnce(Response.json({ success: true }));
  await submit();
  expect(JSON.parse(send.mock.calls[1][1].body).profile).toEqual({ title: "Boat trip", confirmed: true });
});

it("rejects invalid prices, missing units and out-of-range capacities before registration", () => {
  const invalid = [
    { title: "A" }, { title: "Boat trip test@example.org" }, { priceTHB: "500" }, { unit: "person" }, { priceTHB: "1.789", unit: "person" },
    { priceTHB: "10000001", unit: "group" }, { priceTHB: "0", unit: "group" }, { capacity: "501" }, { capacity: "1.5" },
  ];
  for (const data of invalid) {
    const form = new FormData();
    form.set("title", "Tour");
    form.set("confirmed", "on");
    for (const [key, val] of Object.entries(data)) form.set(key, val);
    expect(readProfile(form)).toBe(false);
  }
});
