// @vitest-environment node
import { describe, expect, it } from "vitest";
import { internationalPhoneDigits, inquiryRelayMessage, inquiryWhatsAppUrl, openInquirySql } from "@/lib/inquiry-relay";
import { buildInvitationMessage, inquiryWhenText } from "@/lib/outreach-invitation-copy";

const listingId = "11111111-1111-4111-8111-111111111111";
const relay = (patch: Record<string, unknown> = {}) => ({
  listingId, listingTitle: "BEACON TAXI ST. VINCENT", listingUrl: "https://vakaygo.com/st-vincent/beacon-taxi",
  islandSlug: "st-vincent", businessPhone: "(784) 555-0100", startDate: "2027-02-12", endDate: null, partySize: 4, ...patch,
});
const invitation = (patch: Record<string, unknown> = {}) => ({
  title: "Example Charters", island: "Grenada", islandSlug: "grenada", listingUrl: "https://vakaygo.com/grenada/example-charters",
  claimUrl: "https://vakaygo.com/campaign/claim/a", unsubscribeUrl: "https://vakaygo.com/campaign/unsubscribe/a",
  operator: "Fixture Company", postalAddress: "123 Example Road", solicitationRequired: false, ...patch,
});

describe("business phone to an international number", () => {
  it.each([
    ["+1 345-555-0100", "cayman-islands", "13455550100"],
    ["+30 694 555 0100", "mykonos", "306945550100"],
    ["+590 690 55 01 00", "guadeloupe", "590690550100"],
    ["0030 694 555 0100", "crete", "306945550100"],
    ["(242) 555-0100", "bahamas", "12425550100"],
    ["1 876 555 0100", "jamaica", "18765550100"],
    ["586 0100", "aruba", "2975860100"],
    ["9 555 0100", "curacao", "59995550100"],
    ["717 0100", "bonaire", "5997170100"],
    ["226 0100", "ambergris-caye", "5012260100"],
    ["0596 55 01 00", "martinique", "596596550100"],
    ["0696 55 01 00", "martinique", "596696550100"],
    ["0690 55 01 00", "guadeloupe", "590690550100"],
  ])("%s on %s is %s", (phone, island, expected) => {
    expect(internationalPhoneDigits(phone, island)).toBe(expected);
  });

  it.each([
    ["555 0100", "curacao"],          // the old seven digits, without the island's 9
    ["06 12 55 01 00", "martinique"], // a mainland French mobile
    ["0596 55 01 00", "guadeloupe"],  // the neighbouring island's range
    ["555 0100", "bonaire"],
    ["(305) 555-0100", "aruba"],      // a US number written without its country code
    ["694 555 0100", "crete"],
    ["(242) 555-0100", "atlantis"],   // unknown destination
    ["(042) 555-0100", "bahamas"],    // not a valid area code
    ["+1", "bahamas"],
    ["", "bahamas"],
    [null, "bahamas"],
  ])("never guesses a country code for %s on %s", (phone, island) => {
    expect(internationalPhoneDigits(phone, island)).toBeNull();
  });
});

