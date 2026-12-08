import { beforeEach, expect, it, vi } from "vitest";

const sendEmail = vi.hoisted(() => vi.fn());
vi.mock("@/server/mail-client", () => ({ sendEmail }));
import { sendListingInquiryReceived, sendListingInquiryToTeam } from "@/server/email-requests";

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
