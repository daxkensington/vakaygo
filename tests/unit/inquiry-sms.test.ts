// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  INQUIRY_SMS_DESTINATIONS, INQUIRY_SMS_REPEAT_DAYS, SMS_SEGMENT_LENGTH,
  buildInquirySms, checkInquirySmsWindow, compactInquiryDates, inquirySmsCountry, toGsm7,
} from "@/lib/inquiry-sms";
import { DESTINATION_COUNTRY_CODES, OUTREACH_HELD_COUNTRIES, OUTREACH_PRIOR_OPT_IN_COUNTRIES } from "@/lib/outreach-country-policy";
import { OPEN_INQUIRY_DAYS, openInquirySql } from "@/lib/inquiry-relay";
import { SMS_QUEUED_SQL, SQL_OPEN_INQUIRY_DAYS, SQL_SMS_REPEAT_DAYS } from "@/lib/inquiry-automation-sql";

const answerUrl = "https://vakaygo.com/answer/AbCdEfGh12345_-x";
const sms = (patch: Record<string, unknown> = {}) => buildInquirySms({
  islandSlug: "st-vincent", listingTitle: "BEACON TAXI ST. VINCENT", startDate: "2027-02-12", endDate: null, partySize: 7,
  answerUrl, now: new Date("2026-12-08T15:00:00Z"), ...patch,
});

describe("where an inquiry text may go", () => {
  it("is exactly this list of countries", () => {
    expect(INQUIRY_SMS_DESTINATIONS.map(entry => entry.country).sort()).toEqual(
      ["AG", "AW", "BB", "BQ", "BS", "BZ", "CW", "DM", "DO", "GD", "JM", "KN", "KY", "LC", "MX", "TC", "TT", "VC", "VG"]);
  });

  it("is every listed destination country except the US and its territories, Canada, prior-opt-in and held countries", () => {
    const excluded = new Set(["US", "CA", "PR", "VI", ...OUTREACH_PRIOR_OPT_IN_COUNTRIES, ...OUTREACH_HELD_COUNTRIES]);
    const expected = [...new Set(Object.values(DESTINATION_COUNTRY_CODES))].filter(code => !excluded.has(code)).sort();
    expect(INQUIRY_SMS_DESTINATIONS.map(entry => entry.country).sort()).toEqual(expected);
    for (const code of excluded) expect(INQUIRY_SMS_DESTINATIONS.some(entry => entry.country === code)).toBe(false);
  });

  it.each([
    ["17845550100", "VC"], ["18765550100", "JM"], ["16585550100", "JM"], ["12425550100", "BS"], ["13455550100", "KY"],
    ["18095550100", "DO"], ["18295550100", "DO"], ["18495550100", "DO"], ["12845550100", "VG"], ["14735550100", "GD"],
    ["2975550100", "AW"], ["59995550100", "CW"], ["59975550100", "BQ"], ["5215550100000", "MX"], ["5016550100", "BZ"],
  ])("%s is in %s", (digits, country) => {
    expect(inquirySmsCountry(digits)).toBe(country);
  });

  it.each([
    "13055550100",   // Miami: a US number on a Bahamas listing is still a US number
    "14165550100",   // Toronto
    "17875550100",   // Puerto Rico
    "19395550100",   // Puerto Rico
    "13405550100",   // US Virgin Islands
    "306945550100",  // Greece (prior opt-in)
    "34655550100",   // Spain (prior opt-in)
    "590690550100",  // Guadeloupe (held)
    "596696550100",  // Martinique (held)
    "573005550100",  // Colombia (held)
    "50688880000",   // Costa Rica (prior opt-in)
    "59945550100",   // Saba: +599 but not Bonaire or Curaçao
    "447700900123",  // United Kingdom: not a destination
    "1784555010",    // one digit short
    "178455501000",  // one digit long
    "+17845550100",  // not bare digits
    "",
  ])("never texts %s", digits => {
    expect(inquirySmsCountry(digits)).toBeNull();
  });

  it("refuses values that are not strings", () => {
    expect(inquirySmsCountry(null)).toBeNull();
    expect(inquirySmsCountry(undefined)).toBeNull();
  });
});

describe("local daytime", () => {
  // St. Vincent is UTC-4 all year.
  it.each([
    ["2026-12-08T13:00:00Z", true],   // Tuesday 09:00
    ["2026-12-08T12:59:00Z", false],  // Tuesday 08:59
    ["2026-12-08T21:59:00Z", true],   // Tuesday 17:59
    ["2026-12-08T22:00:00Z", false],  // Tuesday 18:00
    ["2026-12-12T15:00:00Z", true],   // Saturday 11:00
    ["2026-12-13T15:00:00Z", false],  // Sunday 11:00
    ["2026-12-14T03:00:00Z", false],  // Sunday 23:00 local, although it is Monday in UTC
  ])("%s allowed=%s", (iso, allowed) => {
    expect(checkInquirySmsWindow("st-vincent", new Date(iso)).allowed).toBe(allowed);
  });

  it("is never open for an unknown destination or an invalid time", () => {
    expect(checkInquirySmsWindow("atlantis", new Date("2026-12-08T15:00:00Z")).allowed).toBe(false);
    expect(checkInquirySmsWindow("st-vincent", new Date("nope")).allowed).toBe(false);
  });
});