describe("message a team member sends the business", () => {
  it("carries the dates, party size, listing and claim link, and nothing about the traveler", () => {
    const message = inquiryRelayMessage(relay());
    expect(message).toContain("Hello Beacon Taxi St. Vincent, this is the VakayGo team.");
    expect(message).toContain("Dates: 2027-02-12.");
    expect(message).toContain("Party of 4.");
    expect(message).toContain("https://vakaygo.com/st-vincent/beacon-taxi");
    expect(message).toContain(`https://vakaygo.com/operator/claim/${listingId}`);
    expect(message).not.toMatch(/@|booking is confirmed|reserved/i);
  });

  it("is written in the language businesses at the destination use", () => {
    expect(inquiryRelayMessage(relay({ islandSlug: "dominican-republic" }))).toContain("Un viajero preguntó por su disponibilidad");
    expect(inquiryRelayMessage(relay({ islandSlug: "martinique" }))).toContain("Un voyageur a demandé vos disponibilités");
  });

  it("leaves out dates the traveler did not give and a party size outside the form's range", () => {
    const message = inquiryRelayMessage(relay({ startDate: null, partySize: 0 }));
    expect(message).not.toContain("Dates:");
    expect(message).not.toContain("Party of");
  });

  it("adds the private answer page in every language, and only the site's own", () => {
    const answerUrl = "https://vakaygo.com/answer/AbCdEfGh12345_-x";
    const message = inquiryRelayMessage(relay({ answerUrl }));
    expect(message).toContain(`Or answer in one tap, and the traveler is emailed your reply: ${answerUrl}`);
    expect(message).toContain("Reply here and we will pass your answer on.");
    expect(message).toContain(`https://vakaygo.com/operator/claim/${listingId}`);
    expect(message).not.toMatch(/@|booking is confirmed|reserved/i);
    expect(inquiryRelayMessage(relay({ answerUrl, islandSlug: "dominican-republic" }))).toContain(`O respondan con un toque, y el viajero recibe su respuesta por correo: ${answerUrl}`);
    expect(inquiryRelayMessage(relay({ answerUrl, islandSlug: "martinique" }))).toContain(`Ou répondez en un geste, et le voyageur reçoit votre réponse par e-mail : ${answerUrl}`);
    for (const bad of ["https://evil.example/answer/AbCdEfGh12345_-x", "https://vakaygo.com/answer/short", null, undefined]) {
      expect(inquiryRelayMessage(relay({ answerUrl: bad }))).toBe(inquiryRelayMessage(relay()));
    }
    expect(decodeURIComponent(String(inquiryWhatsAppUrl(relay({ answerUrl }))).split("?text=")[1])).toBe(message);
  });

  it("builds a wa.me link only when the number is unambiguous", () => {
    const url = inquiryWhatsAppUrl(relay());
    expect(url).toMatch(/^https:\/\/wa\.me\/17845550100\?text=/);
    expect(decodeURIComponent(String(url).split("?text=")[1])).toBe(inquiryRelayMessage(relay()));
    expect(inquiryWhatsAppUrl(relay({ businessPhone: "555 0100" }))).toBeNull();
    expect(inquiryWhatsAppUrl(relay({ businessPhone: null }))).toBeNull();
    expect(inquiryWhatsAppUrl(relay({ listingId: "not-an-id" }))).toBeNull();
  });
});

describe("open inquiry", () => {
  it("is recent, not closed and not for a date already past", () => {
    const sql = openInquirySql("q");
    expect(sql).toContain("q.created_at>now()-interval '30 days'");
    expect(sql).toContain("q.status<>'closed'");
    expect(sql).toContain("(q.start_date IS NULL OR q.start_date>=current_date)");
  });

  it("formats one date or a range, and ignores malformed values", () => {
    expect(inquiryWhenText({ startDate: "2026-12-18", endDate: null, partySize: 2 })).toBe("2026-12-18");
    expect(inquiryWhenText({ startDate: "2026-12-18", endDate: "2026-12-20", partySize: 2 })).toBe("2026-12-18 – 2026-12-20");
    expect(inquiryWhenText({ startDate: "2026-12-18", endDate: "2026-12-18", partySize: 2 })).toBe("2026-12-18");
    expect(inquiryWhenText({ startDate: "18/12/2026", endDate: null, partySize: 2 })).toBeNull();
    expect(inquiryWhenText({ startDate: null, endDate: "2026-12-20", partySize: 2 })).toBeNull();
  });
});

