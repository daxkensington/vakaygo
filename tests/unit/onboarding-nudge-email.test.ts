// @vitest-environment node
import { expect, it, vi } from "vitest";
const sendEmail = vi.hoisted(() => vi.fn<(message: { to: string; subject: string; html: string; replyTo?: string }) => Promise<{ data: { id: string } }>>(async () => ({ data: { id: "synthetic-mail" } })));
vi.mock("@/server/mail-client", () => ({ sendEmail }));
import { sendOnboardingNudge, sendOnboardingReviewReminderToTeam, sendPriceConfirmationReminder, sendSetupPageEmail } from "@/server/email-requests";
import { describeNextStep } from "@/lib/onboarding-nudges";

const hostile = '<img src=x onerror="alert(1)">Tours';

it("asks owners to review prices explicitly and passes through the delivery guard", async () => {
  const delivery = { idempotencyKey: "synthetic-price", beforeSend: vi.fn() };
  await sendPriceConfirmationReminder({
    to: "owner@example.invalid", operatorName: "Owner", listingTitle: hostile, currency: "USD", price: "65.00",
    unit: "person", initial: false, actionUrl: "https://vakaygo.com/operator/listings/one",
    stopUrl: "https://vakaygo.com/stop", signsIn: false,
  }, delivery);
  expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ subject: `Confirm your prices again for ${hostile}` }), delivery);
  const html = sendEmail.mock.calls.at(-1)![0].html;
  expect(html).toContain("USD 65.00 per person");
  expect(html).toContain("90 days");
  expect(html).toContain("Stop setup and price reminders");
  expect(html).not.toMatch(/<img|signs you in|Reminder 1 of/);
  sendEmail.mockClear();
});

it("says the button signs in only when it is a one-time setup link", async () => {
  const next = describeNextStep({ kind: "stage", stage: "agreement_update" }, { listingId: "11111111-1111-4111-8111-111111111111", stripeConnected: false })!;
  const base = {
    to: "owner@example.invalid", operatorName: "Ronnie", listingTitle: "Faro a Colón", islandName: "Dominican Republic", next,
    checklist: [{ label: "Operator terms accepted", done: false }], completed: 3, total: 6, nudgeNumber: 1, final: false,
    stopUrl: "https://vakaygo.com/api/onboarding-nudges/stop?token=abc.def",
  };
  sendEmail.mockClear();
  await sendOnboardingNudge({ ...base, actionUrl: "https://vakaygo.com/auth/setup-link?token=t&next=%2Foperator", signsIn: true });
  await sendOnboardingNudge({ ...base, actionUrl: "https://vakaygo.com" + next.href });
  const [withLink] = sendEmail.mock.calls[0]; const [plain] = sendEmail.mock.calls[1];
  expect(withLink.subject).toBe("Accept the updated operator agreement — Faro a Colón");
  expect(withLink.html).toContain("The button signs you in and works once, for 7 days. Please do not forward this email.");
  expect(withLink.html).toContain('href="https://vakaygo.com/auth/setup-link?token=t&amp;next=%2Foperator"');
  expect(plain.html).not.toContain("signs you in");
  sendEmail.mockClear();
});

