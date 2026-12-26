# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Next.js Version Warning

This uses **Next.js 16.4.3** with breaking changes from earlier versions. Read `node_modules/next/dist/docs/` before writing code. Heed deprecation notices.

## Commands

```bash
npm run dev           # Start dev server (Turbopack)
npm run build         # Production build
npm run lint          # ESLint
npm run typecheck     # tsc --noEmit
npm run check:i18n    # Verify i18n key coverage across all 7 locales
npm test              # Vitest (unit tests)
npm run test:e2e      # Playwright (e2e tests)
npm run analyze       # Bundle analyzer

# Database
npm run db:generate   # Generate migration from schema.ts changes
npm run db:migrate    # Apply pending migrations
npm run db:studio     # Browse DB in browser
# db:push is prototyping only — NEVER run against production

# Run a single test
npx vitest run tests/unit/session.test.ts
npx playwright test tests/e2e/homepage.spec.ts
```

## Architecture

**Caribbean travel marketplace** — 7,100+ listings across 21 islands covering stays, tours, dining, excursions, events, transport, transfers, VIP, spas, and local guides.

### Stack
- Next.js 16 App Router + React 19, Tailwind v4, shadcn/ui
- Neon Postgres (serverless) + Drizzle ORM — schema in `drizzle/schema.ts`
- jose-based JWT auth (NOT next-auth) — `server/admin-auth.ts`
- Vercel deploy, Sentry, next-intl (7 locales), Mapbox GL JS
- Stripe Connect, Resend email, Twilio SMS, Vercel Blob storage

### Route Groups
- `app/(platform)/` — Traveler-facing: explore, islands, bookings, trips, profile
- `app/(marketing)/` — SEO pages: blog, guides, FAQ, about, for-businesses, things-to-do-in-[island]
- `app/admin/` — Admin dashboard
- `app/operator/` — Operator dashboard (business owners)
- `app/api/` — 90+ API routes

### Critical Shared Modules
- **Concierge provider** — `/api/chat` uses `ANTHROPIC_API_KEY` and the validated `ANTHROPIC_CONCIERGE_MODEL` setting (default `claude-sonnet-4-6`). The former hardcoded `claude-sonnet-4-20250514` returned a model-not-found error in September 2026. Check both credential validity and model availability when diagnosing a 503. Provider failures return `CONCIERGE_UNAVAILABLE` and the published support address; never expose raw provider errors or credentials to visitors. The provider loop has a shared 35-second deadline, and client history is kept within 40 messages / 24,000 characters.
- **`lib/env.ts`** — Zod-validated env vars. `DATABASE_URL` and `AUTH_SECRET` are required. Import `env` from here, not `process.env`.
- **`lib/logger.ts`** — Structured logging. In prod, warn/error go to the Vercel log and Sentry with personal details removed (`lib/error-report.ts`); console in dev. Sentry starts in `instrumentation.ts` / `instrumentation-client.ts`. Use `logger.{debug,info,warn,error}`.
- **`server/admin-auth.ts`** — `requireUser()`, `requireAdmin()`, `requireOperator()`, `assertListingOwnership()`, `createSessionToken()`, `verifySessionToken()`, `setSessionCookie()`, `clearSessionCookie()`.
- **`lib/rate-limit.ts`** — Token-bucket rate limiter. Already wired in `proxy.ts` for all `/api/*`. It is per server instance and only smooths bursts; it does not cap spend.
- **`server/usage-budget.ts`** — Durable daily budgets (Postgres, shared by every instance) for paid calls a visitor can trigger: concierge, AI search, text-to-speech, verification texts. Limits in `lib/usage-budget-policy.ts`. Any new public route that calls a paid provider must call `consumeUsageBudget()` first.
- **`server/ops-alert.ts`** — `sendOpsAlert({ key, title, lines, url?, dedupeHours? })`: alerts to the person who runs the site. Telegram when `OPS_TELEGRAM_BOT_TOKEN` + `OPS_TELEGRAM_CHAT_ID` are set, otherwise (or if Telegram refuses) the team inbox. Never throws; one alert per key per window via `usage_budget_counters` (feature `ops_alert`). Pass business names and counts only: no traveler data, contact details or account details. Payout profiles (manual PayPal/Wise/bank details) are never approved automatically; see "What runs without a person" in `docs/operator-onboarding.md`.
- **`lib/pricing.ts`** — Category-specific fee rates (traveler + operator). Each listing type has its own rates.
- **`lib/image-utils.ts`** — `getImageUrl()` routes external images through `/api/images/proxy`. Always use this for Google Places, Facebook CDN, and Yelp CDN URLs.

