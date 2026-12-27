import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
const navigation = vi.hoisted(() => ({ query: "role=operator" }));
vi.mock("next/navigation", () => ({ useRouter: () => router, useSearchParams: () => new URLSearchParams(navigation.query) }));
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ user: null, refresh: vi.fn() }) }));
vi.mock("@/lib/analytics", () => ({ analytics: { signUp: vi.fn() } }));
vi.mock("next/link", () => ({ default: ({ children, ...props }: React.ComponentProps<"a">) => React.createElement("a", props, children) }));
import SignUpPage from "@/app/auth/signup/page";
import SignInPage from "@/app/auth/signin/page";
import VerifyEmailPage from "@/app/(platform)/auth/verify-email/page";

let container: HTMLDivElement; let root: Root; let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.clearAllMocks(); navigation.query = "role=operator";
  vi.stubGlobal("React", React); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fetchMock = vi.fn(async () => new Response(JSON.stringify({ user: { role: "operator", emailVerified: false } }), { headers: { "Content-Type": "application/json" } }));
  vi.stubGlobal("fetch", fetchMock); container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
async function submit() { await act(async () => container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))); }

it("sends a successful signup to inbox verification without attempting password sign-in or opening the business area", async () => {
  await act(async () => root.render(<SignUpPage />)); await submit();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock).toHaveBeenCalledWith("/api/auth/signup", expect.objectContaining({ method: "POST" }));
  expect(router.push).toHaveBeenCalledExactlyOnceWith("/auth/verify-email");
});

it("carries a listing claim through signup and into inbox verification", async () => {
  navigation.query = "role=operator&claim=20000000-0000-4000-8000-000000000009";
  await act(async () => root.render(<SignUpPage />));
  expect(container.textContent).toContain("you return to this business");
  await submit();
  expect(fetchMock).toHaveBeenCalledWith("/api/auth/signup", expect.objectContaining({
    body: expect.stringContaining("\"claimListingId\":\"20000000-0000-4000-8000-000000000009\""),
  }));
  expect(router.push).toHaveBeenCalledExactlyOnceWith("/auth/verify-email?claim=20000000-0000-4000-8000-000000000009");
});

const listingId = "20000000-0000-4000-8000-000000000009";
const preview = (id: string, title: string, claimVerified = false) => Response.json({
  listing: { id, title, slug: "harbor-kayaks", islandName: "Grenada", islandSlug: "grenada", claimVerified },
});
const renderSignup = async (query: string) => {
  navigation.query = query;
  await act(async () => root.render(<SignUpPage />));
};

it.each([`claim=${listingId}`, `role=traveler&claim=${listingId}`, `next=/operator/claim/${listingId}`])(
  "shows the listing and sign-in before both signup options and keeps a business account for %s", async query => {
    const assign = vi.spyOn(window.location, "assign").mockImplementation(() => {});
    fetchMock.mockResolvedValueOnce(preview(listingId, "Harbor Kayaks"));
    await renderSignup(query);
    const text = container.textContent!;
    expect(text).toContain("You are claiming Harbor Kayaks in Grenada");
    expect(text).toContain("Use your business email");
    expect(text).toContain("email code, text, call or team review");
    expect(text).toContain("Claiming does not enable bookings");
    expect(text).not.toContain("Change role");
    expect(container.querySelector(`a[href="/auth/signin?next=/operator/claim/${listingId}"]`)?.textContent).toBe("Sign in to continue");
    expect(text.indexOf("Harbor Kayaks")).toBeLessThan(text.indexOf("Continue with Google"));
    expect(text.indexOf("Sign in to continue")).toBeLessThan(text.indexOf("Continue with Google"));
    expect(text.indexOf("Sign in to continue")).toBeLessThan(text.indexOf("Full Name"));
    await act(async () => Array.from(container.querySelectorAll("button")).find(b => b.textContent?.includes("Continue with Google"))!.click());
    const google = new URL(assign.mock.calls[0][0]);
    expect(google.pathname).toBe("/api/auth/google");
    expect(Object.fromEntries(google.searchParams)).toEqual({ role: "operator", claim: listingId });
    await submit();
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toMatchObject({ role: "operator", claimListingId: listingId });
    expect(router.push).toHaveBeenCalledExactlyOnceWith(`/auth/verify-email?claim=${listingId}`);
  },
);

it("clears the previous listing immediately and ignores a late response after navigation", async () => {
  const second = "20000000-0000-4000-8000-000000000010";
  const third = "20000000-0000-4000-8000-000000000011";
  let finish!: (value: Response) => void;
  fetchMock.mockResolvedValueOnce(preview(listingId, "First business"))
    .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce(preview(third, "Current business", true));
  await renderSignup(`claim=${listingId}`);
  expect(container.textContent).toContain("First business");
  await renderSignup(`claim=${second}`);
  expect(container.textContent).not.toContain("First business");
  await renderSignup(`claim=${third}`);
  expect(fetchMock.mock.calls[1][1].signal.aborted).toBe(true);
  await act(async () => finish(preview(second, "Stale business")));
  expect(container.textContent).toContain("Already claimed Current business");
  expect(container.textContent).not.toContain("Stale business");
  expect(container.textContent).not.toContain("claim instantly");
  await renderSignup("");
  expect(container.textContent).not.toContain("Current business");
  expect(container.textContent).toContain("How will you use VakayGo?");
});