describe("claim invitation that leads with a traveler inquiry", () => {
  it("is unchanged when there is no inquiry", () => {
    const plain = buildInvitationMessage(invitation());
    expect(plain.subject).toBe("Example Charters is listed on VakayGo (Grenada): free to claim");
    expect(plain.text).not.toContain("availability inquiry for Example Charters");
    expect(buildInvitationMessage(invitation({ inquiry: null }))).toEqual(plain);
  });

  it("says a traveler asked, with dates and party size, and keeps every legal line", () => {
    const message = buildInvitationMessage(invitation({ solicitationRequired: true, inquiry: { startDate: "2026-12-18", endDate: "2026-12-20", partySize: 4 } }));
    expect(message.subject).toBe("A traveler asked about Example Charters on VakayGo (Grenada)");
    for (const body of [message.text, message.html]) {
      expect(body).toContain("A traveler sent an availability inquiry for Example Charters through VakayGo");
      expect(body).toContain("Requested dates: 2026-12-18 – 2026-12-20. Party size: 4.");
      expect(body).toContain("We have not given the traveler your contact details");
      expect(body).toContain("reply to this email with your availability and prices");
      expect(body).toContain("https://vakaygo.com/campaign/claim/a");
      expect(body).toContain("An inquiry is not a reservation.");
      expect(body).toContain("We are not confirming that booking or payment is enabled for your listing.");
      expect(body).toContain("This message is a business solicitation from VakayGo, operated by Fixture Company.");
      expect(body).toContain("123 Example Road");
      expect(body).toContain("https://vakaygo.com/campaign/unsubscribe/a");
    }
  });

  it("drops facts it was not given instead of inventing them", () => {
    const message = buildInvitationMessage(invitation({ inquiry: { startDate: null, endDate: null, partySize: null } }));
    expect(message.subject).toBe("A traveler asked about Example Charters on VakayGo (Grenada)");
    expect(message.text).not.toContain("Requested dates");
    expect(message.text).not.toContain("Party size");
    expect(message.html).not.toContain("<strong></strong>");
  });

  it("uses Spanish and French where the plain invitation does", () => {
    const es = buildInvitationMessage(invitation({ islandSlug: "dominican-republic", island: "República Dominicana", inquiry: { startDate: "2026-12-29", endDate: null, partySize: 2 } }));
    expect(es.subject).toBe("Un viajero preguntó por Example Charters en VakayGo (República Dominicana)");
    expect(es.text).toContain("Fechas solicitadas: 2026-12-29. Número de personas: 2.");
    const fr = buildInvitationMessage(invitation({ islandSlug: "martinique", island: "Martinique", inquiry: { startDate: "2026-12-31", endDate: null, partySize: 6 } }));
    expect(fr.subject).toBe("Un voyageur s’est renseigné sur Example Charters sur VakayGo (Martinique)");
    expect(fr.text).toContain("Dates demandées : 2026-12-31. Nombre de personnes : 6.");
  });

  it("links the private answer page when one was issued, and still takes a reply by email", () => {
    const answerUrl = "https://vakaygo.com/answer/AbCdEfGh12345_-x";
    const message = buildInvitationMessage(invitation({ solicitationRequired: true, inquiry: { startDate: "2026-12-18", endDate: null, partySize: 4, answerUrl } }));
    expect(message.text).toContain(`Answer on your private page, and the traveler is emailed your reply right away:\n${answerUrl}`);
    expect(message.html).toContain(`<a href="${answerUrl}"><strong>Answer this inquiry</strong></a>`);
    for (const body of [message.text, message.html]) {
      expect(body).toContain("You can also reply to this email with your availability and prices and we will pass your reply on.");
      expect(body).toContain("We have not given the traveler your contact details");
      expect(body).toContain("https://vakaygo.com/campaign/claim/a");
      expect(body).toContain("An inquiry is not a reservation.");
      expect(body).toContain("We are not confirming that booking or payment is enabled for your listing.");
      expect(body).toContain("This message is a business solicitation from VakayGo, operated by Fixture Company.");
      expect(body).toContain("123 Example Road");
      expect(body).toContain("https://vakaygo.com/campaign/unsubscribe/a");
    }
    const es = buildInvitationMessage(invitation({ islandSlug: "dominican-republic", inquiry: { startDate: null, endDate: null, partySize: 2, answerUrl } }));
    expect(es.html).toContain("Responder a esta consulta");
    const fr = buildInvitationMessage(invitation({ islandSlug: "martinique", inquiry: { startDate: null, endDate: null, partySize: 2, answerUrl } }));
    expect(fr.html).toContain("Répondre à cette demande");
  });

  it("ignores an answer link that is not the site's own answer page", () => {
    const withoutLink = buildInvitationMessage(invitation({ inquiry: { startDate: "2026-12-18", endDate: null, partySize: 4 } }));
    for (const answerUrl of ["https://evil.example/answer/AbCdEfGh12345_-x", "https://vakaygo.com/answer/short", "javascript:alert(1)", "", null]) {
      expect(buildInvitationMessage(invitation({ inquiry: { startDate: "2026-12-18", endDate: null, partySize: 4, answerUrl } }))).toEqual(withoutLink);
    }
  });

  it("escapes a business name in the inquiry lines", () => {
    const message = buildInvitationMessage(invitation({ title: "Example & <Charters>", inquiry: { startDate: "2026-12-18", endDate: null, partySize: 2 } }));
    expect(message.html).toContain("Example &amp; &lt;Charters&gt;");
    expect(message.html).not.toContain("<Charters>");
  });
});