### Security Layer
`proxy.ts` is the Next.js middleware. It:
1. Applies security headers (CSP, HSTS, etc.) to every response
2. Rate-limits all `/api/*` requests
3. Blocks unauthorized access to `/api/admin/*` and `/api/operator/*` before routes run
4. Per-handler auth checks remain as defense-in-depth

### Database
- Schema: `drizzle/schema.ts` — 47 tables, 10 listing types, 3 user roles
- Migrations baseline was reset on 2026-04-15. See `drizzle/MIGRATIONS.md` for full context.
- All API routes create a fresh `drizzle(neon(DATABASE_URL))` per request (serverless pattern)
- Listing `typeData` is a flexible JSON column storing Google Place IDs, phone, website, hours, menus, and more

### Listing Types
`stay | tour | dining | event | transport | guide | excursion | transfer | vip | spa`

When adding a new type, update: schema enum, all UI type configs (listing-card, explore tabs, island page, detail page, search autocomplete, categories, image-fallback, OG route), pricing.ts, AI tool enums in chat/smart-search/trips, operator new listing form, admin pages.

### Image Pipeline
- Google Places photos are proxied through `/api/images/proxy` which appends the API key server-side
- Photo references expire ~30 days; `/api/cron/refresh-photos` runs weekly to refresh them
- `components/shared/image-fallback.tsx` shows a gradient placeholder when images fail to load
- Enrichment scripts in `scripts/` for batch photo/price/menu/description discovery

### i18n
7 locales: `en`, `es`, `fr`, `pt`, `nl`, `de`, `ar` (with RTL). Message files in `messages/`. Config in `i18n/config.ts`. Run `npm run check:i18n` to verify key coverage.

**As of 2026-09-02 no component consumes the messages** (zero `useTranslations` callers). The next-intl request config was removed from `next.config.ts` because its `cookies()`/`headers()` read made every page dynamic; `<html lang/dir>` is now set client-side by `components/layout/locale-html-attrs.tsx` from the `locale` cookie. If you wire real translations back in, do NOT reintroduce a server-side cookie read in the root layout — put the locale in the URL instead, or the whole site loses CDN caching again.

### Rendering & caching
- The homepage uses ISR with `revalidate = 300` for the Book now section. It shows up to four paid listings with availability in the next 30 local days. Listing edits also invalidate the homepage. Public destination and listing pages (`/[island]`, `/[island]/[slug]`, `/islands`, guides, blog, best-*/things-to-do-*) use **ISR with `revalidate = 3600`**. Verify the CDN cache with `curl -sI https://vakaygo.com/grenada | grep -i x-vercel-cache`.
- Nothing per-user may be rendered on the server in those routes — auth/saved/currency all hydrate client-side via `/api/*`. A `cookies()`/`headers()`/`searchParams` read in a server component silently flips the route back to dynamic (`no-store`).
- Operator/admin edits that must show immediately should call `revalidatePath("/<island>/<slug>")`.
- Listing images render through `next/image` via `components/shared/image-fallback.tsx` (Blob/Unsplash/Google hosts only; other hosts fall back to `<img>`). Add any new image host to BOTH `next.config.ts` remotePatterns and `OPTIMIZABLE_HOSTS` there.
- Search (`GET /api/listings?q=`) goes through `lib/search-terms.ts`: stemmed AND-terms across title/headline/description/cuisine/typeData.
- **`/explore` has two entry points.** Clean island/type landings are rewritten to `/explore/f/[[...facet]]` (ISR, 1h); narrower queries use the dynamic `page.tsx` route. Both server-render the first 24 cards through `server/listings-search.ts#getExploreData`, which does not cache booking eligibility across requests. Filters are shared by the pages, `/api/listings` and `/api/listings/count` through `lib/listing-filters.ts`. Clean landings with a confirmed zero count get `noindex, follow`; populated landings stay indexable, and a failed data load must not be mistaken for an empty category. Narrower queries remain `noindex` with a canonical back to their island/type landing. Destination-wide (`?island=X`), stay and dining grids are also `noindex, follow` and left out of the sitemap: `/X`, `/best-hotels-X` and `/best-restaurants-X` own those searches (`exploreFacetOwnedByHub` in `lib/listing-filters.ts`).

## Build Gotchas

- **Several statically prerendered pages (e.g. `/islands`) query the DB at build time**, so `npm run build` needs a real `DATABASE_URL`. `app/sitemap.ts` alone degrades to static routes when it is unset. For local builds use the Neon `vercel-preview` branch (`br-broad-lake-am17nibq`) — the same copy-on-write branch Vercel previews use. The old `ci-test` branch is archived. CI builds against its own throwaway Postgres service.
- **mapbox-gl is ~1.73 MB.** It's lazy-loaded only on `/explore`, `/map`, and listing detail pages; listing maps wait until they approach the viewport. Never import map components into homepage/landing — it regresses LCP.
- **CSP uses `unsafe-inline` in production** because nonce-based CSP forces all pages into dynamic rendering (kills CDN caching for 7k+ listings). `unsafe-eval` is development-only. SRI remains disabled because Vercel compression changed bundle bytes and broke hydration.
- **Don't reintroduce:** `next-auth`, `@auth/drizzle-adapter`, `superjson`, `leaflet`, `react-leaflet` — all removed as dead deps.

