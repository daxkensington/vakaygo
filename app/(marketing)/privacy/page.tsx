import { Header } from "@/components/layout/header";
import { Footer } from "@/components/layout/footer";
import { OPERATED_BY } from "@/lib/brand";
import { CookieSettingsButton } from "@/components/analytics/analytics-consent";

export default function PrivacyPage() {
  return (
    <>
      <Header />
      <main className="pt-24 pb-20 bg-cream-50 min-h-screen">
        <div className="mx-auto max-w-3xl px-6">
          <h1 className="text-3xl font-bold text-navy-700 mb-2" style={{ fontFamily: "var(--font-display)" }}>Privacy Policy</h1>
          <p className="text-navy-400 mb-2">Last updated: November 17, 2026</p>
          <p className="text-navy-500 mb-10">{OPERATED_BY} Questions about this policy: hello@vakaygo.com.</p>

          <div className="bg-white rounded-2xl p-8 md:p-10 shadow-[var(--shadow-card)] prose-navy">
            <div className="space-y-8 text-navy-600 leading-relaxed text-[15px]">
              <section>
                <h2 className="text-xl font-bold text-navy-700 mb-3">1. Information we collect</h2>
                <p>We collect information you provide, including your name, email address, phone number, account credentials, saved places, trip plans, messages, listing interests, and availability inquiries. Booking and payout information is handled by the relevant payment or payout provider. Operators also provide business, listing, verification, and payout details.</p>
                <p className="mt-3">We collect technical and usage information such as IP address, browser type, pages visited, referring site, coarse country, and interactions with our features. We collect precise location only when you choose to share it with the map.</p>
              </section>

              <section>
                <h2 className="text-xl font-bold text-navy-700 mb-3">2. How we use information and our legal bases</h2>
                <p>We use information to provide accounts, directory search, saved places, trip planning, inquiries, bookings, payments, payouts, customer support, security, fraud prevention, and legal compliance. Depending on the activity and applicable law, our bases include performing a contract, taking steps at your request, complying with law, and our legitimate interests in operating and securing VakayGo.</p>
                <p className="mt-3">Optional analytics is based on consent where required. Marketing consent is separate from listing interest and availability inquiries. We do not sell personal information or use listing interest to add you to marketing.</p>
              </section>

              <section>
                <h2 className="text-xl font-bold text-navy-700 mb-3">3. When we share information</h2>
                <p>We share booking details with the relevant operator, and operator payout and verification details with providers that review or process them. Service providers support hosting and databases (Vercel and Neon), maps (Mapbox), payments and payouts (Stripe and the methods shown during setup), email and SMS delivery, error monitoring (Sentry), and optional analytics (Google Analytics and Vercel Analytics).</p>
                <p className="mt-3">Providers receive only the information needed for their service, subject to their own terms and privacy notices. We may also disclose information to comply with law, protect rights and safety, investigate abuse, or complete a business transaction. We do not share your contact details or message with an unclaimed business through the availability-inquiry feature.</p>
              </section>

              <section>
                <h2 className="text-xl font-bold text-navy-700 mb-3">4. International processing</h2>
                <p>VakayGo is operated from Canada and uses providers that process information in other countries, including the United States and countries where our operators and travelers are located. Where required, we use appropriate contractual or other legal safeguards for international transfers. Contact us for more information about the safeguard that applies to your data.</p>
              </section>

              <section>
                <h2 className="text-xl font-bold text-navy-700 mb-3">5. Retention</h2>
                <p>We keep account information while your account is active and delete or anonymize it within 30 days of a verified deletion request, except where a longer period is required for bookings, tax, accounting, fraud prevention, disputes, or other legal obligations. Booking and related financial records may be retained for up to seven years.</p>
                <p className="mt-3">Availability inquiries and related notifications are normally retained for up to 24 months after the request closes. Security and abuse records are retained only as long as reasonably needed for those purposes. Business outreach suppression records are retained to honor opt-outs. Optional analytics cookies may remain for up to 24 months unless you withdraw consent or delete them; your consent preference is retained for 180 days.</p>
              </section>

              <section>
                <h2 className="text-xl font-bold text-navy-700 mb-3">6. Data security</h2>
                <p>We use encrypted transport, secure password hashing, access controls, session revocation, rate limiting, and other administrative and technical safeguards. Payment information is processed by PCI-compliant payment providers. No online system is completely secure; contact us immediately if you suspect unauthorized account access.</p>
              </section>

              <section id="listing-interest" className="scroll-mt-24">
                <h2 className="text-xl font-bold text-navy-700 mb-3">7. Listing interest and business outreach</h2>
                <p>When you record interest in a listing, we store the listing, your account identifier, the time, and the notice version. We use this to count demand and prioritize invitations for businesses to claim or complete listings. This does not create a booking, an availability request, or permission to send marketing email.</p>
                <p className="mt-3">VakayGo staff can review aggregate interest counts. The business outreach feature does not share your name, email address, or phone number with the business. You can withdraw interest on the listing. Withdrawn interest is excluded from demand counts; we retain the withdrawal record to prevent duplicate counts and misuse, and account deletion removes associated interest records.</p>
                <p className="mt-3">For business outreach, we retain business contact sources, review notes, contact or opt-out status, send attempts, provider message identifiers, and provider-reported delivery outcomes. We also record visits to invitation links. Automated security scanners can create these visits, so a visit alone does not show that a person read an email. A later approved claim may be associated with its invitation. Contact us to review or opt out of outreach.</p>
              </section>

              <section id="listing-inquiries" className="scroll-mt-24">
                <h2 className="text-xl font-bold text-navy-700 mb-3">8. Availability inquiries</h2>
                <p>When you ask VakayGo about an unclaimed listing, we store your email address, requested dates, party size, optional message, the listing, and the time. Staff use these details to try to contact the business, respond, manage the request, and prevent abuse. This does not create a booking, reserve dates, or add you to marketing.</p>
                <p className="mt-3">We do not share your contact details or message with the unclaimed business through this feature. Contact hello@vakaygo.com to ask about or delete your inquiry.</p>
              </section>

              <section>
                <h2 className="text-xl font-bold text-navy-700 mb-3">9. Your rights and choices</h2>
                <p>Depending on where you live, you may have rights to access, correct, delete, restrict, or object to processing, receive a portable copy, withdraw consent, and complain to a privacy regulator. You can manage much of your information in your account or contact us for help. We respond to verified requests within 30 days where required. Withdrawing consent does not affect earlier lawful processing.</p>
              </section>

              <section id="cookies" className="scroll-mt-24">
                <h2 className="text-xl font-bold text-navy-700 mb-3">10. Cookies and analytics</h2>
                <p>Necessary cookies support authentication, security, and features you request. Optional Google Analytics and Vercel Analytics run only after you accept analytics where consent is required. You can accept, reject, or change that choice at any time through <CookieSettingsButton /> or your browser settings. Rejecting analytics does not limit directory or account features.</p>
                <p className="mt-3">Following a business listing invitation can set a first-party continuation cookie for up to seven days. It contains signed invitation and listing identifiers, without your email address, to connect the invitation to a later approved claim. You still sign in and verify business ownership through our normal process.</p>
              </section>

              <section>
                <h2 className="text-xl font-bold text-navy-700 mb-3">11. Contact</h2>
                <p>For privacy questions, rights requests, or complaints, email <a href="mailto:hello@vakaygo.com" className="text-gold-700 font-medium">hello@vakaygo.com</a>. You may also write to Avmere, 240 Richmond St W, Toronto, ON M5V 1V6, Canada, or contact your local privacy regulator.</p>
              </section>
            </div>
          </div>
        </div>
      </main>
      <Footer />
    </>
  );
}
