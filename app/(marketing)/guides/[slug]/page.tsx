import { Header } from "@/components/layout/header";
import { safeJsonLd } from "@/lib/json-ld";
import { Footer } from "@/components/layout/footer";
import { BlogPostDetail } from "@/components/blog/blog-post-detail";
import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { blogPosts, users, islands } from "@/drizzle/schema";
import { eq, and, ne, desc } from "drizzle-orm";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { buildGuideArticleJsonLd, guideBylineName } from "@/lib/guide-byline";
import { clipMetaDescription } from "@/lib/page-metadata";
import { buildGuideTitle } from "@/lib/listing-seo";
import { hubTitleYear } from "@/lib/destination-faqs";

// ISR: rebuilt in the background at most hourly, so new posts/listings
// show up without a deploy.
export const revalidate = 3600;
// No build-time enumeration (7k listings / DB fan-out): every path renders
// on first request and is then served from the cache until revalidated.
export async function generateStaticParams() {
  return [];
}

function getDb() {
  return drizzle(neon(process.env.DATABASE_URL!));
}

type Props = {
  params: Promise<{ slug: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const db = getDb();

  const [post] = await db
    .select({
      title: blogPosts.title,
      excerpt: blogPosts.excerpt,
      coverImage: blogPosts.coverImage,
      metaTitle: blogPosts.metaTitle,
      metaDescription: blogPosts.metaDescription,
      category: blogPosts.category,
      publishedAt: blogPosts.publishedAt,
      authorName: users.name,
    })
    .from(blogPosts)
    .leftJoin(users, eq(blogPosts.authorId, users.id))
    .where(and(eq(blogPosts.slug, slug), eq(blogPosts.status, "published")));

  if (!post) {
    return {
      title: "Guide Not Found",
      robots: { index: false, follow: false },
      alternates: { canonical: null },
      openGraph: null,
    };
  }

  const seoTitle = buildGuideTitle(post.metaTitle, post.title, hubTitleYear());
  const description = clipMetaDescription(post.metaDescription || post.excerpt || `Read ${post.title} on VakayGo`);

  return {
    title: { absolute: seoTitle },
    description,
    alternates: { canonical: `https://vakaygo.com/guides/${slug}` },
    openGraph: {
      title: seoTitle,
      description,
      url: `https://vakaygo.com/guides/${slug}`,
      type: "article",
      publishedTime: post.publishedAt?.toISOString(),
      authors: [guideBylineName(post.authorName)],
      images: post.coverImage
        ? [{ url: post.coverImage, width: 1200, height: 630, alt: post.title }]
        : [],
    },
    twitter: {
      card: "summary_large_image",
      title: seoTitle,
      description,
      images: post.coverImage ? [post.coverImage] : [],
    },
  };
}

export default async function GuidePage({ params }: Props) {
  const { slug } = await params;
  const db = getDb();

  const [post] = await db
    .select({
      id: blogPosts.id,
      slug: blogPosts.slug,
      title: blogPosts.title,
      excerpt: blogPosts.excerpt,
      content: blogPosts.content,
      coverImage: blogPosts.coverImage,
      category: blogPosts.category,
      tags: blogPosts.tags,
      status: blogPosts.status,
      publishedAt: blogPosts.publishedAt,
      createdAt: blogPosts.createdAt,
      updatedAt: blogPosts.updatedAt,
      authorName: users.name,
      authorAvatar: users.avatarUrl,
      islandId: blogPosts.islandId,
      islandName: islands.name,
      islandSlug: islands.slug,
    })
    .from(blogPosts)
    .leftJoin(users, eq(blogPosts.authorId, users.id))
    .leftJoin(islands, eq(blogPosts.islandId, islands.id))
    .where(and(eq(blogPosts.slug, slug), eq(blogPosts.status, "published")));

  if (!post) {
    notFound();
  }

  // Related posts
  const related = await db
    .select({
      id: blogPosts.id,
      slug: blogPosts.slug,
      title: blogPosts.title,
      excerpt: blogPosts.excerpt,
      coverImage: blogPosts.coverImage,
      category: blogPosts.category,
      publishedAt: blogPosts.publishedAt,
      authorName: users.name,
    })
    .from(blogPosts)
    .leftJoin(users, eq(blogPosts.authorId, users.id))
    .where(
      and(
        eq(blogPosts.status, "published"),
        ne(blogPosts.slug, slug),
        eq(blogPosts.category, post.category)
      )
    )
    .orderBy(desc(blogPosts.publishedAt))
    .limit(3);

  // Article JSON-LD
  const jsonLd = buildGuideArticleJsonLd({ ...post, slug });

  // The seeded guides belong to a placeholder account; show the editorial
  // byline instead of that account's name.
  const displayPost = { ...post, authorName: guideBylineName(post.authorName) };
  const displayRelated = related.map((item) => ({
    ...item,
    authorName: guideBylineName(item.authorName),
  }));

  return (
    <>
      <Header />
      <main id="main-content">
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: safeJsonLd(jsonLd) }}
        />
        <BlogPostDetail post={displayPost} related={displayRelated} />
      </main>
      <Footer />
    </>
  );
}
