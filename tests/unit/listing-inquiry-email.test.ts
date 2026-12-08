import { beforeEach, expect, it, vi } from "vitest";

const sendEmail = vi.hoisted(() => vi.fn());
vi.mock("@/server/mail-client", () => ({ sendEmail }));
import {
  sendInquiryAnswerToTeam, sendInquiryAnswerToTraveler, sendInquiryNoAnswerYet, sendListingInquiryReceived, sendListingInquiryToTeam,
} from "@/server/email-requests";

beforeEach(() => { vi.clearAllMocks(); sendEmail.mockResolvedValue({}); });

it("escapes inquiry content and addresses only the team with the traveler as reply-to", async () => {
  await sendListingInquiryToTeam({
    inquiryId: "inquiry-1",
    listingTitle: "<Synthetic Tour>",
    listingUrl: "https://vakaygo.com/grenada/synthetic-tour",
    islandName: "Grenada",
    businessPhone: "+1 555 0100",
    businessWebsite: "https://business.example",
    whenText: "2099-12-10",
    partySize: 2,
    message: "<script>not executable</script>",
    travelerEmail: "traveler@example.invalid",
  });
  const mail = sendEmail.mock.calls[0][0];
  expect(mail.to).toBe("bookings@vakaygo.com");
  expect(mail.replyTo).toBe("traveler@example.invalid");
  expect(mail.html).toContain("&lt;Synthetic Tour&gt;");
  expect(mail.html).toContain("&lt;script&gt;not executable&lt;/script&gt;");
  expect(mail.html).not.toContain("<script>");
  expect(mail.html).toContain("This is not a booking");
});

it("shows the one-tap WhatsApp link only for a wa.me address", async () => {
  const base = { inquiryId: "22222222-2222-4222-8222-222222222222", listingTitle: "Synthetic Tour", listingUrl: "https://vakaygo.com/grenada/synthetic-tour",
    islandName: "Grenada", businessPhone: "+1 473 555 0100", businessWebsite: null, whenText: "2099-12-10", partySize: 2, message: "", travelerEmail: "traveler@example.invalid" };
  await sendListingInquiryToTeam({ ...base, whatsappUrl: "https://wa.me/14735550100?text=Hello%20%3Cb%3E" });
  const withLink = sendEmail.mock.calls.at(-1)![0].html as string;
  expect(withLink).toContain('href="https://wa.me/14735550100?text=Hello%20%3Cb%3E"');
  expect(withLink).toContain("Message the business on WhatsApp");
  for (const whatsappUrl of [null, undefined, "https://evil.example/wa.me/1", "javascript:alert(1)"]) {
    await sendListingInquiryToTeam({ ...base, whatsappUrl });
    expect(sendEmail.mock.calls.at(-1)![0].html).not.toContain("Message the business on WhatsApp");
  }
});

it("sends an honest acknowledgement without promising availability or a business reply", async () => {
  await sendListingInquiryReceived({ to: "traveler@example.invalid", listingTitle: "Synthetic Tour", listingUrl: "https://vakaygo.com/grenada/synthetic-tour", whenText: "Flexible / not specified", partySize: 3 });
  const mail = sendEmail.mock.calls[0][0];
  expect(mail.to).toBe("traveler@example.invalid");
  expect(mail.replyTo).toBe("bookings@vakaygo.com");
  expect(mail.html).toContain("This is not a booking, nothing is reserved, and no payment was taken.");
  expect(mail.html).toContain("We cannot guarantee that the business will respond");
});

const answerBase = { to: "traveler@example.invalid", listingTitle: "<Synthetic Tour>", listingUrl: "https://vakaygo.com/grenada/synthetic-tour",
  islandName: "Grenada", whenText: "2099-12-10", partySize: 2 };
const alternatives = [
  { title: "Harbour <Tours>", url: "https://vakaygo.com/grenada/harbour-tours", rating: 4.8, reviews: 31 },
  { title: "Off-site", url: "https://evil.example/grenada/off-site", rating: 5, reviews: 9 },
  { title: "New Tours", url: "https://vakaygo.com/grenada/new-tours", rating: null, reviews: 0 },
  { title: "One Review", url: "https://vakaygo.com/grenada/one-review", rating: 5, reviews: 1 },
  { title: "Fourth", url: "https://vakaygo.com/grenada/fourth", rating: 4, reviews: 2 },
];