it("keeps traveler signup available outside a claim and resets the role for a new claim even if lookup fails", async () => {
  await renderSignup("claim=invalid");
  await act(async () => Array.from(container.querySelectorAll("button")).find(b => b.textContent?.includes("Traveler"))!.click());
  expect(container.textContent).toContain("Signing up as a traveler");
  expect(container.textContent).toContain("Change role");
  expect(fetchMock).not.toHaveBeenCalled();
  fetchMock.mockResolvedValueOnce(Response.json({}, { status: 503 }));
  await renderSignup(`claim=${listingId}`);
  expect(container.textContent).not.toContain("Change role");
  await submit();
  expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toMatchObject({ role: "operator", claimListingId: listingId });
});

it("keeps a claim listing when a signed-out visitor chooses sign up", async () => {
  navigation.query = "next=/operator/claim/20000000-0000-4000-8000-000000000009";
  await act(async () => root.render(<SignInPage />));
  expect(container.querySelector("a[href='/auth/signup?role=operator&claim=20000000-0000-4000-8000-000000000009']")).not.toBeNull();
});

it("keeps the listing on email-link recovery from the verification page", async () => {
  navigation.query = "claim=20000000-0000-4000-8000-000000000009";
  await act(async () => root.render(<VerifyEmailPage />));
  expect(container.querySelector("a[href='/auth/signin?method=email&next=/operator/claim/20000000-0000-4000-8000-000000000009']")?.textContent).toContain("email sign-in link");
});

it("offers unauthenticated email-link recovery instead of a resend button that requires an existing session", async () => {
  navigation.query = ""; await act(async () => root.render(<VerifyEmailPage />));
  expect(container.querySelector('a[href="/auth/signin?method=email"]')?.textContent).toContain("email sign-in link");
  expect(container.textContent).toContain("You do not need to be signed in");
  expect(container.querySelector("button")).toBeNull(); expect(fetchMock).not.toHaveBeenCalled();
});

it("sends the claim listing with an email sign-in link", async () => {
  navigation.query = "method=email&next=/operator/claim/20000000-0000-4000-8000-000000000009";
  fetchMock.mockImplementation(async () => new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } }));
  await act(async () => root.render(<SignInPage />));
  const email = container.querySelector("input[type='email']") as HTMLInputElement;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(email, "owner@example.com");
    email.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const button = Array.from(container.querySelectorAll("button")).find((item) => item.textContent?.includes("Email me a sign-in link"));
  await act(async () => { button?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
  expect(fetchMock).toHaveBeenCalledWith("/api/auth/magic-link", expect.objectContaining({
    method: "POST",
    body: JSON.stringify({ email: "owner@example.com", claimListingId: "20000000-0000-4000-8000-000000000009" }),
  }));
});

it("asks someone sent here for an email link only for the email address, with the other ways one press away", async () => {
  navigation.query = "method=email&next=/operator/setup/20000000-0000-4000-8000-000000000009";
  fetchMock.mockImplementation(async () => Response.json({ ok: true }));
  await act(async () => root.render(<SignInPage />));
  expect(container.querySelector("#signin-password")).toBeNull(); expect(container.textContent).not.toContain("Continue with Google");
  const email = container.querySelector<HTMLInputElement>("#signin-email")!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(email, "owner@example.invalid"); email.dispatchEvent(new Event("input", { bubbles: true })); });
  await submit();
  expect(fetchMock).toHaveBeenCalledExactlyOnceWith("/api/auth/magic-link", expect.objectContaining({ method: "POST" }));
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ email: "owner@example.invalid", next: "/operator/setup/20000000-0000-4000-8000-000000000009" });
  expect(container.querySelector('[role="status"]')?.textContent).toContain("Check your email");
  await act(async () => Array.from(container.querySelectorAll("button")).find(button => button.textContent?.includes("Other ways to sign in"))!.click());
  expect(container.querySelector("#signin-password")).not.toBeNull(); expect(container.textContent).toContain("Continue with Google");
});

it("keeps inbox recovery visible when password sign-in rejects an unverified account", async () => {
  navigation.query = "";
  fetchMock.mockImplementation(async () => new Response(JSON.stringify({ error: "Verify your email before signing in" }), { status: 403 }));
  await act(async () => root.render(<SignInPage />)); await submit();
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("Verify your email");
  expect(container.textContent).toContain("Email not verified");
  expect(Array.from(container.querySelectorAll("button")).some(button => button.textContent?.trim() === "Email me a sign-in link")).toBe(true);
  expect(fetchMock).toHaveBeenCalledTimes(1); expect(router.push).not.toHaveBeenCalled();
});