describe("text copy", () => {
  it("fits one segment and says only the business, the dates, the party size and the answer link", () => {
    const text = sms()!;
    expect(text).toBe(`VakayGo: a traveler asks if Beacon Taxi St. Vincent can take 7 people on Feb 12 2027. Answer: ${answerUrl} Reply STOP to opt out`);
    expect(text.length).toBeLessThanOrEqual(SMS_SEGMENT_LENGTH);
    expect(text).not.toMatch(/@|claim|free|book/i);
  });

  it("never exceeds one segment, shortening a long name at a word boundary", () => {
    const text = sms({ listingTitle: "Wonderful Caribbean Island Adventures and Private Luxury Catamaran Charters Ltd", partySize: 15 })!;
    expect(text).toBe(`VakayGo: a traveler asks if Wonderful Caribbean can take 15 people on Feb 12 2027. Answer: ${answerUrl} Reply STOP to opt out`);
    expect(text.length).toBeLessThanOrEqual(SMS_SEGMENT_LENGTH);
  });

  it("falls back to a generic name when too little of the real one would fit", () => {
    // The longest dates and party size leave 17 characters for the name.
    const longest = { endDate: "2027-03-02", partySize: 15 };
    expect(sms({ ...longest, listingTitle: "Wonderful Caribbean Island Adventures" }))
      .toBe(`VakayGo: a traveler asks if your business can take 15 people on Feb 12-Mar 2 2027. Answer: ${answerUrl} Reply STOP to opt out`);
    const unbroken = sms({ ...longest, listingTitle: "Supercalifragilisticexpialidocious-Unbreakable-Name" })!;
    expect(unbroken).toContain("asks if Supercalifragilis can take");
    expect(unbroken.length).toBe(SMS_SEGMENT_LENGTH);
    for (const listingTitle of ["Aa Bb Cc Dd Ee Ff Gg Hh Ii Jj Kk Ll Mm", "x".repeat(300), "A", ""]) {
      expect(sms({ ...longest, listingTitle })!.length).toBeLessThanOrEqual(SMS_SEGMENT_LENGTH);
    }
  });

  it("returns nothing rather than a two-segment text", () => {
    expect(sms({ answerUrl: `https://vakaygo.com/answer/${"x".repeat(120)}` })).toBeNull();
  });

  it("stays in the basic alphabet, so an accented name does not double the price", () => {
    const text = sms({ islandSlug: "curacao", listingTitle: "Café Curaçao – “Niño” Tours" })!;
    // é and ñ are in the basic alphabet; ç, curly quotes and the long dash are not.
    expect(text).toContain("asks if Café Curacao - \"Niño\" can take");
    expect(toGsm7("Bénédicte’s Crêperie 🌴")).toBe("Bénédicte's Creperie");
    expect(toGsm7("São Tomé\nline")).toBe("Sao Tomé line");
  });

  it("is written in Spanish for Spanish-speaking destinations", () => {
    const text = sms({ islandSlug: "dominican-republic", listingTitle: "Taxi Punta Cana", startDate: "2026-12-29", endDate: null, partySize: 1 })!;
    expect(text).toBe(`VakayGo: un viajero pregunta si Taxi Punta Cana atiende a 1 persona el 29 dic. Responda: ${answerUrl} Envie STOP para baja`);
    expect(text.length).toBeLessThanOrEqual(SMS_SEGMENT_LENGTH);
  });

  it("leaves dates out when the traveler gave none, and treats a bad party size as one person", () => {
    expect(sms({ startDate: null, partySize: 0 })).toBe(`VakayGo: a traveler asks if Beacon Taxi St. Vincent can take 1 person. Answer: ${answerUrl} Reply STOP to opt out`);
    expect(sms({ startDate: "12/02/2027" })).toContain("can take 7 people. Answer:");
  });

  it("writes dates compactly, with the year only when it is not this year", () => {
    const now = new Date("2026-12-08T15:00:00Z");
    expect(compactInquiryDates("2026-12-17", null, "en", now)).toBe("Dec 17");
    expect(compactInquiryDates("2026-12-17", "2026-12-17", "en", now)).toBe("Dec 17");
    expect(compactInquiryDates("2026-12-17", "2026-12-23", "en", now)).toBe("Dec 17-23");
    expect(compactInquiryDates("2026-12-25", "2027-01-01", "en", now)).toBe("Dec 25-Jan 1 2027");
    expect(compactInquiryDates("2026-12-17", "2026-12-23", "es", now)).toBe("17-23 dic");
    expect(compactInquiryDates("2026-12-25", "2027-01-01", "es", now)).toBe("25 dic-1 ene 2027");
    expect(compactInquiryDates("2026-13-01", null, "en", now)).toBeNull();
    expect(compactInquiryDates(null, "2026-12-23", "en", now)).toBeNull();
  });
});

describe("numbers shared with the SQL module", () => {
  it("agree, because the SQL module cannot import them", () => {
    expect(SQL_OPEN_INQUIRY_DAYS).toBe(OPEN_INQUIRY_DAYS);
    expect(SQL_SMS_REPEAT_DAYS).toBe(INQUIRY_SMS_REPEAT_DAYS);
    expect(SMS_QUEUED_SQL).toContain(openInquirySql("q"));
  });
});
