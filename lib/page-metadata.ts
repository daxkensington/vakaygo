import type { Metadata } from "next";

const ORIGIN = "https://vakaygo.com";
const SHARE_IMAGE = { url: `${ORIGIN}/images/hero/caribbean-hero.jpg`, width: 1200, height: 630, alt: "VakayGo" };

export const HOMEPAGE_TITLE = "VakayGo — Caribbean, LatAm & Med Tours, Stays & Dining";
export const HOMEPAGE_DESCRIPTION =
  "Explore local stays, tours, boat charters, and restaurants across 34 Caribbean, Latin American, and Mediterranean destinations. Plan your trip on VakayGo.";

/**
 * Metadata for a static page. A child segment that sets only a title inherits
 * the root layout's description and Open Graph url/title, so every such page
 * used to tell search engines and link previews that it was the homepage.
 * The title gets the root template's " | VakayGo" suffix; pass it without the brand.
 */
export function clipMetaDescription(raw: string): string {
  const normalized = raw.replace(/\s+/g, " ").trim();
  if (normalized.length <= 158) return normalized;
  return `${normalized.slice(0, 155).replace(/\s+\S*$/, "").replace(/[,;:.\s]+$/, "")}…`;
}

export function staticPageMetadata(path: string, title: string, description: string, options: { noindex?: boolean } = {}): Metadata {
  const url = `${ORIGIN}${path}`;
  const shareTitle = `${title} | VakayGo`;
  const metaDescription = clipMetaDescription(description);
  return {
    title,
    description: metaDescription,
    alternates: { canonical: url },
    openGraph: { type: "website", siteName: "VakayGo", url, title: shareTitle, description: metaDescription, images: [SHARE_IMAGE] },
    twitter: { card: "summary_large_image", title: shareTitle, description: metaDescription, images: [SHARE_IMAGE.url] },
    ...(options.noindex ? { robots: { index: false, follow: true } } : {}),
  };
}
