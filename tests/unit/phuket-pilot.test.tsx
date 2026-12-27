import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PhuketPilot } from "@/app/(marketing)/for-businesses/phuket/phuket-pilot";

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
    container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

it("renders a static English page and reads Thai and partner attribution only on the client", async () => {
  window.history.replaceState(null, "", "/for-businesses/phuket?lang=th&via=partner");
  expect(renderToString(<PhuketPilot />)).toContain('lang="en" dir="ltr"');
  await render("?lang=th&via=partner&email=private");
  expect(container.querySelector("main")?.lang).toBe("th");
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
  expect(container.querySelector<HTMLInputElement>("input[readonly]")?.value)
    .toBe("https://vakaygo.com/for-businesses/phuket?via=referral&lang=th");
  expect(container.querySelector('a[href="mailto:support@vakaygo.com"]')).toBeTruthy();
  expect(container.querySelector('a[href="/privacy"]')).toBeTruthy();
});

it("preserves the form during language changes, captures referrals and forwards the honeypot", async () => {
  await render("?lang=th&via=referral");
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