it("renders the operator reminder as text-safe HTML with the action, the checklist and a stop link", async () => {
  const next = describeNextStep({ kind: "stage", stage: "listing_setup" }, { listingId: "11111111-1111-4111-8111-111111111111", stripeConnected: false })!;
  const result = await sendOnboardingNudge({
    to: "owner@example.invalid",
    operatorName: hostile,
    listingTitle: `Lady ${hostile}`,
    islandName: "Bonaire",
    next,
    checklist: [{ label: "Business claim verified", done: true }, { label: "Price, capacity, policy and open dates", done: false }],
    completed: 4,
    total: 6,
    nudgeNumber: 1,
    final: false,
    actionUrl: "https://vakaygo.com" + next.href,
    stopUrl: "https://vakaygo.com/api/onboarding-nudges/stop?token=abc.def",
  });
  expect(result.data.id).toBe("synthetic-mail");
  const [message] = sendEmail.mock.calls[0];
  expect(message.to).toBe("owner@example.invalid");
  expect(message.replyTo).toBe("bookings@vakaygo.com");
  expect(message.subject).toBe("Set your price and open dates — Lady " + hostile);
  expect(message.html).not.toContain(hostile);
  expect(message.html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;Tours");
  expect(message.html).toContain('href="https://vakaygo.com/operator/setup/11111111-1111-4111-8111-111111111111"');
  expect(message.html).toContain("Finish your listing");
  expect(message.html).toContain("4 of 6 steps done");
  expect(message.html).toContain("&#10003; Business claim verified");
  expect(message.html).toContain("&#9675; Price, capacity, policy and open dates");
  expect(message.html).toContain("Reminder 1 of 3");
  expect(message.html).toContain("check in once more");
  // Every transactional email names the operating business and its mailing address.
  expect(message.html).toContain("VakayGo · operated by Avmere · 240 Richmond St W, Toronto, ON M5V 1V6, Canada");
  expect(message.html).toContain('href="https://vakaygo.com/api/onboarding-nudges/stop?token=abc.def"');
});

it("says goodbye on the final reminder and greets without a name when none is known", async () => {
  sendEmail.mockClear();
  const next = describeNextStep({ kind: "stage", stage: "activate" }, { listingId: "11111111-1111-4111-8111-111111111111", stripeConnected: false })!;
  await sendOnboardingNudge({
    to: "owner@example.invalid", operatorName: "  ", listingTitle: "Dominica Tours", islandName: "Dominica", next,
    checklist: [], completed: 6, total: 6, nudgeNumber: 3, final: true,
    actionUrl: "https://vakaygo.com" + next.href, stopUrl: "https://vakaygo.com/stop",
  });
  const [message] = sendEmail.mock.calls[0];
  expect(message.html).toContain(">Hello,<");
  expect(message.html).toContain("Reminder 3 of 3");
  expect(message.html).toContain("last reminder about this step");
  expect(message.html).not.toContain("check in once more");
});

const setupPage = {
  to: "owner@example.invalid", operatorName: "Hector", listingTitle: " Punta Cana Transfers ", items: ["your price", "how you'd like to be paid"], onFile: null as string | null, feePercent: 15,
  payoutReview: true, hadReminders: true, saidLast: true, otherListingOpen: false, nudgeNumber: 4, final: true, signsIn: true,
  actionUrl: "https://vakaygo.com/auth/setup-link?token=t&next=%2Foperator%2Fsetup%2F1", signInUrl: "https://vakaygo.com/auth/signin?method=email&next=%2Foperator%2Fsetup%2F1",
  stopUrl: "https://vakaygo.com/api/onboarding-nudges/stop?token=abc.def",
};
const setupPageMail = async (over: Partial<typeof setupPage> = {}) => {
  sendEmail.mockClear();
  await sendSetupPageEmail({ ...setupPage, ...over });
  return sendEmail.mock.calls[0][0];
};

it("lists everything left on the setup page with one button", async () => {
  const message = await setupPageMail();
  expect(message.subject).toBe("Finish setting up Punta Cana Transfers on one page");
  expect(message.replyTo).toBe("bookings@vakaygo.com");
  expect(message.html).toContain("Hi Hector,");
  expect(message.html).toContain("We told you we wouldn't remind you again, but setup is now much shorter. Everything that's missing is on one page:");
  expect(message.html).toContain("<li>Your price</li><li>How you'd like to be paid</li>");
  expect(message.html).toContain('href="https://vakaygo.com/auth/setup-link?token=t&amp;next=%2Foperator%2Fsetup%2F1"');
  expect(message.html).toContain("It works once, for 7 days, so please do not forward this email.");
  expect(message.html).toContain('href="https://vakaygo.com/auth/signin?method=email&amp;next=%2Foperator%2Fsetup%2F1"');
  expect(message.html).toContain("We keep 15% of each booking");
  expect(message.html).toContain("We usually review payout details within two business days. Check your setup page to see when bookings are open.");
  // Four reminders is not "Reminder 4 of 3".
  expect(message.html).toContain("If nothing changes, this is our last reminder.");
  expect(message.html).not.toMatch(/Reminder \d of/);
  expect(message.html).toContain('href="https://vakaygo.com/api/onboarding-nudges/stop?token=abc.def"');
  expect(message.html).toContain("240 Richmond St W, Toronto");
  expect(message.html).not.toContain("price on file");
});

it("says only what is true for that business", async () => {
  const third = await setupPageMail({ saidLast: false, nudgeNumber: 3 });
  expect(third.html).toContain("We've made setup much shorter. Everything that's missing is on one page:");
  expect(third.html).not.toContain("We told you");
  const first = await setupPageMail({ items: ["your price", "how you'd like to be paid"], hadReminders: false, saidLast: false, nudgeNumber: 1, final: false, onFile: "$85 per person, up to 8 guests" });
  expect(first.html).not.toContain("much shorter");
  expect(first.html).toContain("Everything that's missing is on one page:");
  expect(first.html).toContain("Your price on file is <strong>$85 per person, up to 8 guests</strong>. If that's wrong, change it on the same page.");
  expect(first.html).toContain("Reminder 1 of 3.");
  const one = await setupPageMail({ items: ["your OK on our updated terms"], payoutReview: false });
  expect(one.html).toContain("We told you we wouldn't remind you again, but setup is now much shorter. There is one thing left:");
  // Nothing opens by itself once payouts are approved: the page has the button.
  expect(one.html).toContain("When all checks pass, you can open bookings on the same page.");
  expect(one.html).not.toContain("payout details");
  expect((await setupPageMail({ items: ["your price"], hadReminders: false, saidLast: false })).html).toContain("but they can't book it yet. There is one thing left:");
  expect((await setupPageMail({ otherListingOpen: true })).html).toContain("Your other listing is already open for bookings. Each listing needs its own company and payout details");
  const restaurant = await setupPageMail({ feePercent: 0 });
  expect(restaurant.html).toContain("Listing is free, and table requests cost nothing: not for travelers, and not for you.");
  expect(restaurant.html).not.toContain("We keep");
  const plain = await setupPageMail({ signsIn: false });
  expect(plain.html).not.toMatch(/signs you in|forward this email/);
});

it("keeps names typed by a business as text", async () => {
  const message = await setupPageMail({ listingTitle: hostile, operatorName: "<b>Bo</b>" });
  expect(message.html).not.toContain(hostile);
  expect(message.html).toContain("Hi &lt;b&gt;Bo&lt;/b&gt;,");
});

it("sends the team one digest of items waiting on review, with escaped titles and both admin links", async () => {
  sendEmail.mockClear();
  await sendOnboardingReviewReminderToTeam({
    items: [
      { kind: "payout_profile", title: `Faro ${hostile}`, islandName: "Dominican Republic", waitingSince: new Date(Date.now() - 3 * 86_400_000).toISOString(), detail: "bank_wire · USD" },
      { kind: "listing", title: "Cap Cana Charters", islandName: "Dominican Republic", waitingSince: new Date(Date.now() - 9 * 86_400_000).toISOString(), detail: "excursion" },
    ],
    payoutUrl: "https://vakaygo.com/admin/payout-profiles",
    listingsUrl: "https://vakaygo.com/admin/listings",
  });
  const [message] = sendEmail.mock.calls[0];
  expect(message.to).toBe("bookings@vakaygo.com");
  expect(message.subject).toBe("ACTION: 2 onboarding reviews waiting on VakayGo");
  expect(message.html).not.toContain(hostile);
  expect(message.html).toContain("Payout profile: Faro &lt;img");
  expect(message.html).toContain("waiting 3 days");
  expect(message.html).toContain("waiting 9 days");
  expect(message.html).toContain('href="https://vakaygo.com/admin/payout-profiles"');
  expect(message.html).toContain('href="https://vakaygo.com/admin/listings"');
});
