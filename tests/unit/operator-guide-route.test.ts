// @vitest-environment node
import { beforeEach, afterEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  env: { ANTHROPIC_API_KEY: "test-only", ANTHROPIC_CONCIERGE_MODEL: "configured-model" },
  verify: vi.fn(), budget: vi.fn(), fetch: vi.fn(),
}));
vi.mock("@/lib/env", () => ({ env: state.env }));
vi.mock("@/server/admin-auth", () => ({ verifySession: state.verify }));
vi.mock("@/server/usage-budget", () => ({
  budgetCaller: (_request: Request, userId?: string) => ({ ip: "local", userId }),
  consumeUsageBudget: state.budget,
}));
import { POST } from "@/app/api/operator-guide/route";

const origin = "https://example.invalid";
const question = { language: "en", market: "directory", question: "What does settlement involve?" };
const description = "Phuket airport to Patong, 900 THB per vehicle, up to 4 guests";
const listing = { language: "en", market: "phuket", description };
const proposal = { title: "Phuket airport to Patong", priceTHB: 900, unit: "vehicle", capacity: 4 };
const send = (data: unknown, headers: Record<string, string> = {}, signal?: AbortSignal) =>
  POST(new Request(origin + "/api/operator-guide", {
    method: "POST", headers: { origin, "Content-Type": "application/json", ...headers }, body: JSON.stringify(data), signal,
  }));
const result = async (data: unknown) => (await send(data)).json();
const answer = (obj: unknown) => state.fetch.mockResolvedValueOnce(Response.json({
  stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(obj) }],
}));
beforeEach(() => {
  state.env.ANTHROPIC_API_KEY = "test-only";
  state.verify.mockReset().mockResolvedValue(null);
  state.budget.mockReset().mockResolvedValue({ allowed: true, durable: true });
  vi.stubGlobal("fetch", state.fetch.mockReset());
});
afterEach(() => vi.unstubAllGlobals());

it.each([["vi", "Đăng ký thế nào?"], ["id", "Bagaimana cara mendaftar?"]])(
  "classifies registration questions in %s without accepting service drafts", async (language, text) => {
    answer({ topic: "start" });
    const request = { market: "regional", language, question: text };
    expect(await result(request)).toEqual({ topic: "start", engine: "ai" });
    expect((await send({ ...listing, market: "regional", language })).status).toBe(400);
    expect((await send({ ...request, email: "test@example.org" })).status).toBe(400);
    expect(state.budget).toHaveBeenCalledOnce();
  });

it.each(["Địa chỉ của tôi là 12 Test", "Số tài khoản: 1234", "Nama saya Test", "Nomor rekening: 123"])(
  "protects common sensitive registration details before using AI %#", async text => {
    expect(await result({ market: "regional", language: "vi", question: text })).toEqual({ topic: "privacy", engine: "guide" });
    expect(state.budget).not.toHaveBeenCalled();
    expect(state.fetch).not.toHaveBeenCalled();
  });

it("uses the existing account budget before one provider call and discloses only an approved topic", async () => {
  state.verify.mockResolvedValue({ userId: "operator-id", email: "private@example.invalid" });
  answer({ topic: "payouts" });
  const response = await send(question);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(await response.json()).toEqual({ topic: "payouts", engine: "ai" });
  expect(state.budget).toHaveBeenCalledWith("concierge", { ip: "local", userId: "operator-id" });
  expect(state.budget.mock.invocationCallOrder[0]).toBeLessThan(state.fetch.mock.invocationCallOrder[0]);
  expect(state.fetch).toHaveBeenCalledTimes(1);
  const [url, options] = state.fetch.mock.calls[0];
  expect(url).toBe("https://api.anthropic.com/v1/messages");
  const body = JSON.parse(options.body);
  expect(body.model).toBe("configured-model");
  expect(body.tools).toBeUndefined();
  expect(JSON.parse(body.messages[0].content)).toEqual(question);
  expect(options.body).not.toMatch(/operator-id|private@example|test-only/);
});

it.each([
  [{ ...question, market: "elsewhere" }, {}, 400],
  [{ ...question, language: "fr" }, {}, 400],
  [{ ...question, question: "a".repeat(601) }, {}, 400],
  [{ ...question, question: " " }, {}, 400],
  [{ ...listing, market: "directory" }, {}, 400],
  [{ ...listing, question: "also" }, {}, 400],
  [{ ...question, contact: "me" }, {}, 400],
  [question, { origin: "https://other.invalid" }, 403],
  [question, { "sec-fetch-site": "cross-site" }, 403],
  [question, { "Content-Type": "text/plain" }, 415],
  [question, { "content-length": "10000" }, 413],
] as const)("refuses bad requests before metering %#", async (data, headers, code) => {
  expect((await send(data, headers)).status).toBe(code);
  expect(state.budget).not.toHaveBeenCalled();
  expect(state.fetch).not.toHaveBeenCalled();
});

