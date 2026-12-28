import { describe, expect, it } from "vitest";
import { serviceFacts } from "@/lib/service-draft";

const transfer = (description: string) => serviceFacts(description, "USD", "transfer");

describe("service draft evidence", () => {
  it.each([
    "USD 80 per trip, up to 4 passengers, closed Sundays",
    "We charge $80 per airport transfer, carry four passengers and don’t operate Sundays",
    "Capacity: 4, 80 USD/trip. Open daily",
    "80 USD por traslado, hasta 4 pasajeros. Cerrado los domingos.",
  ])("keeps calendar changes out of the draft for %s", description => {
    expect(transfer(description)).toEqual({
      draft: { priceAmount: 80, priceUnit: "trip", maxGuests: 4 }, calendarMentioned: true,
    });
  });

  it.each([
    ["89,50 € par nuit, jusqu’à 6 personnes.", "EUR", "stay", 89.5, "night", 6],
    ["USD 92.10 per night. Sleeps 4", "USD", "stay", 92.1, "night", 4],
    ["CAD 110 per vehicle. Max passengers: 7", "CAD", "transfer", 110, "vehicle", 7],
    ["JMD 2000 per person, max 12 guests", "JMD", "tour", 2000, "person", 12],
    ["GBP 1 per group, capacity: 1", "GBP", "tour", 1, "group", 1],
    ["€90 par heure, capacité de 2 personnes", "EUR", "spa", 90, "hour", 2],
    ["99999999 EUR par billet. Capacité de 10000 personnes", "EUR", "event", 99999999, "ticket", 10000],
  ] as const)("recognizes explicitly stated terms in %s", (text, currency, type, priceAmount, priceUnit, maxGuests) => {
    expect(serviceFacts(text, currency, type).draft).toEqual({ priceAmount, priceUnit, maxGuests });
  });

  it("leaves missing fields blank and considers capacity independently from price", () => {
    expect(transfer("We charge USD 90").draft).toEqual({ priceAmount: 90 });
    expect(transfer("EUR 90 per trip, up to 4 passengers").draft).toEqual({ maxGuests: 4 });
    expect(transfer("USD 80–100 per trip. Up to 4 passengers").draft).toEqual({ maxGuests: 4 });
    expect(transfer("From USD 80 per trip. Up to 4 passengers").draft).toEqual({ maxGuests: 4 });
    expect(transfer("USD 80, up to 4 passengers").draft).toEqual({ priceAmount: 80, maxGuests: 4 });
    expect(transfer("Per vehicle").draft).toEqual({});
    expect(transfer("We offer airport pickups").draft).toEqual({});
  });

  it.each([
    "80 per trip", "EC$80 per trip", "CA$80 per trip", "J$80 per trip", "BBD $80 per trip",
    "BDS $80 per trip", "CAD 80 USD per trip", "Jamaican $80 per trip", "THB $80",
    "Weekend rate: USD 80 per trip", "USD 80 per trip, Sundays", "July rate: $80",
    "USD 80 CAD per person", "USD 80 per trip / EUR 75", "$80 per night", "USD 40 per room",
    "USD 80 per trip or person", "USD 80 per trip, per person", "USD 80 per trip/day",
    "USD 80–100 per trip", "70 to 90 USD", "Between 50 and 70 USD", "From $80",
    "Starting at USD 80 per trip", "Deposit: $80", "Not $80", "USD 80 per trip on weekends",
    "$80 per trip, weekends only", "Previously $80", "About $20", "$50 + tax",
    "USD 0", "$0.99", "USD 1.005", "1,000 USD", "USD -8", "-80 USD", "$100000000",
    "USD 99999999.01", "$1e5", "USD 80 and 20 for baggage", "USD 50 per group of 4",
    "We don't charge $80 per trip", "USD 80 per trip, depending on distance",
  ])("skips uncertain, invalid or unsupported prices in %s", text => {
    expect(transfer(text).draft).toEqual({});
  });

  it("does not change currency or apply transfer terminology to other listings", () => {
    expect(serviceFacts("$70 per vehicle", "CAD", "transfer").draft).toEqual({});
    expect(serviceFacts("USD 70 per vehicle", "BBD", "transfer").draft).toEqual({});
    expect(serviceFacts("USD 70 per airport transfer", "USD", "transport").draft).toEqual({});
    expect(serviceFacts("USD 70 per person", "USD", "stay").draft).toEqual({});
    expect(serviceFacts("USD 70 per group", "USD", "unknown").draft).toEqual({});
  });

  it.each([
    "3 hours, 2 days", "up to 4 hours", "Minimum 2 guests", "At least 3 passengers",
    "4 passengers per day", "up to 4 passengers daily", "Daily capacity: 6",
    "Up to 4 passengers, per day", "4 guests max per day", "Up to 4 people a day",
    "Capacity: 4 per day", "capacity 2.5", "capacity 3 to 4", "up to 3–4 people", "4-6 passengers max",
    "We can’t carry four passengers", "We charge per group of 4 passengers", "capacity 0", "capacity 8",
    "Up to 4 passengers or 6 guests", "Up to 4 passengers, capacity 6", "Up to 4 passengers and 2 guests",
    "Opening hours 8–4", "Open 2026-01-01", "Age 4", "capacity: 10001", "per trip for 3 guests",
  ])("does not guess a group size from %s", text => {
    expect(transfer(text).draft).toEqual({});
  });

  it("detects time and date references without setting calendar data", () => {
    for (const text of ["Fridays", "9am–4pm", "Closed for repairs", "Availability", "08:30", "2027-05-11", "lunes", "fermé"]) {
      expect(transfer(text)).toEqual({ draft: {}, calendarMentioned: true });
    }
    expect(transfer("USD 75 per vehicle, up to 4 passengers").calendarMentioned).toBe(false);
    expect(serviceFacts("capacity 10001", "USD", "tour").draft).toEqual({});
  });
});