## Cron Jobs (vercel.json)

| Cron | Schedule | Purpose |
|------|----------|---------|
| ical-sync | Daily 6am UTC | Sync listings with iCal import URLs |
| payouts | Mondays 8am UTC | Process operator payouts |
| escrow-release | Every 6h | Release escrow for completed bookings |
| refresh-photos | Sundays 3am UTC | Refresh expired Google Places photo refs |
| enrich-listings | Wednesdays 4am UTC | Pull Google Places data for listings missing info |
| check-closures | Daily 4:20am UTC | Ask Google whether unclaimed listings are still open; hide permanent closures (stays in the free monthly lookups) |
| add-listings | Daily 4:40am UTC | Add up to 24 open, well-rated businesses from `listing_import_candidates`, at most 700 a month so Google stays free. Off switch: flag `daily_listing_import_enabled` |
| abandoned-bookings | Every 2h | Unpaid card bookings: one recovery email at 2h, cancelled at 48h (or start date) — `lib/abandoned-bookings.ts` |
| weekly-report | Mondays 8am UTC | Send operator weekly reports |
| price-alerts | Daily 9am UTC | Notify travelers of price drops |
| tax-documents | Jan 15 8am UTC | Generate annual tax documents |
| onboarding-nudges | Every 4h (:15) | Claimed businesses stalled before activation: one next-step email, first after 48h then weekly, max 3 per step, recipient business hours on working days; flag `operator_setup_page_mail_enabled` swaps in the email that lists everything left on the setup page; weekly team reminder for payout profiles/listings waiting on review — `lib/onboarding-nudges.ts`, kill switch flag `operator_onboarding_nudges_enabled` |
| privacy-retention | Daily 4:27am UTC | Shortens visitor addresses on listing views older than 30 days to their network and deletes usage-budget counters older than 35 days — `server/privacy-retention.ts`; `?dryRun=1` counts only |
| complete-past-trips | Every 6h (:40) | Completes confirmed, paid trips 48 h after they end (no cancellation pending, no open dispute) so escrow release, payouts and reviews proceed. Counts only until flag `booking_auto_complete_enabled` is on; `?dryRun=1` — `lib/trip-completion.ts` |
| inquiry-automation | Every 30 min (:10, :40) | Traveler inquiries on unclaimed listings: sends queued business texts in local daytime (flag `inquiry_sms_enabled`, 25/day budget), retries answer emails, and emails a traveler once after 48h without an answer with up to 3 alternatives (flag `inquiry_followup_enabled`). `?dryRun=1` counts only — `server/inquiry-sms.ts`, `server/inquiry-followup.ts`, `docs/outreach-campaign.md` |
| onboarding-readiness | Every 10 min | Refreshes Stripe Connect readiness; must run more often than the 15-minute readiness TTL (`PROVIDER_READINESS_TTL_MS`) |
| ops-alerts | Every 10 min | Phone alerts for what is stuck waiting on a person: invitations not sending for an hour (with the provider's reason), and payout profiles, operator listings, claims, disputes, reports or identity checks waiting more than a day. Repeats daily; reads only, approves nothing. `?dryRun=1`; off switch flag `ops_alerts_enabled` — `lib/ops-stalls.ts`, `server/ops-stalls.ts` |

## Data Enrichment Scripts

Reusable scripts in `scripts/` for batch data operations:
- `discover-photos.ts` — Multi-source photo discovery (Google, website, Facebook, Yelp)
- `discover-prices.ts` — Price scraping from business websites
- `discover-menus.ts` — 7-strategy menu finder (link crawling, PDF detection, JSON-LD, Google search, text parsing)
- `enrich-descriptions.ts` — Description enrichment from Google editorial summaries + website meta
- `enrich-from-google.ts` — Deep Google Places pull (price_level, phones, websites, hours, serves_*)
- `audit-photos.ts` — Verify photo/business name match, find dead URLs
- `refresh-photos.ts` — Refresh expired Google Places photo references
- `find-missing-websites.ts` — Discover websites via Google Places API

All scripts accept `--limit`, `--type`, `--dry-run`, `--concurrency` flags. Run with: `DATABASE_URL=... npx tsx scripts/<name>.ts`