it.each(["me@example.invalid", "LINE ID: boat", "www.example.net", "boat.co.th", "+66 81-234-5678",
  "โทร ๐๘๑๒๓๔๕๖๗", "บัตรประชาชน 1234567891234", "passport AB123456", "My name is Pat",
  "IBAN: XX", "4111 1111 1111 1111", "รหัสผ่าน: secret", "https://example.invalid", "CVV 123",
])("keeps possible private details out of both provider operations %#", async value => {
  expect(await result({ ...question, question: value })).toEqual({ engine: "guide", topic: "privacy" });
  const response = await send({ ...listing, description: value });
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: "privacy", engine: "guide" });
  expect(state.verify).not.toHaveBeenCalled();
  expect(state.fetch).not.toHaveBeenCalled();
});

it("offers a local guide or manual entry on budget exhaustion, failed metering and missing configuration", async () => {
  state.budget.mockResolvedValueOnce({ allowed: false, durable: true })
    .mockRejectedValueOnce(new Error("internal")).mockResolvedValueOnce({ allowed: true, durable: false });
  expect(await result({ ...question, question: "How do I confirm my prices?" })).toEqual({ topic: "price", engine: "guide" });
  expect(state.budget).toHaveBeenCalledWith("concierge", { ip: "local", userId: undefined });
  expect(await result({ ...question, language: "th", question: "ควรใส่อะไรในคำอธิบายบริการ" })).toEqual({ topic: "service", engine: "guide" });
  expect(await result(listing)).toEqual({ draft: null, engine: "guide" });
  state.env.ANTHROPIC_API_KEY = "";
  expect(await result({ ...question, language: "th", question: "ยืนยันราคาอย่างไร" })).toEqual({ topic: "price", engine: "guide" });
  expect(state.budget).toHaveBeenCalledTimes(3);
  expect(state.fetch).not.toHaveBeenCalled();
});

it("never echoes unexpected model text or upstream errors", async () => {
  answer({ topic: "unknown" });
  answer({ topic: "company", prose: "Buy now!" });
  state.fetch.mockResolvedValueOnce(new Response("provider issue", { status: 503 })).mockRejectedValueOnce(Error("private"));
  for (let index = 0; index < 4; index++) {
    expect(await result({ ...question, question: "How do I claim a listing?" })).toEqual({ topic: "claim", engine: "guide" });
  }
});

it("stops on cancellation even if the upstream request never resolves", async () => {
  const controller = new AbortController();
  state.fetch.mockImplementationOnce(() => { controller.abort(); return new Promise(() => {}); });
  const response = await send(listing, {}, controller.signal);
  expect(await response.json()).toEqual({ draft: null, engine: "guide" });
});

it("accepts grounded English and Thai drafts", async () => {
  answer(proposal);
  expect(await result(listing)).toEqual({ draft: proposal, engine: "ai" });
  const thai = { ...proposal, title: "รถรับส่งจากสนามบินภูเก็ตไปป่าตอง" };
  answer(thai);
  expect(await result({ ...listing, language: "th", description: thai.title + " 900 บาทต่อคัน รับได้ 4 คน" }))
    .toEqual({ draft: thai, engine: "ai" });
});

it("omits guessed prices, conversions, units and counts and rejects invented titles", async () => {
  answer(proposal);
  expect(await result({ ...listing, description: proposal.title + " for USD 900, 4 hours" }))
    .toEqual({ draft: { title: proposal.title }, engine: "ai" });
  answer({ ...proposal, priceTHB: 90, unit: "person", capacity: 8 });
  expect(await result(listing)).toEqual({ draft: { title: proposal.title }, engine: "ai" });
  answer({ ...proposal, title: "VIP yacht" });
  expect(await result(listing)).toEqual({ draft: null, engine: "guide" });
  answer({ ...proposal, private: "provider notes" });
  expect(await result(listing)).toEqual({ draft: null, engine: "guide" });
});

it("does not confuse a price ceiling with guest capacity or pick between multiple prices", async () => {
  answer({ title: "Harbour tour", capacity: 100, priceTHB: 100 });
  expect(await result({ ...listing, description: "Harbour tour 80 baht on weekdays, up to 100 THB on weekends" }))
    .toEqual({ draft: { title: "Harbour tour" }, engine: "ai" });
  answer({ ...proposal, priceTHB: 1200.50 });
  expect(await result({ ...listing, description: proposal.title + ", ฿1,200.50 per vehicle, 4 seats" }))
    .toEqual({ draft: { ...proposal, priceTHB: 1200.50 }, engine: "ai" });
});
