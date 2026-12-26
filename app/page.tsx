import type { Metadata } from "next";
import { HOMEPAGE_DESCRIPTION, HOMEPAGE_TITLE } from "@/lib/page-metadata";
export const metadata: Metadata = {
  title: { absolute: HOMEPAGE_TITLE },
  description: HOMEPAGE_DESCRIPTION,
  alternates: { canonical: "https://vakaygo.com/" },
};
import { Hero } from "@/components/landing/hero";
import { BookNow } from "@/components/landing/book-now";
import { homeBookings } from "@/server/home-bookings";
import { MapAiSpotlight } from "@/components/landing/map-ai-spotlight";
import { FeaturedListings } from "@/components/landing/featured-listings";
import { HowItWorks } from "@/components/landing/how-it-works";
import { Categories } from "@/components/landing/categories";
import { IslandShowcase } from "@/components/landing/island-showcase";
import { AudienceSplit } from "@/components/landing/audience-split";
import { Footer } from "@/components/layout/footer";
import { Header } from "@/components/layout/header";
import { PersonalizedHome } from "@/components/landing/personalized-home";

// Refresh the public shortlist without making every visitor query the database.
export const revalidate = 300;

export default async function LandingPage() {
  const bookings = await homeBookings();
  const homepageJsonLd = {
    "@context": "https://schema.org",
    "@type": "WebPage",
    name: "VakayGo — Global Sun & Sea Travel Platform",
    description:
      "Discover stays, boat charters, tours, restaurants, and local experiences across 34 Caribbean, Latin American, and Mediterranean destinations. Explore listings, save favorites, and plan your trip.",
    url: "https://vakaygo.com",
    isPartOf: { "@id": "https://vakaygo.com/#website" },
    about: {
      "@type": "Organization",
      "@id": "https://vakaygo.com/#organization",
      name: "VakayGo",
      areaServed: [
        { "@type": "Place", name: "Caribbean" },
        { "@type": "Place", name: "Latin America" },
        { "@type": "Place", name: "Mediterranean" },
      ],
    },
    breadcrumb: {
      "@type": "BreadcrumbList",
      itemListElement: [
        {
          "@type": "ListItem",
          position: 1,
          name: "Home",
          item: "https://vakaygo.com",
        },
      ],
    },
  };

  return (
    <>
      <Header />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(homepageJsonLd) }}
      />
      <main>
        <Hero showBookings={bookings.length > 0} />
        <BookNow options={bookings} />
        <PersonalizedHome />
        {/* These compact sections use normal layout so hash links do not
            depend on offscreen size estimates. Images remain lazy-loaded. */}
        <Categories />
        <IslandShowcase />
        <MapAiSpotlight />
        <HowItWorks />
        <AudienceSplit />
        {/* Delayed public recommendations follow the static anchor targets. */}
        <FeaturedListings />
      </main>
      <Footer />
    </>
  );
}
