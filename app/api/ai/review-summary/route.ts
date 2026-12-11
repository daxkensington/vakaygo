import { NextResponse } from "next/server";
import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { reviews, listings, users } from "@/drizzle/schema";
import { eq, and, desc } from "drizzle-orm";
import { requireUser } from "@/server/admin-auth";
import { isListingId } from "@/lib/listing-interest";
import { budgetCaller, budgetRefusal, consumeUsageBudget } from "@/server/usage-budget";

import { logger } from "@/lib/logger";
// In-memory cache for review summaries
const summaryCache = new Map<
  string,
  { summary: string; reviewCount: number; timestamp: number }
>();
const CACHE_TTL = 1000 * 60 * 60; // 1 hour
const MAX_REVIEWS_FOR_PROMPT = 40;
const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash";

export async function POST(request: Request) {
  try {
    // Require a session — paid LLM call, and this endpoint has no anonymous
    // use case (no public caller).
    const auth = await requireUser();
    if (!auth.ok) return auth.error;

    const body = await request.json().catch(() => null);
    const listingId = body?.listingId;

    if (!isListingId(listingId)) {
      return NextResponse.json(
        { error: "A valid listingId is required" },
        { status: 400 }
      );
    }

    const db = drizzle(neon(process.env.DATABASE_URL!));

    // Fetch published reviews for this listing (bounded to keep prompt size capped)
    const reviewResults = await db
      .select({
        rating: reviews.rating,
        title: reviews.title,
        comment: reviews.comment,
        travelerName: users.name,
      })
      .from(reviews)
      .innerJoin(users, eq(reviews.travelerId, users.id))
      .where(
        and(eq(reviews.listingId, listingId), eq(reviews.isPublished, true))
      )
      .orderBy(desc(reviews.createdAt))
      .limit(MAX_REVIEWS_FOR_PROMPT);

    if (reviewResults.length < 3) {
      return NextResponse.json(
        { error: "Not enough reviews for a summary" },
        { status: 400 }
      );
    }

    // Check cache — return if review count hasn't changed
    const cached = summaryCache.get(listingId);
    if (
      cached &&
      cached.reviewCount === reviewResults.length &&
      Date.now() - cached.timestamp < CACHE_TTL
    ) {
      return NextResponse.json({ summary: cached.summary, cached: true });
    }

    if (!process.env.GEMINI_API_KEY) {
      return NextResponse.json({ error: "AI summary unavailable" }, { status: 503 });
    }

    const budget = await consumeUsageBudget("ai_analysis", budgetCaller(request, auth.userId));
    if (!budget.allowed) return budgetRefusal("ai_analysis", budget);

    // Get listing info for context
    const [listing] = await db
      .select({ title: listings.title, type: listings.type })
      .from(listings)
      .where(eq(listings.id, listingId))
      .limit(1);

    const reviewsText = [...reviewResults]
      .reverse()
      .map(
        (r) =>
          `${(r.travelerName || "Traveler").slice(0, 60)} (${r.rating}/5): ${r.title ? r.title.slice(0, 120) + " - " : ""}${(r.comment || "No comment").slice(0, 500)}`
      )
      .join("\n");

    const prompt = `Summarize these customer reviews for a ${listing?.type || "travel"} listing called '${(listing?.title || "this listing").slice(0, 120)}' in 2-3 sentences. Highlight the most common praise and any noted concerns. Be balanced and helpful.\n\nReviews:\n${reviewsText}`;

    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(GEMINI_MODEL)}:generateContent?key=${process.env.GEMINI_API_KEY}`,
      {
        signal: AbortSignal.timeout(20_000),
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
        }),
      }
    );

    if (!res.ok) {
      const err = await res.text();
      logger.error("Gemini error", err);
      return NextResponse.json(
        { error: "AI summary generation failed" },
        { status: 502 }
      );
    }

    const data = await res.json();
    const summary =
      data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || "";

    if (!summary) {
      return NextResponse.json(
        { error: "Empty summary returned" },
        { status: 502 }
      );
    }

    // Cache the result
    summaryCache.set(listingId, {
      summary,
      reviewCount: reviewResults.length,
      timestamp: Date.now(),
    });

    return NextResponse.json({ summary, cached: false });
  } catch (error) {
    logger.error("Review summary error", error);
    return NextResponse.json(
      { error: "Failed to generate review summary" },
      { status: 500 }
    );
  }
}