it("passes a business's yes to the traveler as the business's own unverified words, never as a booking", async () => {
  await sendInquiryAnswerToTraveler({ ...answerBase, available: true, details: '<img src=x onerror="alert(1)">\n$60 each way', contact: "desk@business.example", alternatives: [] });
  const mail = sendEmail.mock.calls[0][0];
  expect(mail.to).toBe("traveler@example.invalid");
  expect(mail.replyTo).toBe("bookings@vakaygo.com");
  expect(mail.subject).toBe("<Synthetic Tour> can take you: reply from the business");
  expect(mail.html).toContain("<strong>&lt;Synthetic Tour&gt;</strong> answered your availability inquiry and says it can take you.");
  expect(mail.html).toContain("This is not a booking, nothing is reserved, and no payment was taken.");
  expect(mail.html).toContain("Message from the business:");
  expect(mail.html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;\n$60 each way");
  expect(mail.html).not.toContain("<img src=x");
  expect(mail.html).toContain('href="mailto:desk@business.example"');
  expect(mail.html).toContain("We have not verified it");
  expect(mail.html).not.toMatch(/refund/i);
});

it("shows a phone contact as text, and points to the listing when the business gave none", async () => {
  await sendInquiryAnswerToTraveler({ ...answerBase, available: true, details: "", contact: "+1 473 555 0100", alternatives: [] });
  const withPhone = sendEmail.mock.calls.at(-1)![0].html as string;
  expect(withPhone).toContain("contact the business directly: <strong>+1 473 555 0100</strong>");
  expect(withPhone).not.toContain("Message from the business:");
  expect(withPhone).not.toContain("mailto:");
  await sendInquiryAnswerToTraveler({ ...answerBase, available: true, details: "", contact: "", alternatives: [] });
  expect(sendEmail.mock.calls.at(-1)![0].html).toContain("The business did not add contact details to its answer.");
});

it("limits what a business wrote to 600 characters", async () => {
  await sendInquiryAnswerToTraveler({ ...answerBase, available: true, details: "a".repeat(700), contact: "", alternatives: [] });
  const html = sendEmail.mock.calls[0][0].html as string;
  expect(html).toContain("a".repeat(600));
  expect(html).not.toContain("a".repeat(601));
});

it("passes a no on with up to three other listings on the site, and no way to contact the business", async () => {
  await sendInquiryAnswerToTraveler({ ...answerBase, available: false, details: "", contact: "+1 473 555 0100", alternatives });
  const mail = sendEmail.mock.calls[0][0];
  expect(mail.subject).toBe("<Synthetic Tour> is not available for your dates");
  expect(mail.html).toContain("says it is not available for this request.");
  expect(mail.html).toContain("Other options in Grenada you can ask instead:");
  expect(mail.html).toContain('<a href="https://vakaygo.com/grenada/harbour-tours" style="color:#C8912E">Harbour &lt;Tours&gt;</a>');
  expect(mail.html).toContain("(4.8 from 31 reviews)");
  expect(mail.html).toContain("(5.0 from 1 review)");
  expect(mail.html).toContain("https://vakaygo.com/grenada/new-tours");
  expect(mail.html).not.toContain("evil.example");
  expect(mail.html).not.toContain("https://vakaygo.com/grenada/fourth");
  expect(mail.html).not.toContain("contact the business directly");
});

it("tells the team a business answered and that nothing is needed from them", async () => {
  await sendInquiryAnswerToTeam({ inquiryId: "22222222-2222-4222-8222-222222222222", travelerEmail: "traveler@example.invalid", listingTitle: "<Synthetic Tour>",
    listingUrl: answerBase.listingUrl, islandName: "Grenada", whenText: "2099-12-10", partySize: 2, available: false, details: "<b>Full</b>", contact: "" });
  const mail = sendEmail.mock.calls[0][0];
  expect(mail.to).toBe("bookings@vakaygo.com");
  expect(mail.replyTo).toBe("traveler@example.invalid");
  expect(mail.subject).toBe("Answered by the business: <Synthetic Tour> (Grenada)");
  expect(mail.html).toContain("No action is needed.");
  expect(mail.html).toContain("Not available");
  expect(mail.html).toContain("&lt;b&gt;Full&lt;/b&gt;");
  expect(mail.html).not.toContain("<b>Full</b>");
});

it("tells a traveler once that there is no answer yet, with other listings and no promise", async () => {
  await sendInquiryNoAnswerYet({ ...answerBase, alternatives });
  const mail = sendEmail.mock.calls[0][0];
  expect(mail.to).toBe("traveler@example.invalid");
  expect(mail.replyTo).toBe("bookings@vakaygo.com");
  expect(mail.subject).toBe("No answer yet from <Synthetic Tour>");
  expect(mail.html).toContain("We have not heard back from <strong>&lt;Synthetic Tour&gt;</strong>");
  expect(mail.html).toContain("Nothing is reserved and no payment was taken.");
  // Without proof that a notice reached the business, the email does not say the request was passed on.
  expect(mail.html).toContain("If it answers us, we will email you.");
  expect(mail.html).not.toContain("We passed on your dates");
  expect(mail.html).toContain("here are other options in Grenada you can ask:");
  expect(mail.html).toContain("This is the only reminder we send for this inquiry.");
  expect(mail.html).not.toContain("evil.example");
  await sendInquiryNoAnswerYet({ ...answerBase, alternatives: [] });
  expect(sendEmail.mock.calls.at(-1)![0].html).not.toContain("other options in Grenada");
  await sendInquiryNoAnswerYet({ ...answerBase, alternatives, businessNotified: true });
  expect(sendEmail.mock.calls.at(-1)![0].html).toContain("We passed on your dates and party size and will email you if it answers.");
});

it("tells the team what happens automatically after an inquiry", async () => {
  await sendListingInquiryToTeam({ inquiryId: "inquiry-1", listingTitle: "Synthetic Tour", listingUrl: answerBase.listingUrl, islandName: "Grenada",
    businessPhone: null, businessWebsite: null, whenText: "2099-12-10", partySize: 2, message: "", travelerEmail: "traveler@example.invalid" });
  const html = sendEmail.mock.calls[0][0].html as string;
  expect(html).toContain("one automatic notice with the dates, the party size and a private answer link");
  expect(html).toContain("A traveler with no answer after two days gets one follow-up with other options.");
});
