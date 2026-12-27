// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const logger = vi.hoisted(() => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn() }));
const mail = vi.hoisted(() => ({ sendInquiryAnswerToTraveler: vi.fn(), sendInquiryAnswerToTeam: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger }));
vi.mock("@/lib/env", () => ({ SESSION_SECRET: () => new TextEncoder().encode("unit-test-secret-of-at-least-32-characters") }));
vi.mock("@/server/email-requests", () => mail);
const ops = vi.hoisted(() => ({ sendOpsAlert: vi.fn(async (input: Record<string, unknown>) => ({ sent: true, channel: "telegram", key: input.key })) }));
vi.mock("@/server/ops-alert", () => ops);
vi.mock("@neondatabase/serverless", () => ({ neon: () => { throw new Error("tests pass their own query"); } }));

import {
  ANSWER_CONTACT_MAX, ANSWER_DETAILS_MAX, ANSWER_TOKEN_PATTERN, inquiryAnswerUrl, parseBusinessAnswer,
  renderAnswerExpired, renderAnswerForm, renderAnswerRecorded,
} from "@/lib/inquiry-answer";
import {
  answerTokenHash, deliverBusinessAnswer, deliverPendingBusinessAnswers, inquiryAlternatives, inquiryAnswerToken,
  issueInquiryAnswerUrl, loadAnswerContext, recordBusinessAnswer,
} from "@/server/inquiry-answer";
import {
  ALTERNATIVES_SQL, ANSWER_CONTEXT_SQL, CLAIM_ANSWER_DELIVERY_SQL, ISSUE_ANSWER_LINK_SQL, PENDING_ANSWER_DELIVERIES_SQL,
  AUTHORIZE_INQUIRY_EMAIL_SQL, FINISH_INQUIRY_EMAIL_SQL, RECORD_ANSWER_SQL,
} from "@/lib/inquiry-automation-sql";
import { isInquiryAnswerUrl } from "@/lib/inquiry-relay";
import { DEMO_OPERATOR_ID } from "@/lib/booking-validation";

const inquiryId = "22222222-2222-4222-8222-222222222222";
const listingId = "11111111-1111-4111-8111-111111111111";
const inquiry = (patch: Record<string, unknown> = {}) => ({
  listingId, listingTitle: "BEACON TAXI <ST. VINCENT>", islandSlug: "st-vincent", startDate: "2027-02-12", endDate: "2027-02-14", partySize: 7, ...patch,
});

beforeEach(() => { vi.clearAllMocks(); mail.sendInquiryAnswerToTraveler.mockImplementation(async (_message, options) => { await options.beforeSend("1".repeat(64)); return "resend-accepted"; }); mail.sendInquiryAnswerToTeam.mockResolvedValue(undefined); });

describe("answer link", () => {
  it("is derived from the inquiry id and the server secret, short enough for a text", () => {
    const token = inquiryAnswerToken(inquiryId);
    expect(token).toMatch(ANSWER_TOKEN_PATTERN);
    expect(inquiryAnswerToken(inquiryId.toUpperCase())).toBe(token);
    expect(inquiryAnswerToken("33333333-3333-4333-8333-333333333333")).not.toBe(token);
    expect(token).not.toContain(inquiryId.slice(0, 8));
    expect(inquiryAnswerUrl(token)).toBe(`https://vakaygo.com/answer/${token}`);
    expect(isInquiryAnswerUrl(inquiryAnswerUrl(token))).toBe(true);
    expect(() => inquiryAnswerToken("not-an-id")).toThrow();
  });

  it("stores only the hash of the token", async () => {
    const query = vi.fn(async () => [{ id: inquiryId }]);
    const url = await issueInquiryAnswerUrl(inquiryId, query);
    const token = inquiryAnswerToken(inquiryId);
    expect(url).toBe(`https://vakaygo.com/answer/${token}`);
    expect(query).toHaveBeenCalledExactlyOnceWith(ISSUE_ANSWER_LINK_SQL, [inquiryId, answerTokenHash(token)]);
    expect(answerTokenHash(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(query.mock.calls)).not.toContain(token);
  });

  it("issues nothing for an inquiry that can no longer be answered, a bad id or a failing database", async () => {
    expect(await issueInquiryAnswerUrl(inquiryId, vi.fn(async () => []))).toBeNull();
    expect(await issueInquiryAnswerUrl("not-an-id", vi.fn(async () => [{ id: inquiryId }]))).toBeNull();
    expect(await issueInquiryAnswerUrl(inquiryId, vi.fn(async () => { throw new Error('column "answer_token_hash" does not exist'); }))).toBeNull();
    expect(ISSUE_ANSWER_LINK_SQL).toContain("status<>'closed'");
    expect(ISSUE_ANSWER_LINK_SQL).toContain("business_answered_at IS NULL");
    expect(ISSUE_ANSWER_LINK_SQL).toContain("start_date>=current_date");
  });

  it("only ever links the site's own answer page", () => {
    for (const url of ["https://vakaygo.com/answer/short", "https://evil.example/answer/AbCdEfGh12345_-x", "http://vakaygo.com/answer/AbCdEfGh12345_-x",
      "https://vakaygo.com/answer/AbCdEfGh12345_-x?next=https://evil.example", "javascript:alert(1)", null, undefined, 7]) {
      expect(isInquiryAnswerUrl(url)).toBe(false);
    }
  });
});

describe("what the business submits", () => {
  it("accepts yes or no with optional details and one contact", () => {
    expect(parseBusinessAnswer({ answer: "available", details: "  $60 each way.\r\n\r\n\r\n\r\nPickup 8am.  ", contact: " +1 (784) 555-0100 " }))
      .toEqual({ ok: true, value: { answer: "available", details: "$60 each way.\n\nPickup 8am.", contact: "+1 (784) 555-0100" } });
    expect(parseBusinessAnswer({ answer: "unavailable" })).toEqual({ ok: true, value: { answer: "unavailable", details: "", contact: "" } });
    expect(parseBusinessAnswer({ answer: "available", contact: "desk@beacon-taxi.example" })).toMatchObject({ ok: true });
  });

  it.each([
    [{}, "answer"],
    [{ answer: "maybe" }, "answer"],
    [{ answer: ["available"] }, "answer"],
    [{ answer: "available", details: "x".repeat(ANSWER_DETAILS_MAX + 1) }, "details"],
    [{ answer: "available", contact: "x".repeat(ANSWER_CONTACT_MAX + 1) }, "contact"],
    [{ answer: "available", contact: "see https://evil.example/pay" }, "contact"],
    [{ answer: "available", contact: "call me" }, "contact"],
    [{ answer: "available", contact: "a@b.example, c@d.example" }, "contact"],
    [{ answer: "available", website: "https://spam.example" }, "spam"],
  ])("rejects %j as %s", (form, error) => {
    expect(parseBusinessAnswer(form)).toEqual({ ok: false, error });
  });

  it("strips control characters from free text", () => {
    const parsed = parseBusinessAnswer({ answer: "available", details: "ok\u0000\u0007 then" });
    expect(parsed).toEqual({ ok: true, value: { answer: "available", details: "ok then", contact: "" } });
  });
});

describe("answer page", () => {
  const links = (html: string) => [...html.matchAll(/<a href="([^"]+)"/g)].map(match => match[1]);

  it("shows the business, the dates and the party size, escaped, and a form that posts to the same link", () => {
    const html = renderAnswerForm({ token: "AbCdEfGh12345_-x", inquiry: inquiry() });
    expect(html).toContain("A traveler asked about Beacon Taxi &lt;St. Vincent&gt;");
    expect(html).not.toContain("<St. Vincent>");
    expect(html).toContain("2027-02-12 – 2027-02-14");
    expect(html).toContain(">7<");
    expect(html).toContain('<form method="post" action="/answer/AbCdEfGh12345_-x"');
    expect(html).toContain('name="answer" value="available"');
    expect(html).toContain('name="answer" value="unavailable"');
    expect(html).toContain("We have not given the traveler your contact details.");
    expect(html).toContain("An inquiry is not a reservation");
    expect(html).toContain('<meta name="robots" content="noindex, nofollow">');
    expect(html).not.toMatch(/<script|traveler@|mailto:/i);
    expect(links(html)).toEqual([]);
  });

  it("keeps what was typed when it asks for a correction", () => {
    const html = renderAnswerForm({ token: "AbCdEfGh12345_-x", inquiry: inquiry(), error: "contact", entered: { answer: "available", details: '<b>"$60"</b>', contact: "call me" } });
    expect(html).toContain("Enter one phone number or one email address, or leave it empty.");
    expect(html).toContain('value="available" required checked');
    expect(html).toContain("&lt;b&gt;&quot;$60&quot;&lt;/b&gt;");
    expect(html).toContain('value="call me"');
    expect(html).not.toContain("<b>");
  });

  it("is in the language of the destination", () => {
    expect(renderAnswerForm({ token: "AbCdEfGh12345_-x", inquiry: inquiry({ islandSlug: "dominican-republic", startDate: null, endDate: null }) }))
      .toContain("Flexibles / sin especificar");
    expect(renderAnswerForm({ token: "AbCdEfGh12345_-x", inquiry: inquiry({ islandSlug: "martinique" }) })).toContain("Oui, nous pouvons le recevoir");
    expect(renderAnswerExpired("es")).toContain("Este enlace ya no está activo");
  });

  it("shows the recorded answer before offering optional account setup", () => {
    const html = renderAnswerRecorded({ inquiry: inquiry(), answer: { answer: "available", details: "<i>$60</i>", contact: "+1 784 555 0100" } });
    expect(html).toContain("Thank you. Your answer is on its way.");
    expect(html).toContain("Yes, we can take them");
    expect(html).toContain("&lt;i&gt;$60&lt;/i&gt;");
    expect(html).toContain(`href="https://vakaygo.com/operator/claim/${listingId}"`);
    expect(html).toContain("Claiming your listing is free.");
    expect(html.indexOf("&lt;i&gt;$60&lt;/i&gt;")).toBeLessThan(html.indexOf("Manage your listing"));
    expect(html).not.toMatch(/<form|<script|mailto:/i);
  });

  it.each([
    ["st-vincent", "en", "does not confirm a booking or prove ownership", "business email", "prices and available dates",
      "Create a business account", "Sign in by email", "Already signed in?"],
    ["dominican-republic", "es", "no confirma una reserva ni acredita la titularidad", "correo de su negocio", "precios y las fechas disponibles",
      "Crear una cuenta de empresa", "Inicie sesión por correo", "¿Ya inició sesión?"],
    ["martinique", "fr", "ne confirme aucune réservation et ne prouve pas", "adresse e-mail professionnelle", "tarifs et vos dates de disponibilité",
      "Créer un compte professionnel", "Se connecter par e-mail", "Déjà connecté ?"],
  ])("keeps only the listing ID through account setup in %s", (islandSlug, language, ...strings) => {
    const html = renderAnswerRecorded({
      inquiry: inquiry({ islandSlug, token: "AbCdEfGh12345_-x", travelerEmail: "guest@example.invalid" }),
      answer: { answer: "unavailable", details: "No space for seven", contact: "office@example.invalid" },
      deliveryPending: true,
    });
    expect(html).toContain(`<html lang="${language}">`);
    expect(html).not.toMatch(/AbCdEfGh12345_-x|guest@example|<form|<script/);
    expect(html).toContain("No space for seven");
    for (const text of strings) expect(html).toContain(text);
    expect(links(html)).toEqual([
      `https://vakaygo.com/auth/signup?role=operator&amp;claim=${listingId}`,
      `https://vakaygo.com/auth/signin?method=email&amp;next=/operator/claim/${listingId}`,
      `https://vakaygo.com/operator/claim/${listingId}`,
    ]);
    expect(html.match(/rel="noreferrer"/g)).toHaveLength(3);
  });

  it.each([
    ["en", "Find my business"], ["es", "Buscar mi negocio"], ["fr", "Trouver mon établissement"],
  ] as const)("offers only the public finder on expired links in %s", (language, label) => {
    const expired = renderAnswerExpired(language);
    expect(expired).toContain(label);
    expect(links(expired)).toEqual(["https://vakaygo.com/for-businesses#find-listing"]);
    expect(expired).toContain('rel="noreferrer"');
    expect(expired).not.toContain(listingId);
    expect(expired).not.toMatch(/<form|<script|\/answer\/|\/auth\/|\/operator\/|2027-|Beacon Taxi|@/i);
  });

  it.each(["nope", "-".repeat(36), `${listingId}?token=secret`])("omits account links for malformed listing ID %s", id => {
    const html = renderAnswerRecorded({ inquiry: inquiry({ listingId: id }), answer: { answer: "unavailable", details: "", contact: "" } });
    expect(links(html)).toEqual([]);
    expect(html).toContain("Your reply does not confirm a booking or prove ownership");
  });
});

describe("looking an inquiry up by its link", () => {
  const row = (patch: Record<string, unknown> = {}) => ({ id: inquiryId, listingId, startDate: "2027-02-12", endDate: null, partySize: 7,
    answer: null, details: "", contact: "", answerable: true, title: "Beacon Taxi", islandSlug: "st-vincent", ...patch });
  const token = "AbCdEfGh12345_-x";

  it("reads nothing about the traveler", () => {
    expect(ANSWER_CONTEXT_SQL).not.toMatch(/traveler_email|q\.message/);
    expect(RECORD_ANSWER_SQL).not.toMatch(/traveler_email|message/);
  });

  it("is open, answered or expired", async () => {
    const query = vi.fn(async () => [row()]);
    expect(await loadAnswerContext(token, query)).toMatchObject({ state: "open", inquiryId, listingTitle: "Beacon Taxi", partySize: 7, answer: null });
    expect(query).toHaveBeenCalledExactlyOnceWith(ANSWER_CONTEXT_SQL, [answerTokenHash(token)]);
    expect(await loadAnswerContext(token, vi.fn(async () => [row({ answerable: false })]))).toMatchObject({ state: "expired" });
    expect(await loadAnswerContext(token, vi.fn(async () => [row({ answerable: false, answer: "unavailable", details: "Full that week" })])))
      .toMatchObject({ state: "answered", answer: { answer: "unavailable", details: "Full that week", contact: "" } });
  });

  it("finds nothing for an unknown or malformed link, without a query for the malformed one", async () => {
    expect(await loadAnswerContext(token, vi.fn(async () => []))).toBeNull();
    const query = vi.fn(async () => [row()]);
    for (const bad of ["", "short", "AbCdEfGh12345_-x!", "../../etc/passwd", "a".repeat(17)]) expect(await loadAnswerContext(bad, query)).toBeNull();
    expect(query).not.toHaveBeenCalled();
  });

  it("records the first answer only, and closes the inquiry", async () => {
    const query = vi.fn(async () => [{ id: inquiryId }]);
    const answer = { answer: "available" as const, details: "$60", contact: "+1 784 555 0100" };
    expect(await recordBusinessAnswer(token, answer, query)).toEqual({ recorded: true, inquiryId });
    expect(query).toHaveBeenCalledExactlyOnceWith(RECORD_ANSWER_SQL, [answerTokenHash(token), "available", "$60", "+1 784 555 0100"]);
    expect(RECORD_ANSWER_SQL).toContain("business_answered_at IS NULL");
    expect(RECORD_ANSWER_SQL).toContain("status='closed'");
    expect(await recordBusinessAnswer(token, answer, vi.fn(async () => []))).toEqual({ recorded: false, inquiryId: null });
    expect(await recordBusinessAnswer("bad", answer, query)).toEqual({ recorded: false, inquiryId: null });
  });
});

describe("telling the traveler", () => {
  const claimed = (patch: Record<string, unknown> = {}) => ({ travelerEmail: "traveler@example.invalid", startDate: "2027-02-12", endDate: "2027-02-14", partySize: 7,
    answer: "available", details: "$60 each way", contact: "+1 784 555 0100", listingId, title: "Beacon Taxi", slug: "beacon-taxi",
    type: "transfer", islandId: 9, islandSlug: "st-vincent", islandName: "St. Vincent", ...patch });
  const alternatives = [
    { title: "Island Cabs", slug: "island-cabs", rating: 4.8, reviews: 31 },
    { title: "Bad slug", slug: "Bad Slug!", rating: 5, reviews: 2 },
    { title: "Harbour Transfers", slug: "harbour-transfers", rating: 0, reviews: 0 },
  ];
  function db(first: Record<string, unknown> | null) {
    return vi.fn(async (text: string) => {
      if (text === AUTHORIZE_INQUIRY_EMAIL_SQL || text === FINISH_INQUIRY_EMAIL_SQL) return [{ id: inquiryId }];
      if (text === CLAIM_ANSWER_DELIVERY_SQL) return first ? [first] : [];
      if (text === ALTERNATIVES_SQL) return alternatives;
      return [];
    });
  }

  it("emails the answer once, then tells the team", async () => {
    const query = db(claimed());
    expect(await deliverBusinessAnswer(inquiryId, query)).toBe("sent");
    expect(mail.sendInquiryAnswerToTraveler).toHaveBeenCalledExactlyOnceWith({
      to: "traveler@example.invalid", listingTitle: "Beacon Taxi", listingUrl: "https://vakaygo.com/st-vincent/beacon-taxi", islandName: "St. Vincent",
      whenText: "2027-02-12 to 2027-02-14", partySize: 7, available: true, details: "$60 each way", contact: "+1 784 555 0100", alternatives: [],
    }, expect.objectContaining({ idempotencyKey: `vakaygo/inquiry-email/v2/answer/${inquiryId}` }));
    expect(mail.sendInquiryAnswerToTeam).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ inquiryId, travelerEmail: "traveler@example.invalid", available: true }));
    // The owner's phone hears about it once, with the business and outcome and nothing about the traveler.
    expect(ops.sendOpsAlert).toHaveBeenCalledTimes(1);
    const alert = ops.sendOpsAlert.mock.calls[0][0] as unknown as { key: string; title: string; dedupeHours: number };
    expect(alert.key).toBe(`inquiry_answer:${inquiryId}`);
    expect(alert.title).toBe("VakayGo: Beacon Taxi answered a traveler");
    expect(alert.dedupeHours).toBe(720);
    expect(JSON.stringify(alert)).not.toMatch(/traveler@example|$60|784 555/);
    expect(query.mock.calls.some(call => call[0] === ALTERNATIVES_SQL)).toBe(false);
  });

  it("adds other listings to ask when the business is not available", async () => {
    const query = db(claimed({ answer: "unavailable", details: "", contact: "" }));
    expect(await deliverBusinessAnswer(inquiryId, query)).toBe("sent");
    expect(query).toHaveBeenCalledWith(ALTERNATIVES_SQL, [9, "transfer", listingId, DEMO_OPERATOR_ID]);
    expect(mail.sendInquiryAnswerToTraveler.mock.calls[0][0]).toMatchObject({ available: false, alternatives: [
      { title: "Island Cabs", url: "https://vakaygo.com/st-vincent/island-cabs", rating: 4.8, reviews: 31 },
      { title: "Harbour Transfers", url: "https://vakaygo.com/st-vincent/harbour-transfers", rating: null, reviews: 0 },
    ] });
  });

  it("prefers claimed businesses, then the best rated, and never the inquired listing or a demo", () => {
    expect(ALTERNATIVES_SQL).toMatch(/ORDER BY vakaygo_listing_claim_verified\(a\.id\) DESC, a\.avg_rating DESC NULLS LAST, a\.review_count DESC NULLS LAST/);
    expect(ALTERNATIVES_SQL).toContain("a.id<>$3::uuid");
    expect(ALTERNATIVES_SQL).toContain("a.status='active'");
    expect(ALTERNATIVES_SQL).toContain("a.operator_id<>$4::uuid");
    expect(ALTERNATIVES_SQL).toContain("LIMIT 3");
  });

  it("still sends the answer when the alternatives lookup fails", async () => {
    const query = vi.fn(async (text: string) => {
      if (text === AUTHORIZE_INQUIRY_EMAIL_SQL || text === FINISH_INQUIRY_EMAIL_SQL) return [{ id: inquiryId }];
      if (text === CLAIM_ANSWER_DELIVERY_SQL) return [claimed({ answer: "unavailable" })];
      if (text === ALTERNATIVES_SQL) throw new Error("statement timeout");
      return [];
    });
    expect(await deliverBusinessAnswer(inquiryId, query)).toBe("sent");
    expect(mail.sendInquiryAnswerToTraveler.mock.calls[0][0].alternatives).toEqual([]);
  });

  it("does nothing when the answer was already delivered", async () => {
    expect(await deliverBusinessAnswer(inquiryId, db(null))).toBe("already");
    expect(mail.sendInquiryAnswerToTraveler).not.toHaveBeenCalled();
  });

  it("keeps the lease when the email fails and does not tell the team", async () => {
    mail.sendInquiryAnswerToTraveler.mockRejectedValueOnce(new Error("provider down"));
    const query = db(claimed());
    expect(await deliverBusinessAnswer(inquiryId, query)).toBe("failed");
    expect(query.mock.calls.some(call => call[0] === FINISH_INQUIRY_EMAIL_SQL)).toBe(false);
    expect(mail.sendInquiryAnswerToTeam).not.toHaveBeenCalled();
  });

  it("counts a delivered answer even when the team copy fails", async () => {
    mail.sendInquiryAnswerToTeam.mockRejectedValueOnce(new Error("provider down"));
    const query = db(claimed());
    expect(await deliverBusinessAnswer(inquiryId, query)).toBe("sent");
    expect(query.mock.calls.some(call => call[0] === FINISH_INQUIRY_EMAIL_SQL)).toBe(true);
  });

  it("retries pending answers from the cron, and only counts on a dry run", async () => {
    const query = vi.fn(async (text: string) => {
      if (text === PENDING_ANSWER_DELIVERIES_SQL) return [{ id: inquiryId }];
      if (text === AUTHORIZE_INQUIRY_EMAIL_SQL || text === FINISH_INQUIRY_EMAIL_SQL) return [{ id: inquiryId }];
      if (text === CLAIM_ANSWER_DELIVERY_SQL) return [claimed()];
      return [];
    });
    expect(await deliverPendingBusinessAnswers({ dryRun: true, query })).toEqual({ due: 1, sent: 0, failed: 0 });
    expect(mail.sendInquiryAnswerToTraveler).not.toHaveBeenCalled();
    expect(await deliverPendingBusinessAnswers({ query })).toEqual({ due: 1, sent: 1, failed: 0 });
  });

  it("returns no alternatives for a destination or listing it cannot name safely", async () => {
    const query = vi.fn(async () => alternatives);
    expect(await inquiryAlternatives({ islandId: 9, islandSlug: "St Vincent", type: "transfer", listingId }, query)).toEqual([]);
    expect(await inquiryAlternatives({ islandId: 9, islandSlug: "st-vincent", type: "transfer", listingId: "nope" }, query)).toEqual([]);
    expect(query).not.toHaveBeenCalled();
  });
});
