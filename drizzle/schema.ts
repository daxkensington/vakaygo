import {
  pgTable,
  pgEnum,
  text,
  varchar,
  integer,
  serial,
  boolean,
  timestamp,
  decimal,
  doublePrecision,
  date,
  json,
  uuid,
  index,
  uniqueIndex,
  primaryKey,
  check,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

// Directory interest is independent of bookings and customer contact sharing.
export const listingInterest = pgTable("listing_interest", {
  listingId: uuid("listing_id").notNull().references(() => listings.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  active: boolean("active").notNull().default(true),
  noticeVersion: varchar("notice_version", { length: 32 }).notNull().default("2026-09-06"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [primaryKey({ columns: [t.listingId, t.userId] }),
  index("listing_interest_user_updated_idx").on(t.userId, t.updatedAt),
  index("listing_interest_active_listing_idx").on(t.listingId).where(sql`${t.active}=true`)]);

export const listingInquiries = pgTable("listing_inquiries", {
  id: uuid("id").primaryKey().defaultRandom(),
  listingId: uuid("listing_id").notNull().references(() => listings.id, { onDelete: "cascade" }),
  travelerEmail: varchar("traveler_email", { length: 254 }).notNull(),
  startDate: date("start_date"),
  endDate: date("end_date"),
  partySize: integer("party_size").notNull().default(1),
  message: text("message").notNull().default(""),
  status: varchar("status", { length: 16 }).notNull().default("new"),
  teamNotifiedAt: timestamp("team_notified_at", { withTimezone: true }),
  travelerNotifiedAt: timestamp("traveler_notified_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  // Inquiry automation (migration 0026). Only the hash of the answer link's token is stored.
  answerTokenHash: varchar("answer_token_hash", { length: 64 }),
  businessAnswer: varchar("business_answer", { length: 16 }),
  businessAnswerDetails: text("business_answer_details").notNull().default(""),
  businessAnswerContact: varchar("business_answer_contact", { length: 160 }).notNull().default(""),
  businessAnsweredAt: timestamp("business_answered_at", { withTimezone: true }),
  travelerAnswerNotifiedAt: timestamp("traveler_answer_notified_at", { withTimezone: true }),
  businessNoticeChannel: varchar("business_notice_channel", { length: 16 }),
  businessNoticeStatus: varchar("business_notice_status", { length: 48 }),
  businessNoticeAt: timestamp("business_notice_at", { withTimezone: true }),
  travelerFollowupAt: timestamp("traveler_followup_at", { withTimezone: true }),
  travelerEmailDeliveryV2: boolean("traveler_email_delivery_v2").notNull().default(false),
}, t => [
  index("listing_inquiries_listing_created_idx").on(t.listingId, t.createdAt),
  index("listing_inquiries_email_created_idx").on(t.travelerEmail, t.createdAt),
  index("listing_inquiries_status_created_idx").on(t.status, t.createdAt),
  uniqueIndex("listing_inquiries_answer_token_idx").on(t.answerTokenHash).where(sql`${t.answerTokenHash} IS NOT NULL`),
  index("listing_inquiries_notice_status_idx").on(t.businessNoticeStatus, t.createdAt).where(sql`${t.businessNoticeStatus} IS NOT NULL`),
  check("listing_inquiries_dates_check", sql`${t.endDate} IS NULL OR ${t.startDate} IS NULL OR ${t.endDate} >= ${t.startDate}`),
  check("listing_inquiries_party_size_check", sql`${t.partySize} BETWEEN 1 AND 100`),
  check("listing_inquiries_message_check", sql`length(${t.message}) <= 2000`),
  check("listing_inquiries_status_check", sql`${t.status} IN ('new','reviewing','closed')`),
  check("listing_inquiries_answer_token_check", sql`${t.answerTokenHash} IS NULL OR ${t.answerTokenHash} ~ '^[0-9a-f]{64}$'`),
  check("listing_inquiries_business_answer_check", sql`${t.businessAnswer} IS NULL OR ${t.businessAnswer} IN ('available','unavailable')`),
  check("listing_inquiries_answer_time_check", sql`(${t.businessAnswer} IS NULL) = (${t.businessAnsweredAt} IS NULL)`),
  check("listing_inquiries_answer_details_check", sql`length(${t.businessAnswerDetails}) <= 600`),
  check("listing_inquiries_notice_channel_check", sql`${t.businessNoticeChannel} IS NULL OR ${t.businessNoticeChannel} IN ('sms','email')`),
]);

export const inquiryEmailDeliveries = pgTable("inquiry_email_deliveries", {
  inquiryId: uuid("inquiry_id").notNull().references(() => listingInquiries.id, { onDelete: "cascade" }),
  kind: varchar("kind", { length: 8 }).notNull(),
  firstAttemptAt: timestamp("first_attempt_at", { withTimezone: true }).notNull().defaultNow(),
  leaseId: uuid("lease_id").notNull(),
  leaseUntil: timestamp("lease_until", { withTimezone: true }).notNull(),
  payloadSha256: varchar("payload_sha256", { length: 64 }),
  providerEmailId: varchar("provider_email_id", { length: 100 }),
  acceptedAt: timestamp("accepted_at", { withTimezone: true }),
  reviewReason: varchar("review_reason", { length: 24 }),
}, t => [
  primaryKey({ columns: [t.inquiryId, t.kind] }),
  check("inquiry_email_delivery_kind", sql`${t.kind} IN ('answer','followup')`),
  check("inquiry_email_payload_hash", sql`${t.payloadSha256} IS NULL OR ${t.payloadSha256} ~ '^[0-9a-f]{64}$'`),
  check("inquiry_email_acceptance", sql`(${t.providerEmailId} IS NULL) = (${t.acceptedAt} IS NULL)`),
  check("inquiry_email_review_reason", sql`${t.reviewReason} IS NULL OR ${t.reviewReason} IN ('payload_changed','provider_conflict')`),
]);

/** Business phone numbers considered for an inquiry text: 30-day spacing and opt-outs (migration 0026). */
export const inquirySmsRecipients = pgTable("inquiry_sms_recipients", {
  phone: varchar("phone", { length: 15 }).primaryKey(),
  lastInquiryId: uuid("last_inquiry_id").references(() => listingInquiries.id, { onDelete: "set null" }),
  reservedAt: timestamp("reserved_at", { withTimezone: true }),
  lastSentAt: timestamp("last_sent_at", { withTimezone: true }),
  sentCount: integer("sent_count").notNull().default(0),
  suppressedAt: timestamp("suppressed_at", { withTimezone: true }),
  suppressionReason: varchar("suppression_reason", { length: 48 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [
  check("inquiry_sms_recipients_phone_check", sql`${t.phone} ~ '^[1-9][0-9]{7,14}$'`),
  check("inquiry_sms_recipients_count_check", sql`${t.sentCount} >= 0`),
]);

export const businessOutreach = pgTable("business_outreach", {
  listingId: uuid("listing_id").primaryKey().references(() => listings.id, { onDelete: "cascade" }),
  status: varchar("status", { length: 24 }).notNull().default("new"),
  notes: text("notes").notNull().default(""),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  contactedAt: timestamp("contacted_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [check("business_outreach_status_check", sql`${t.status} IN ('new','reviewing','contacted','do_not_contact')`),
  check("business_outreach_notes_check", sql`length(${t.notes})<=4000`)]);

export const outreachCampaignControl = pgTable("outreach_campaign_control", {
  id: boolean("id").primaryKey().default(true),
  enabled: boolean("enabled").notNull().default(false),
  provider: varchar("provider", { length: 32 }).notNull().default("resend"),
  stage: integer("stage").notNull().default(0),
  stageStartedAt: timestamp("stage_started_at", { withTimezone: true }).notNull().defaultNow(),
  version: integer("version").notNull().default(0),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  pauseReason: text("pause_reason").notNull().default("Awaiting verified sender, tracking and recipient permission"),
  healthCheckedAt: timestamp("health_checked_at", { withTimezone: true }),
  healthReady: boolean("health_ready").notNull().default(false),
  healthReason: text("health_reason").notNull().default("not_checked"),
  // Delivery holds count bounces/failures after the last recorded review.
  holdsReviewedAt: timestamp("holds_reviewed_at", { withTimezone: true }),
  holdsReviewedBy: uuid("holds_reviewed_by").references(() => users.id, { onDelete: "set null" }),
  holdsReviewNote: text("holds_review_note"),
}, t => [check("outreach_campaign_singleton", sql`${t.id}=true`),
  check("outreach_campaign_stage", sql`${t.stage} BETWEEN 0 AND 4`),
  check("outreach_campaign_provider", sql`${t.provider} IN ('resend','sendcorex','mailforge','infraforge')`)]);

export const outreachRecipientConsents = pgTable("outreach_recipient_consents", {
  id: uuid("id").primaryKey().defaultRandom(),
  listingId: uuid("listing_id").notNull().references(() => listings.id, { onDelete: "cascade" }),
  recipientEmail: varchar("recipient_email", { length: 254 }).notNull(),
  provider: varchar("provider", { length: 32 }).notNull().default("resend"),
  permissionKind: varchar("permission_kind", { length: 32 }).notNull().default("explicit_opt_in"),
  recipientCountry: varchar("recipient_country", { length: 2 }),
  policyReference: text("policy_reference"),
  evidence: text("evidence").notNull(),
  grantedBy: uuid("granted_by").references(() => users.id, { onDelete: "set null" }),
  grantedAt: timestamp("granted_at", { withTimezone: true }).notNull().defaultNow(),
  revokedBy: uuid("revoked_by").references(() => users.id, { onDelete: "set null" }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  revocationReason: text("revocation_reason"),
}, t => [uniqueIndex("outreach_recipient_consent_active_unique").on(t.listingId, t.recipientEmail, t.provider).where(sql`${t.revokedAt} IS NULL`),
  check("outreach_permission_kind", sql`${t.permissionKind} IN ('explicit_opt_in','business_outreach_permission')`)]);

export const outreachClaimAttributions = pgTable("outreach_claim_attributions", {
  attemptId: uuid("attempt_id").primaryKey().references(() => outreachEmailAttempts.id, { onDelete: "cascade" }),
  listingId: uuid("listing_id").notNull().references(() => listings.id, { onDelete: "cascade" }),
  firstVisitedAt: timestamp("first_visited_at", { withTimezone: true }).notNull().defaultNow(),
  lastVisitedAt: timestamp("last_visited_at", { withTimezone: true }).notNull().defaultNow(),
  claimId: uuid("claim_id").references(() => listingClaims.id, { onDelete: "set null" }),
  claimedAt: timestamp("claimed_at", { withTimezone: true }),
  operatorId: uuid("operator_id").references(() => users.id, { onDelete: "set null" }),
});

// Campaign delivery evidence is independent of booking/payment state.
export const outreachEmailAttempts = pgTable("outreach_email_attempts", {
  id: uuid("id").primaryKey().defaultRandom(),
  listingId: uuid("listing_id").references(() => listings.id, { onDelete: "set null" }),
  recipient: varchar("recipient", { length: 254 }).notNull(),
  campaignKey: varchar("campaign_key", { length: 96 }).notNull(),
  idempotencyKey: varchar("idempotency_key", { length: 128 }).notNull(),
  provider: varchar("provider", { length: 32 }).notNull().default("resend"),
  state: varchar("state", { length: 16 }).notNull().default("reserved"),
  providerEmailId: varchar("provider_email_id", { length: 128 }),
  reservedAt: timestamp("reserved_at", { withTimezone: true }).notNull().defaultNow(),
  acceptedAt: timestamp("accepted_at", { withTimezone: true }),
  failedAt: timestamp("failed_at", { withTimezone: true }),
  errorCode: varchar("error_code", { length: 64 }),
  lastEvent: varchar("last_event", { length: 64 }),
  lastEventAt: timestamp("last_event_at", { withTimezone: true }),
  sentAt: timestamp("sent_at", { withTimezone: true }),
  deliveredAt: timestamp("delivered_at", { withTimezone: true }),
  bouncedAt: timestamp("bounced_at", { withTimezone: true }),
  complainedAt: timestamp("complained_at", { withTimezone: true }),
  suppressedAt: timestamp("suppressed_at", { withTimezone: true }),
  openedAt: timestamp("opened_at", { withTimezone: true }),
  clickedAt: timestamp("clicked_at", { withTimezone: true }),
  lastPolledAt: timestamp("last_polled_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [
  uniqueIndex("outreach_attempt_listing_campaign_key").on(t.listingId, t.campaignKey),
  uniqueIndex("outreach_attempt_recipient_campaign_key").on(t.recipient, t.campaignKey),
  uniqueIndex("outreach_attempt_idempotency_key").on(t.idempotencyKey),
  uniqueIndex("outreach_attempt_provider_email_key").on(t.provider, t.providerEmailId),
  index("outreach_attempt_reserved_idx").on(t.reservedAt),
  check("outreach_attempt_recipient_check", sql`${t.recipient}=lower(trim(${t.recipient})) AND length(${t.recipient}) BETWEEN 6 AND 254`),
  check("outreach_attempt_provider_check", sql`${t.provider} ~ '^[a-z][a-z0-9_-]{0,31}$'`),
  check("outreach_attempt_state_check", sql`${t.state} IN ('reserved','accepted','failed','uncertain')`),
  check("outreach_attempt_accepted_check", sql`${t.state}<>'accepted' OR (${t.providerEmailId} IS NOT NULL AND ${t.acceptedAt} IS NOT NULL)`),
]);

export const outreachEmailEvents = pgTable("outreach_email_events", {
  provider: varchar("provider", { length: 32 }).notNull(),
  providerEventId: varchar("provider_event_id", { length: 256 }).notNull(),
  providerEmailId: varchar("provider_email_id", { length: 128 }).notNull(),
  eventType: varchar("event_type", { length: 64 }).notNull(),
  occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
  recipientHash: varchar("recipient_hash", { length: 64 }).notNull(),
  evidenceSource: varchar("evidence_source", { length: 24 }).notNull().default("webhook"),
  bounceType: varchar("bounce_type", { length: 24 }),
  attemptId: uuid("attempt_id").references(() => outreachEmailAttempts.id, { onDelete: "set null" }),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [
  primaryKey({ columns: [t.provider, t.providerEventId] }),
  index("outreach_event_provider_email_idx").on(t.provider, t.providerEmailId),
  check("outreach_event_recipient_hash_check", sql`${t.recipientHash} ~ '^[0-9a-f]{64}$'`),
  check("outreach_event_evidence_source_check", sql`${t.evidenceSource} IN ('webhook','provider_poll')`),
]);

// Suppression is recipient-wide, including when a sending provider changes.
export const outreachEmailSuppressions = pgTable("outreach_email_suppressions", {
  recipient: varchar("recipient", { length: 254 }).primaryKey(),
  reason: varchar("reason", { length: 24 }).notNull(),
  provider: varchar("provider", { length: 32 }),
  sourceEventId: varchar("source_event_id", { length: 256 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [
  check("outreach_suppression_recipient_check", sql`${t.recipient}=lower(trim(${t.recipient})) AND length(${t.recipient}) BETWEEN 6 AND 254`),
  check("outreach_suppression_reason_check", sql`${t.reason} IN ('bounce','complaint','provider_suppressed','unsubscribe','manual')`),
]);

// ─── ENUMS ──────────────────────────────────────────────────────
export const userRoleEnum = pgEnum("user_role", [
  "traveler",
  "operator",
  "admin",
]);

export const listingTypeEnum = pgEnum("listing_type", [
  "stay",
  "tour",
  "dining",
  "event",
  "transport",
  "guide",
  "excursion",
  "transfer",
  "vip",
  "spa",
]);

export const bookingStatusEnum = pgEnum("booking_status", [
  "requested",
  "pending",
  "confirmed",
  "cancelled",
  "completed",
  "refunded",
  "no_show",
]);

export const payoutStatusEnum = pgEnum("payout_status", [
  "pending",
  "processing",
  "completed",
  "failed",
]);

export const listingStatusEnum = pgEnum("listing_status", [
  "draft",
  "pending_review",
  "active",
  "paused",
  "rejected",
]);

// ─── ISLANDS / DESTINATIONS ─────────────────────────────────────
export const islands = pgTable("islands", {
  id: serial("id").primaryKey(),
  slug: varchar("slug", { length: 128 }).notNull().unique(),
  name: varchar("name", { length: 256 }).notNull(),
  country: varchar("country", { length: 128 }).notNull(),
  region: varchar("region", { length: 128 }).default("Caribbean"),
  description: text("description"),
  heroImage: text("hero_image"),
  latitude: decimal("latitude", { precision: 10, scale: 7 }),
  longitude: decimal("longitude", { precision: 10, scale: 7 }),
  timezone: varchar("timezone", { length: 64 }),
  currency: varchar("currency", { length: 8 }).default("XCD"),
  isActive: boolean("is_active").default(false).notNull(),
  sortOrder: integer("sort_order").default(0),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// ─── USERS ──────────────────────────────────────────────────────
export const users = pgTable(
  "users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    email: varchar("email", { length: 320 }).notNull().unique(),
    name: varchar("name", { length: 256 }),
    phone: varchar("phone", { length: 20 }),
    avatarUrl: text("avatar_url"),
    role: userRoleEnum("role").default("traveler").notNull(),
    passwordHash: text("password_hash"),
    emailVerified: boolean("email_verified").default(false),
    sessionVersion: integer("session_version").notNull().default(0),
    emailVerificationToken: varchar("email_verification_token", { length: 128 }),
    emailVerificationExpires: timestamp("email_verification_expires"),
    // Passwordless sign-in (magic link) — single-use, short-lived
    magicLinkToken: varchar("magic_link_token", { length: 128 }),
    magicLinkExpires: timestamp("magic_link_expires"),
    businessName: varchar("business_name", { length: 256 }),
    businessDescription: text("business_description"),
    businessPhone: varchar("business_phone", { length: 20 }),
    businessLogo: text("business_logo"),
    islandId: integer("island_id").references(() => islands.id),
    digipayMerchantId: varchar("digipay_merchant_id", { length: 128 }),
    onboardingComplete: boolean("onboarding_complete").default(false),
    isSuperhost: boolean("is_superhost").default(false),
    superhostSince: timestamp("superhost_since"),
    loyaltyPoints: integer("loyalty_points").default(0),
    loyaltyTier: varchar("loyalty_tier", { length: 16 }).default("explorer"), // explorer, adventurer, voyager, captain
    referralCode: varchar("referral_code", { length: 16 }),
    referredBy: uuid("referred_by"),
    // 2FA / Trust & Safety
    totpSecret: varchar("totp_secret", { length: 256 }),
    totpEnabled: boolean("totp_enabled").default(false),
    phoneVerified: boolean("phone_verified").default(false),
    idVerified: boolean("id_verified").default(false),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (t) => [
    index("users_email_idx").on(t.email),
    index("users_role_idx").on(t.role),
    index("users_magic_link_token_idx").on(t.magicLinkToken),
  ]
);

// ─── AUTH ACCOUNTS (NextAuth adapter) ───────────────────────────
export const userPhoneChallenges = pgTable("user_phone_challenges", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  challengeId: uuid("challenge_id").notNull(),
  phone: varchar("phone", { length: 20 }).notNull(),
  codeHash: varchar("code_hash", { length: 64 }),
  sessionVersion: integer("session_version").notNull(),
  profilePhoneSnapshot: varchar("profile_phone_snapshot", { length: 20 }),
  state: varchar("state", { length: 16 }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  attempts: integer("attempts").default(0).notNull(),
  nextSendAt: timestamp("next_send_at", { withTimezone: true }).notNull(),
  sendWindowStartedAt: timestamp("send_window_started_at", { withTimezone: true }).notNull(),
  sendCount: integer("send_count").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, () => [
  check("user_phone_challenges_state_check", sql.raw("state IN ('sending','pending','failed','consumed','locked','expired','invalidated')")),
  check("user_phone_challenges_attempts_check", sql.raw("attempts BETWEEN 0 AND 5")),
  check("user_phone_challenges_send_count_check", sql.raw("send_count BETWEEN 1 AND 5")),
  check("user_phone_challenges_phone_check", sql.raw("phone ~ '^\\+[1-9][0-9]{7,14}$'")),
]);

export const accounts = pgTable("accounts", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  type: varchar("type", { length: 64 }).notNull(),
  provider: varchar("provider", { length: 64 }).notNull(),
  providerAccountId: varchar("provider_account_id", { length: 256 }).notNull(),
  refreshToken: text("refresh_token"),
  accessToken: text("access_token"),
  expiresAt: integer("expires_at"),
  tokenType: varchar("token_type", { length: 64 }),
  scope: text("scope"),
  idToken: text("id_token"),
});

export const sessions = pgTable("sessions", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  sessionToken: varchar("session_token", { length: 512 }).notNull().unique(),
  expires: timestamp("expires").notNull(),
});

// ─── CATEGORIES & TAGS ──────────────────────────────────────────
export const categories = pgTable("categories", {
  id: serial("id").primaryKey(),
  slug: varchar("slug", { length: 128 }).notNull().unique(),
  name: varchar("name", { length: 256 }).notNull(),
  listingType: listingTypeEnum("listing_type").notNull(),
  icon: varchar("icon", { length: 64 }),
  sortOrder: integer("sort_order").default(0),
});

export const tags = pgTable("tags", {
  id: serial("id").primaryKey(),
  slug: varchar("slug", { length: 128 }).notNull().unique(),
  name: varchar("name", { length: 128 }).notNull(),
  group: varchar("group", { length: 64 }),
});

// ─── LISTINGS ───────────────────────────────────────────────────
export const listings = pgTable(
  "listings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    operatorId: uuid("operator_id")
      .notNull()
      .references(() => users.id),
    islandId: integer("island_id")
      .notNull()
      .references(() => islands.id),
    categoryId: integer("category_id").references(() => categories.id),
    type: listingTypeEnum("type").notNull(),
    status: listingStatusEnum("status").default("draft").notNull(),
    title: varchar("title", { length: 256 }).notNull(),
    slug: varchar("slug", { length: 300 }).notNull(),
    headline: varchar("headline", { length: 512 }),
    description: text("description"),
    address: text("address"),
    latitude: decimal("latitude", { precision: 10, scale: 7 }),
    longitude: decimal("longitude", { precision: 10, scale: 7 }),
    parish: varchar("parish", { length: 128 }),
    priceAmount: decimal("price_amount", { precision: 10, scale: 2 }),
    priceCurrency: varchar("price_currency", { length: 8 }).default("USD"),
    priceUnit: varchar("price_unit", { length: 32 }),
    priceVersion: uuid("price_version").defaultRandom().notNull(),
    priceFrom: boolean("price_from").default(false),
    // Type-specific data stored as JSON
    typeData: json("type_data").$type<Record<string, unknown>>(),
    // Cancellation policy: flexible, moderate, strict, non_refundable
    cancellationPolicy: varchar("cancellation_policy", { length: 32 }).default("moderate"),
    // Booking rules
    minStay: integer("min_stay"),
    maxStay: integer("max_stay"),
    advanceNotice: integer("advance_notice"),
    maxGuests: integer("max_guests"),
    avgRating: decimal("avg_rating", { precision: 3, scale: 2 }).default(
      "0.00"
    ),
    reviewCount: integer("review_count").default(0),
    isFeatured: boolean("is_featured").default(false),
    isInstantBook: boolean("is_instant_book").default(false),
    metaTitle: varchar("meta_title", { length: 256 }),
    metaDescription: varchar("meta_description", { length: 512 }),
    // Video & meeting point
    videoUrl: text("video_url"),
    meetingPointLat: decimal("meeting_point_lat", { precision: 10, scale: 7 }),
    meetingPointLng: decimal("meeting_point_lng", { precision: 10, scale: 7 }),
    meetingPointNote: varchar("meeting_point_note", { length: 512 }),
    // Dining-specific
    cuisineType: varchar("cuisine_type", { length: 64 }),
    operatingHours: json("operating_hours").$type<Record<string, { open: string; close: string }>>(),
    // iCal sync
    icalToken: varchar("ical_token", { length: 128 }),
    icalImportUrl: text("ical_import_url"),
    icalLastSync: timestamp("ical_last_sync"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (t) => [
    index("listings_operator_idx").on(t.operatorId),
    index("listings_island_idx").on(t.islandId),
    index("listings_type_idx").on(t.type),
    index("listings_status_idx").on(t.status),
    uniqueIndex("listings_slug_island_idx").on(t.slug, t.islandId),
  ]
);

// ─── LISTING IMPORT QUEUE ───────────────────────────────────────
// Businesses found on Google that are not listed yet. A daily job adds a few at
// a time so the lookups stay inside Google's free monthly allowance. Only the
// place ID and our own choices are kept here; details are read when it is added.
export const listingImportCandidates = pgTable("listing_import_candidates", {
  placeId: varchar("place_id", { length: 256 }).primaryKey(),
  islandId: integer("island_id").notNull().references(() => islands.id),
  type: listingTypeEnum("type").notNull(),
  position: integer("position").notNull(),
  status: varchar("status", { length: 16 }).notNull().default("waiting"),
  skipReason: varchar("skip_reason", { length: 32 }),
  listingId: uuid("listing_id").references(() => listings.id, { onDelete: "set null" }),
  attemptedAt: timestamp("attempted_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("listing_import_candidates_queue_idx").on(t.status, t.position)]);

// ─── LISTING TAGS (many-to-many) ────────────────────────────────
export const listingTags = pgTable(
  "listing_tags",
  {
    listingId: uuid("listing_id")
      .notNull()
      .references(() => listings.id, { onDelete: "cascade" }),
    tagId: integer("tag_id")
      .notNull()
      .references(() => tags.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.listingId, t.tagId] }),
    index("listing_tags_listing_idx").on(t.listingId),
  ]
);

// ─── MEDIA ──────────────────────────────────────────────────────
export const media = pgTable(
  "media",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    listingId: uuid("listing_id")
      .notNull()
      .references(() => listings.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    alt: varchar("alt", { length: 256 }),
    type: varchar("type", { length: 16 }).default("image"),
    sortOrder: integer("sort_order").default(0),
    isPrimary: boolean("is_primary").default(false),
    width: integer("width"),
    height: integer("height"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("media_listing_idx").on(t.listingId)]
);

// ─── AVAILABILITY ───────────────────────────────────────────────
export const availability = pgTable(
  "availability",
  {
    id: serial("id").primaryKey(),
    listingId: uuid("listing_id")
      .notNull()
      .references(() => listings.id, { onDelete: "cascade" }),
    date: timestamp("date").notNull(),
    spots: integer("spots"),
    spotsRemaining: integer("spots_remaining"),
    priceOverride: decimal("price_override", { precision: 10, scale: 2 }),
    isBlocked: boolean("is_blocked").default(false),
  },
  (t) => [index("availability_listing_date_idx").on(t.listingId, t.date)]
);

// ─── BOOKINGS ───────────────────────────────────────────────────
export const bookings = pgTable(
  "bookings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    priceConfirmationId: uuid("price_confirmation_id"),
    bookingNumber: varchar("booking_number", { length: 32 }).notNull().unique(),
    travelerId: uuid("traveler_id")
      .notNull()
      .references(() => users.id),
    listingId: uuid("listing_id")
      .notNull()
      .references(() => listings.id),
    operatorId: uuid("operator_id")
      .notNull()
      .references(() => users.id),
    status: bookingStatusEnum("status").default("pending").notNull(),
    startDate: timestamp("start_date").notNull(),
    endDate: timestamp("end_date"),
    guestCount: integer("guest_count").default(1),
    subtotal: decimal("subtotal", { precision: 10, scale: 2 }).notNull(),
    serviceFee: decimal("service_fee", { precision: 10, scale: 2 }).default(
      "0.00"
    ),
    totalAmount: decimal("total_amount", { precision: 10, scale: 2 }).notNull(),
    currency: varchar("currency", { length: 8 }).default("USD"),
    paymentMethod: varchar("payment_method", { length: 32 }),
    paymentId: varchar("payment_id", { length: 256 }),
    paidAt: timestamp("paid_at"),
    checkoutSessionId: varchar("checkout_session_id", { length: 256 }),
    checkoutStripeAccountId: varchar("checkout_stripe_account_id", { length: 256 }),
    checkoutExpiresAt: timestamp("checkout_expires_at"),
    paymentMode: varchar("payment_mode", { length: 32 }),
    operatorEarningsCents: integer("operator_earnings_cents"),
    cancellationPolicySnapshot: varchar("cancellation_policy_snapshot", { length: 32 }),
    cancellationPolicyVersion: integer("cancellation_policy_version"),
    cancellationRequestedAt: timestamp("cancellation_requested_at"),
    cancellationRefundCents: integer("cancellation_refund_cents"),
    refundId: varchar("refund_id", { length: 256 }),
    refundStatus: varchar("refund_status", { length: 32 }),
    // Set by the abandoned-bookings cron when the one "complete your
    // booking" email goes out; the claim that stops it repeating.
    recoveryEmailSentAt: timestamp("recovery_email_sent_at"),
    guestNotes: text("guest_notes"),
    transferVehicleType: varchar("transfer_vehicle_type", { length: 16 }),
    transferRoundTrip: boolean("transfer_round_trip"),
    operatorNotes: text("operator_notes"),
    cancellationReason: text("cancellation_reason"),
    verificationToken: varchar("verification_token", { length: 128 }),
    checkedIn: boolean("checked_in").default(false),
    checkedInAt: timestamp("checked_in_at"),
    promoCodeId: uuid("promo_code_id"),
    discountAmount: decimal("discount_amount", { precision: 10, scale: 2 }).default("0.00"),
    // Deposit & escrow
    depositAmount: decimal("deposit_amount", { precision: 10, scale: 2 }),
    depositPaid: boolean("deposit_paid").default(false),
    escrowReleased: boolean("escrow_released").default(false),
    escrowReleasedAt: timestamp("escrow_released_at"),
    // Set when the weekly payouts cron records this booking on a payout
    // ledger entry — the claim that prevents double-counting.
    payoutId: uuid("payout_id"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (t) => [
    index("bookings_traveler_idx").on(t.travelerId),
    index("bookings_operator_idx").on(t.operatorId),
    index("bookings_listing_idx").on(t.listingId),
    index("bookings_status_idx").on(t.status),
  ]
);

// Rejected checkout payments have their own refund identity; never replace a booking's paid charge.
export const rejectedPaymentRefunds = pgTable("rejected_payment_refunds", {
  id: uuid("id").defaultRandom().primaryKey(),
  bookingId: uuid("booking_id").notNull().references(() => bookings.id),
  checkoutSessionId: varchar("checkout_session_id", { length: 256 }).notNull().unique(),
  paymentId: varchar("payment_id", { length: 256 }).notNull().unique(),
  amountCents: integer("amount_cents").notNull(),
  currency: varchar("currency", { length: 8 }).notNull(),
  refundId: varchar("refund_id", { length: 256 }).unique(),
  refundStatus: varchar("refund_status", { length: 32 }),
  attempts: integer("attempts").default(0).notNull(),
  lastError: text("last_error"),
  nextAttemptAt: timestamp("next_attempt_at").defaultNow().notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  index("rejected_refunds_pending_idx").on(t.refundStatus, t.nextAttemptAt),
  index("rejected_refunds_booking_idx").on(t.bookingId),
  check("rejected_refunds_positive_amount", sql`${t.amountCents} > 0`),
]);

// ─── REVIEWS ────────────────────────────────────────────────────
export const reviews = pgTable(
  "reviews",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bookingId: uuid("booking_id")
      .notNull()
      .references(() => bookings.id)
      .unique(),
    listingId: uuid("listing_id")
      .notNull()
      .references(() => listings.id),
    travelerId: uuid("traveler_id")
      .notNull()
      .references(() => users.id),
    rating: integer("rating").notNull(),
    title: varchar("title", { length: 256 }),
    comment: text("comment"),
    operatorReply: text("operator_reply"),
    operatorRepliedAt: timestamp("operator_replied_at"),
    isPublished: boolean("is_published").default(true),
    helpfulCount: integer("helpful_count").default(0),
    isVerifiedPurchase: boolean("is_verified_purchase").default(false),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("reviews_listing_idx").on(t.listingId)]
);

// ─── REVIEW PHOTOS ─────────────────────────────────────────────
export const reviewPhotos = pgTable("review_photos", {
  id: uuid("id").defaultRandom().primaryKey(),
  reviewId: uuid("review_id").notNull().references(() => reviews.id, { onDelete: "cascade" }),
  url: text("url").notNull(),
  alt: varchar("alt", { length: 256 }),
  width: integer("width"),
  height: integer("height"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("review_photos_review_idx").on(t.reviewId),
]);

// ─── PAYOUTS ────────────────────────────────────────────────────
export const payouts = pgTable("payouts", {
  id: uuid("id").defaultRandom().primaryKey(),
  operatorId: uuid("operator_id")
    .notNull()
    .references(() => users.id),
  amount: decimal("amount", { precision: 10, scale: 2 }).notNull(),
  currency: varchar("currency", { length: 8 }).default("USD"),
  status: payoutStatusEnum("status").default("pending").notNull(),
  periodStart: timestamp("period_start").notNull(),
  periodEnd: timestamp("period_end").notNull(),
  bookingCount: integer("booking_count").default(0),
  paymentReference: varchar("payment_reference", { length: 256 }),
  paidAt: timestamp("paid_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// ─── AI TRIP PLANNER ────────────────────────────────────────────
export const trips = pgTable("trips", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  islandId: integer("island_id").references(() => islands.id),
  title: varchar("title", { length: 256 }).notNull(),
  startDate: timestamp("start_date"),
  endDate: timestamp("end_date"),
  guestCount: integer("guest_count").default(1),
  budget: varchar("budget", { length: 32 }),
  interests: json("interests").$type<string[]>(),
  isAiGenerated: boolean("is_ai_generated").default(false),
  isPublic: boolean("is_public").default(false),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const tripItems = pgTable("trip_items", {
  id: uuid("id").defaultRandom().primaryKey(),
  tripId: uuid("trip_id")
    .notNull()
    .references(() => trips.id, { onDelete: "cascade" }),
  listingId: uuid("listing_id").references(() => listings.id),
  dayNumber: integer("day_number").notNull(),
  timeSlot: varchar("time_slot", { length: 16 }),
  customTitle: varchar("custom_title", { length: 256 }),
  customNote: text("custom_note"),
  sortOrder: integer("sort_order").default(0),
});

// ─── SAVED / WISHLIST ───────────────────────────────────────────
export const savedListings = pgTable(
  "saved_listings",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    listingId: uuid("listing_id")
      .notNull()
      .references(() => listings.id, { onDelete: "cascade" }),
    // Price when last seen by the price-alerts cron; alerts fire on drops.
    lastKnownPrice: decimal("last_known_price", { precision: 10, scale: 2 }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.listingId] }),
    index("saved_user_idx").on(t.userId),
  ]
);

// ─── WAITLIST (pre-launch) ──────────────────────────────────────
// A private application per destination. No claim, marketing or booking permission.
export const regionalInterest = pgTable("regional_interest", {
  id: serial("id").primaryKey(),
  market: varchar("market", { length: 64 }).notNull(),
  email: varchar("email", { length: 254 }).notNull(),
  name: varchar("name", { length: 120 }).notNull(),
  businessName: varchar("business_name", { length: 200 }).notNull(),
  language: varchar("language", { length: 8 }).notNull(),
  service: varchar("service", { length: 32 }).notNull(),
  source: varchar("source", { length: 16 }).notNull(),
  consentVersion: varchar("consent_version", { length: 32 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, table => [
  uniqueIndex("regional_interest_market_email_idx").on(table.market, table.email),
  check("regional_interest_normalized_email", sql`${table.email} = lower(btrim(${table.email}))`),
]);

export const waitlist = pgTable("waitlist", {
  id: serial("id").primaryKey(),
  email: varchar("email", { length: 320 }).notNull().unique(),
  name: varchar("name", { length: 256 }),
  type: varchar("type", { length: 16 }).default("traveler"),
  businessName: varchar("business_name", { length: 256 }),
  island: varchar("island", { length: 128 }),
  source: varchar("source", { length: 64 }),
  // Owner-confirmed pilot information only. Never a live listing or a booking rate.
  operatorProfile: json("operator_profile"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// ─── MESSAGES (traveler <-> operator) ───────────────────────────
export const messages = pgTable(
  "messages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    senderId: uuid("sender_id")
      .notNull()
      .references(() => users.id),
    receiverId: uuid("receiver_id")
      .notNull()
      .references(() => users.id),
    listingId: uuid("listing_id").references(() => listings.id),
    bookingId: uuid("booking_id").references(() => bookings.id),
    content: text("content").notNull(),
    attachmentUrl: text("attachment_url"),
    attachmentType: varchar("attachment_type", { length: 16 }), // image, file
    // Translation
    translatedContent: text("translated_content"),
    sourceLanguage: varchar("source_language", { length: 8 }),
    targetLanguage: varchar("target_language", { length: 8 }),
    isRead: boolean("is_read").default(false),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [
    index("messages_sender_idx").on(t.senderId),
    index("messages_receiver_idx").on(t.receiverId),
    index("messages_listing_idx").on(t.listingId),
  ]
);

// ─── LISTING VIEWS (analytics) ────────────────────────────────
export const listingViews = pgTable("listing_views", {
  id: serial("id").primaryKey(),
  listingId: uuid("listing_id").notNull().references(() => listings.id, { onDelete: "cascade" }),
  viewerIp: varchar("viewer_ip", { length: 64 }),
  userId: uuid("user_id").references(() => users.id),
  source: varchar("source", { length: 32 }), // see lib/view-attribution.ts VIEW_SOURCES
  createdAt: timestamp("created_at").defaultNow().notNull(),
  // Attribution (migration 0019). Written through server/listing-view-attribution.ts,
  // which also works on a database that has not run 0019 yet.
  uaFamily: varchar("ua_family", { length: 24 }),
  referrerHost: varchar("referrer_host", { length: 128 }),
  utmSource: varchar("utm_source", { length: 64 }),
  country: varchar("country", { length: 2 }),
  isBot: boolean("is_bot").default(false).notNull(),
  botReason: varchar("bot_reason", { length: 24 }),
}, (t) => [
  index("listing_views_listing_idx").on(t.listingId),
  index("listing_views_created_idx").on(t.createdAt),
]);

// ─── NOTIFICATIONS ─────────────────────────────────────────────
export const notifications = pgTable("notifications", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  type: varchar("type", { length: 32 }).notNull(), // booking, review, message, system
  title: varchar("title", { length: 256 }).notNull(),
  body: text("body"),
  link: varchar("link", { length: 512 }), // where to navigate on click
  isRead: boolean("is_read").default(false).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("notifications_user_idx").on(t.userId),
  index("notifications_user_read_idx").on(t.userId, t.isRead),
]);

// ─── PUSH SUBSCRIPTIONS ──────────────────────────────────────
export const pushSubscriptions = pgTable("push_subscriptions", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  endpoint: text("endpoint").notNull(),
  p256dh: text("p256dh").notNull(),
  auth: text("auth").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("push_sub_user_idx").on(t.userId),
]);

// ─── PLATFORM SETTINGS (CMS) ──────────────────────────────
export const platformSettings = pgTable("platform_settings", {
  key: varchar("key", { length: 128 }).primaryKey(),
  value: text("value").notNull(),
  updatedBy: uuid("updated_by").references(() => users.id),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// ─── DISPUTES ─────────────────────────────────────────────────
export const disputeStatusEnum = pgEnum("dispute_status", [
  "open", "under_review", "resolved_traveler", "resolved_operator", "closed"
]);

export const disputes = pgTable("disputes", {
  id: uuid("id").defaultRandom().primaryKey(),
  bookingId: uuid("booking_id").notNull().references(() => bookings.id),
  filedBy: uuid("filed_by").notNull().references(() => users.id),
  operatorId: uuid("operator_id").notNull().references(() => users.id),
  status: disputeStatusEnum("status").default("open").notNull(),
  reason: varchar("reason", { length: 64 }).notNull(),
  description: text("description").notNull(),
  adminNotes: text("admin_notes"),
  resolution: text("resolution"),
  resolvedBy: uuid("resolved_by").references(() => users.id),
  resolvedAt: timestamp("resolved_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  index("disputes_booking_idx").on(t.bookingId),
  index("disputes_status_idx").on(t.status),
]);

// ─── BLOG POSTS ──────────────────────────────────────────────
export const blogPostStatusEnum = pgEnum("blog_post_status", ["draft", "published", "archived"]);

export const blogPosts = pgTable("blog_posts", {
  id: uuid("id").defaultRandom().primaryKey(),
  slug: varchar("slug", { length: 300 }).notNull().unique(),
  title: varchar("title", { length: 256 }).notNull(),
  excerpt: text("excerpt"),
  content: text("content").notNull(),
  coverImage: text("cover_image"),
  authorId: uuid("author_id").notNull().references(() => users.id),
  islandId: integer("island_id").references(() => islands.id),
  category: varchar("category", { length: 64 }).notNull(),
  tags: json("tags").$type<string[]>(),
  status: blogPostStatusEnum("status").default("draft").notNull(),
  metaTitle: varchar("meta_title", { length: 256 }),
  metaDescription: varchar("meta_description", { length: 512 }),
  publishedAt: timestamp("published_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  index("blog_posts_slug_idx").on(t.slug),
  index("blog_posts_status_idx").on(t.status),
  index("blog_posts_island_idx").on(t.islandId),
  index("blog_posts_category_idx").on(t.category),
]);

// ─── AUDIT LOG ────────────────────────────────────────────────
export const auditLog = pgTable("audit_log", {
  id: serial("id").primaryKey(),
  adminId: uuid("admin_id").notNull().references(() => users.id),
  action: varchar("action", { length: 64 }).notNull(),
  targetType: varchar("target_type", { length: 32 }).notNull(),
  targetId: varchar("target_id", { length: 128 }),
  details: json("details").$type<Record<string, unknown>>(),
  ipAddress: varchar("ip_address", { length: 64 }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("audit_log_admin_idx").on(t.adminId),
  index("audit_log_created_idx").on(t.createdAt),
]);

// ─── LOYALTY TRANSACTIONS ─────────────────────────────────────
export const loyaltyTransactions = pgTable("loyalty_transactions", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  type: varchar("type", { length: 32 }).notNull(), // "earned_booking", "earned_review", "earned_referral", "redeemed", "expired", "bonus"
  points: integer("points").notNull(), // positive for earned, negative for redeemed
  description: text("description"),
  bookingId: uuid("booking_id").references(() => bookings.id),
  referralId: uuid("referral_id"),
  expiresAt: timestamp("expires_at"), // points expire after 12 months
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("loyalty_user_idx").on(t.userId),
  index("loyalty_created_idx").on(t.createdAt),
]);

// ─── REFERRALS ────────────────────────────────────────────────
export const referrals = pgTable("referrals", {
  id: uuid("id").defaultRandom().primaryKey(),
  referrerId: uuid("referrer_id").notNull().references(() => users.id),
  referredId: uuid("referred_id").references(() => users.id), // null until they sign up
  referredEmail: varchar("referred_email", { length: 320 }),
  code: varchar("code", { length: 16 }).notNull().unique(),
  status: varchar("status", { length: 16 }).default("pending").notNull(), // pending, signed_up, first_booking, rewarded
  referrerReward: integer("referrer_reward").default(500), // points
  referredReward: integer("referred_reward").default(500), // points
  createdAt: timestamp("created_at").defaultNow().notNull(),
  completedAt: timestamp("completed_at"),
}, (t) => [
  index("referrals_referrer_idx").on(t.referrerId),
  index("referrals_code_idx").on(t.code),
]);

// ─── PROMO CODES ──────────────────────────────────────────────
export const promoCodes = pgTable("promo_codes", {
  id: uuid("id").defaultRandom().primaryKey(),
  code: varchar("code", { length: 32 }).notNull().unique(),
  description: text("description"),
  discountType: varchar("discount_type", { length: 16 }).notNull(), // "percentage" or "fixed"
  discountValue: decimal("discount_value", { precision: 10, scale: 2 }).notNull(),
  currency: varchar("currency", { length: 8 }).default("USD"),
  minOrderAmount: decimal("min_order_amount", { precision: 10, scale: 2 }),
  maxDiscountAmount: decimal("max_discount_amount", { precision: 10, scale: 2 }),
  maxUses: integer("max_uses"),
  currentUses: integer("current_uses").default(0),
  maxUsesPerUser: integer("max_uses_per_user").default(1),
  validFrom: timestamp("valid_from").notNull(),
  validUntil: timestamp("valid_until").notNull(),
  applicableTypes: json("applicable_types").$type<string[]>(),
  applicableIslands: json("applicable_islands").$type<number[]>(),
  isActive: boolean("is_active").default(true),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("promo_codes_code_idx").on(t.code),
]);

// ─── PROMO CODE USES ─────────────────────────────────────────
export const promoCodeUses = pgTable("promo_code_uses", {
  id: uuid("id").defaultRandom().primaryKey(),
  promoCodeId: uuid("promo_code_id").notNull().references(() => promoCodes.id),
  userId: uuid("user_id").notNull().references(() => users.id),
  bookingId: uuid("booking_id").references(() => bookings.id),
  discountApplied: decimal("discount_applied", { precision: 10, scale: 2 }).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("promo_code_uses_promo_idx").on(t.promoCodeId),
  index("promo_code_uses_user_idx").on(t.userId),
]);

// ─── CONCIERGE MEMORY ──────────────────────────────────────────
// Persistent memory for AI concierge — stores learned facts about users
// so agents get smarter with every interaction
export const conciergeMemory = pgTable("concierge_memory", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  // Category of memory: preference, trip_history, interaction, personal
  category: varchar("category", { length: 32 }).notNull(),
  // The learned fact (e.g. "prefers budget stays", "traveling with toddler")
  fact: text("fact").notNull(),
  // Source context (what conversation led to this memory)
  source: text("source"),
  // Confidence score 0-1 (inferred vs explicitly stated)
  confidence: decimal("confidence", { precision: 3, scale: 2 }).default("0.80").notNull(),
  // Last time this memory was relevant/used
  lastUsedAt: timestamp("last_used_at").defaultNow().notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  index("concierge_memory_user_idx").on(t.userId),
  index("concierge_memory_category_idx").on(t.category),
]);

// ─── SEARCH HISTORY ──────────────────────────────────────────
export const searchHistory = pgTable("search_history", {
  id: serial("id").primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  query: text("query").notNull(),
  filters: json("filters").$type<Record<string, unknown>>(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("search_history_user_idx").on(t.userId),
]);

// ─── REVIEW SUB-RATINGS ─────────────────────────────────────
export const reviewSubRatings = pgTable("review_sub_ratings", {
  id: serial("id").primaryKey(),
  reviewId: uuid("review_id").notNull().references(() => reviews.id, { onDelete: "cascade" }),
  category: varchar("category", { length: 32 }).notNull(), // cleanliness, accuracy, location, value, communication, checkin
  rating: integer("rating").notNull(),
}, (t) => [
  index("review_sub_ratings_review_idx").on(t.reviewId),
]);

// ─── REVIEW VOTES (helpful) ─────────────────────────────────
export const reviewVotes = pgTable("review_votes", {
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  reviewId: uuid("review_id").notNull().references(() => reviews.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  primaryKey({ columns: [t.userId, t.reviewId] }),
]);

// ─── GIFT CARDS ──────────────────────────────────────────────
export const giftCards = pgTable("gift_cards", {
  id: uuid("id").defaultRandom().primaryKey(),
  code: varchar("code", { length: 32 }).notNull().unique(),
  purchaserId: uuid("purchaser_id").references(() => users.id),
  recipientEmail: varchar("recipient_email", { length: 320 }),
  recipientName: varchar("recipient_name", { length: 256 }),
  personalMessage: text("personal_message"),
  amount: decimal("amount", { precision: 10, scale: 2 }).notNull(),
  balance: decimal("balance", { precision: 10, scale: 2 }).notNull(),
  currency: varchar("currency", { length: 8 }).default("USD"),
  isActive: boolean("is_active").default(true),
  expiresAt: timestamp("expires_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("gift_cards_code_idx").on(t.code),
]);

// ─── PAYOUT SCHEDULES ────────────────────────────────────────
export const payoutSchedules = pgTable("payout_schedules", {
  id: uuid("id").defaultRandom().primaryKey(),
  operatorId: uuid("operator_id").notNull().references(() => users.id).unique(),
  frequency: varchar("frequency", { length: 16 }).default("weekly").notNull(), // weekly, biweekly, monthly
  dayOfWeek: integer("day_of_week").default(1), // 0=Sun, 1=Mon, ...
  dayOfMonth: integer("day_of_month").default(1), // for monthly payouts
  minPayout: decimal("min_payout", { precision: 10, scale: 2 }).default("10.00"),
  stripeAccountId: varchar("stripe_account_id", { length: 128 }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// ─── TAX DOCUMENTS ───────────────────────────────────────────
export const taxDocuments = pgTable("tax_documents", {
  id: uuid("id").defaultRandom().primaryKey(),
  operatorId: uuid("operator_id").notNull().references(() => users.id),
  year: integer("year").notNull(),
  totalEarnings: decimal("total_earnings", { precision: 12, scale: 2 }).notNull(),
  totalBookings: integer("total_bookings").notNull(),
  totalPayouts: decimal("total_payouts", { precision: 12, scale: 2 }),
  documentUrl: text("document_url"),
  generatedAt: timestamp("generated_at").defaultNow().notNull(),
}, (t) => [
  index("tax_docs_operator_idx").on(t.operatorId),
]);

// ─── MESSAGE TEMPLATES ───────────────────────────────────────
export const messageTemplates = pgTable("message_templates", {
  id: uuid("id").defaultRandom().primaryKey(),
  operatorId: uuid("operator_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  title: varchar("title", { length: 128 }).notNull(),
  content: text("content").notNull(),
  shortcut: varchar("shortcut", { length: 32 }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("message_templates_operator_idx").on(t.operatorId),
]);

// ─── DYNAMIC PRICING RULES ──────────────────────────────────
export const pricingRules = pgTable("pricing_rules", {
  id: uuid("id").defaultRandom().primaryKey(),
  listingId: uuid("listing_id").notNull().references(() => listings.id, { onDelete: "cascade" }),
  type: varchar("type", { length: 16 }).notNull(), // surge, seasonal, weekday, weekend
  name: varchar("name", { length: 128 }),
  multiplier: decimal("multiplier", { precision: 4, scale: 2 }).notNull(), // e.g. 1.50 = +50%
  startDate: timestamp("start_date"),
  endDate: timestamp("end_date"),
  daysOfWeek: json("days_of_week").$type<number[]>(), // [0,6] for weekends
  isActive: boolean("is_active").default(true),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("pricing_rules_listing_idx").on(t.listingId),
]);

// ─── OPERATOR TEAM MEMBERS ───────────────────────────────────
export const operatorTeamMembers = pgTable("operator_team_members", {
  id: uuid("id").defaultRandom().primaryKey(),
  operatorId: uuid("operator_id").notNull().references(() => users.id),
  memberId: uuid("member_id").notNull().references(() => users.id),
  role: varchar("role", { length: 16 }).default("cohost").notNull(), // cohost, staff
  permissions: json("permissions").$type<string[]>(), // ["manage_listings", "view_bookings", "reply_messages"]
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("operator_team_operator_idx").on(t.operatorId),
  index("operator_team_member_idx").on(t.memberId),
]);

// ─── REPORTS (flag listing/user/review) ──────────────────────
export const reportStatusEnum = pgEnum("report_status", [
  "pending", "reviewed", "resolved", "dismissed"
]);

export const reports = pgTable("reports", {
  id: uuid("id").defaultRandom().primaryKey(),
  reporterId: uuid("reporter_id").notNull().references(() => users.id),
  targetType: varchar("target_type", { length: 16 }).notNull(), // listing, user, review
  targetId: varchar("target_id", { length: 128 }).notNull(),
  reason: varchar("reason", { length: 64 }).notNull(), // inappropriate, misleading, spam, safety, other
  description: text("description"),
  status: reportStatusEnum("status").default("pending").notNull(),
  adminNotes: text("admin_notes"),
  resolvedBy: uuid("resolved_by").references(() => users.id),
  resolvedAt: timestamp("resolved_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("reports_status_idx").on(t.status),
  index("reports_target_idx").on(t.targetType, t.targetId),
]);

// ─── ID VERIFICATIONS ────────────────────────────────────────
export const verificationStatusEnum = pgEnum("verification_status", [
  "pending", "approved", "rejected"
]);

export const idVerifications = pgTable("id_verifications", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id).unique(),
  documentType: varchar("document_type", { length: 32 }).notNull(), // passport, drivers_license, national_id
  documentUrl: text("document_url").notNull(),
  selfieUrl: text("selfie_url"),
  status: verificationStatusEnum("status").default("pending").notNull(),
  reviewedBy: uuid("reviewed_by").references(() => users.id),
  reviewedAt: timestamp("reviewed_at"),
  rejectionReason: text("rejection_reason"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// ─── FEATURE FLAGS ───────────────────────────────────────────
export const featureFlags = pgTable("feature_flags", {
  key: varchar("key", { length: 128 }).primaryKey(),
  enabled: boolean("enabled").default(false).notNull(),
  rolloutPercent: integer("rollout_percent").default(100),
  allowedUsers: json("allowed_users").$type<string[]>(),
  description: text("description"),
  updatedBy: uuid("updated_by").references(() => users.id),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// ─── A/B TESTS ───────────────────────────────────────────────
export const abTests = pgTable("ab_tests", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: varchar("name", { length: 128 }).notNull(),
  description: text("description"),
  variants: json("variants").$type<{ name: string; weight: number }[]>().notNull(),
  trafficPercent: integer("traffic_percent").default(100),
  isActive: boolean("is_active").default(true),
  startDate: timestamp("start_date"),
  endDate: timestamp("end_date"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const abTestAssignments = pgTable("ab_test_assignments", {
  id: uuid("id").defaultRandom().primaryKey(),
  testId: uuid("test_id").notNull().references(() => abTests.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  variant: varchar("variant", { length: 64 }).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("ab_assignments_test_idx").on(t.testId),
  index("ab_assignments_user_idx").on(t.userId),
]);

// ─── WISHLIST COLLECTIONS ────────────────────────────────────
export const wishlistCollections = pgTable("wishlist_collections", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 128 }).notNull(),
  description: text("description"),
  isDefault: boolean("is_default").default(false),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("wishlist_collections_user_idx").on(t.userId),
]);

export const wishlistItems = pgTable("wishlist_items", {
  collectionId: uuid("collection_id").notNull().references(() => wishlistCollections.id, { onDelete: "cascade" }),
  listingId: uuid("listing_id").notNull().references(() => listings.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  primaryKey({ columns: [t.collectionId, t.listingId] }),
]);

// ─── LISTING CLAIMS ─────────────────────────────────────────────
// A business asking to take over one of the ~7,100 listings created from
// public data. Claims are reviewed by an admin (verified by phone) before
// ownership transfers — an unreviewed claim would let anyone receive the
// bookings and payouts of a real hotel or restaurant.
export const listingClaimStatusEnum = pgEnum("listing_claim_status", [
  "pending",
  "approved",
  "rejected",
]);

export const listingClaims = pgTable("listing_claims", {
  id: uuid("id").defaultRandom().primaryKey(),
  listingId: uuid("listing_id").notNull().references(() => listings.id, { onDelete: "cascade" }),
  operatorId: uuid("operator_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  status: listingClaimStatusEnum("status").default("pending").notNull(),
  contactName: varchar("contact_name", { length: 256 }).notNull(),
  contactPhone: varchar("contact_phone", { length: 40 }).notNull(),
  roleAtBusiness: varchar("role_at_business", { length: 128 }),
  notes: text("notes"),
  adminNotes: text("admin_notes"),
  reviewedBy: uuid("reviewed_by").references(() => users.id),
  reviewedAt: timestamp("reviewed_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  index("listing_claims_listing_idx").on(t.listingId),
  index("listing_claims_operator_idx").on(t.operatorId),
  index("listing_claims_status_idx").on(t.status),
]);

export const bookingMailOutbox = pgTable("booking_mail_outbox", {
  id: uuid("id").defaultRandom().primaryKey(),
  bookingId: uuid("booking_id").notNull().references(() => bookings.id),
  kind: varchar("kind", { length: 32 }).notNull(),
  recipient: varchar("recipient", { length: 16 }).notNull(),
  attempts: integer("attempts").default(0).notNull(),
  availableAt: timestamp("available_at").defaultNow().notNull(),
  lockedUntil: timestamp("locked_until"),
  deliveredAt: timestamp("delivered_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, t => [uniqueIndex("booking_mail_outbox_booking_id_kind_recipient_key").on(t.bookingId,t.kind,t.recipient), index("booking_mail_outbox_pending_idx").on(t.availableAt)]);

// Server-controlled business verification. Never derive these fields from typeData.
export const listingTrustedContacts = pgTable("listing_trusted_contacts", {
  listingId: uuid("listing_id").primaryKey().references(() => listings.id, { onDelete: "cascade" }),
  originalOperatorId: uuid("original_operator_id").notNull().references(() => users.id),
  phone: varchar("phone", { length: 20 }).notNull(),
  source: varchar("source", { length: 64 }).notNull(),
  sourceReference: text("source_reference").notNull(),
  capturedAt: timestamp("captured_at", { withTimezone: true }).defaultNow().notNull(),
}, t => [check("listing_trusted_contacts_phone_check", sql.raw("phone ~ '^\\+[1-9][0-9]{7,14}$'")),
  // Claims look up every listing that shares a trusted phone (lib/claim-contact-policy.ts).
  index("listing_trusted_contacts_phone_idx").on(t.phone)]);

/**
 * Old listing URLs kept alive after a data repair (migration 0024): a paused
 * duplicate points at the listing it duplicated, a moved listing at itself in
 * its new destination. Read by server/listing-redirects.ts.
 */
export const listingSlugRedirects = pgTable("listing_slug_redirects", {
  islandId: integer("island_id").notNull().references(() => islands.id, { onDelete: "cascade" }),
  slug: varchar("slug", { length: 128 }).notNull(),
  targetListingId: uuid("target_listing_id").notNull().references(() => listings.id, { onDelete: "cascade" }),
  reason: varchar("reason", { length: 32 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, t => [
  primaryKey({ name: "listing_slug_redirects_pk", columns: [t.islandId, t.slug] }),
  index("listing_slug_redirects_target_idx").on(t.targetListingId),
  check("listing_slug_redirects_reason_check", sql.raw("reason IN ('duplicate','moved')")),
]);

export const listingClaimVerifications = pgTable("listing_claim_verifications", {
  id: uuid("id").defaultRandom().primaryKey(),
  listingId: uuid("listing_id").notNull().references(() => listings.id, { onDelete: "cascade" }),
  operatorId: uuid("operator_id").notNull().references(() => users.id),
  claimId: uuid("claim_id").notNull().unique().references(() => listingClaims.id),
  targetPhone: varchar("target_phone", { length: 20 }).notNull(),
  serviceSid: varchar("service_sid", { length: 64 }).notNull(),
  providerAccountId: varchar("provider_account_id", { length: 64 }).notNull(),
  providerVerificationId: varchar("provider_verification_id", { length: 64 }).unique(),
  status: varchar("status", { length: 24 }).default("sending").notNull(),
  attempts: integer("attempts").default(0).notNull(),
  checkToken: uuid("check_token"),
  checkLockedUntil: timestamp("check_locked_until", { withTimezone: true }),
  providerApprovedAt: timestamp("provider_approved_at", { withTimezone: true }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).default(sql.raw("now()+interval '10 minutes'")).notNull(),
  verifiedAt: timestamp("verified_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, t => [
  uniqueIndex("listing_claim_verifications_active_listing").on(t.listingId).where(sql.raw("status in ('sending','pending','verified')")),
  uniqueIndex("listing_claim_verifications_active_phone").on(t.targetPhone).where(sql.raw("status in ('sending','pending')")),
  check("listing_claim_verifications_status_check", sql.raw("status in ('sending','pending','verified','failed','expired','revoked')")),
  check("listing_claim_verifications_attempts_check", sql.raw("attempts between 0 and 5")),
]);

export const bookingProviderConfig = pgTable("booking_provider_config", {
  id: boolean("id").primaryKey().default(true),
  environment: varchar("environment", { length: 8 }),
  platformAccountId: varchar("platform_account_id", { length: 128 }),
  allowedCountries: json("allowed_countries").$type<string[]>().default([]).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, () => [
  check("booking_provider_config_id_check", sql.raw("id")),
  check("booking_provider_config_environment_check", sql.raw("environment in ('test','live')")),
]);

export const listingOnboarding = pgTable("listing_onboarding", {
  listingId: uuid("listing_id").primaryKey().references(() => listings.id, { onDelete: "cascade" }),
  operatorId: uuid("operator_id").notNull().references(() => users.id),
  verifiedClaimId: uuid("verified_claim_id").notNull().references(() => listingClaimVerifications.id),
  businessLegalName: varchar("business_legal_name", { length: 256 }),
  businessCountry: varchar("business_country", { length: 2 }),
  businessAddress: text("business_address"),
  representativeName: varchar("representative_name", { length: 256 }),
  authorityAcceptedAt: timestamp("authority_accepted_at", { withTimezone: true }),
  termsVersion: varchar("terms_version", { length: 32 }),
  termsAcceptedAt: timestamp("terms_accepted_at", { withTimezone: true }),
  stripeAccountId: varchar("stripe_account_id", { length: 128 }),
  providerEnvironment: varchar("provider_environment", { length: 8 }),
  platformAccountId: varchar("platform_account_id", { length: 128 }),
  providerCountry: varchar("provider_country", { length: 2 }),
  chargesEnabled: boolean("charges_enabled").default(false).notNull(),
  payoutsEnabled: boolean("payouts_enabled").default(false).notNull(),
  detailsSubmitted: boolean("details_submitted").default(false).notNull(),
  cardPaymentsActive: boolean("card_payments_active").default(false).notNull(),
  transfersActive: boolean("transfers_active").default(false).notNull(),
  providerCheckedAt: timestamp("provider_checked_at", { withTimezone: true }),
  providerVersion: integer("provider_version").default(0).notNull(),
  providerRevokedAt: timestamp("provider_revoked_at", { withTimezone: true }),
  connectAttemptId: uuid("connect_attempt_id").defaultRandom().notNull(),
  activatedAt: timestamp("activated_at", { withTimezone: true }),
  suspendedAt: timestamp("suspended_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, t => [index("listing_onboarding_stripe_account_idx").on(t.stripeAccountId)]);

export const operatorPayoutProfiles = pgTable("operator_payout_profiles", {
  id: uuid("id").defaultRandom().primaryKey(),
  listingId: uuid("listing_id").notNull().unique().references(() => listings.id, { onDelete: "cascade" }),
  operatorId: uuid("operator_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  payoutMethod: varchar("payout_method", { length: 24 }).notNull(), // paypal, wise, bank_wire
  payoutCurrency: varchar("payout_currency", { length: 8 }).default("USD").notNull(),
  paypalEmail: varchar("paypal_email", { length: 320 }),
  wiseRecipientEmail: varchar("wise_recipient_email", { length: 320 }),
  wiseAccountId: varchar("wise_account_id", { length: 128 }),
  bankName: varchar("bank_name", { length: 256 }),
  bankCountry: varchar("bank_country", { length: 2 }),
  bankAccountHolder: varchar("bank_account_holder", { length: 256 }),
  bankAccountNumber: varchar("bank_account_number", { length: 128 }),
  bankSwiftBic: varchar("bank_swift_bic", { length: 32 }),
  bankRoutingOrBranch: varchar("bank_routing_or_branch", { length: 128 }),
  intermediaryBankSwift: varchar("intermediary_bank_swift", { length: 32 }),
  minimumPayoutUsd: decimal("minimum_payout_usd", { precision: 10, scale: 2 }).default("50.00").notNull(),
  taxCountry: varchar("tax_country", { length: 2 }),
  taxId: varchar("tax_id", { length: 128 }), // null with tax_details_confirmed_at set = the business has no tax number
  businessRegistrationNumber: varchar("business_registration_number", { length: 128 }),
  taxDetailsConfirmedAt: timestamp("tax_details_confirmed_at", { withTimezone: true }),
  // Legacy US form, no longer collected (migration 0028). Profiles that signed it stay eligible.
  w8benCertified: boolean("w8ben_certified").default(false).notNull(),
  w8benBeneficialOwner: varchar("w8ben_beneficial_owner", { length: 256 }),
  w8benCountry: varchar("w8ben_country", { length: 2 }),
  w8benTaxId: varchar("w8ben_tax_id", { length: 128 }),
  w8benSignedName: varchar("w8ben_signed_name", { length: 256 }),
  w8benSignedAt: timestamp("w8ben_signed_at", { withTimezone: true }),
  status: varchar("status", { length: 24 }).default("pending_review").notNull(), // pending_review, verified, rejected
  reviewedBy: uuid("reviewed_by").references(() => users.id, { onDelete: "set null" }),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  adminNotes: text("admin_notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, t => [
  index("operator_payout_profiles_operator_idx").on(t.operatorId),
  index("operator_payout_profiles_status_idx").on(t.status),
  check("operator_payout_profiles_method_check", sql.raw("payout_method in ('paypal','wise','bank_wire')")),
  check("operator_payout_profiles_status_check", sql.raw("status in ('pending_review','verified','rejected')")),
]);


export const outreachProviderCursors = pgTable("outreach_provider_cursors", {
  provider: varchar("provider", { length: 32 }).primaryKey(),
  cursor: text("cursor").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const outreachWebhookProofs = pgTable("outreach_webhook_proofs", {
  provider: varchar("provider", { length: 32 }).primaryKey(),
  webhookId: varchar("webhook_id", { length: 128 }).notNull(),
  secretHash: varchar("secret_hash", { length: 64 }).notNull(),
  verifiedAt: timestamp("verified_at", { withTimezone: true }).notNull().defaultNow(),
});

export const listingPriceConfirmations = pgTable("listing_price_confirmations", {
  id: uuid("id").defaultRandom().primaryKey(),
  listingId: uuid("listing_id").notNull().references(() => listings.id, { onDelete: "cascade" }),
  operatorId: uuid("operator_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  version: uuid("version").notNull(),
  priceAmount: decimal("price_amount", { precision: 10, scale: 2 }).notNull(),
  priceCurrency: varchar("price_currency", { length: 8 }).notNull(),
  priceUnit: varchar("price_unit", { length: 32 }).notNull(),
  listingType: varchar("listing_type", { length: 32 }).notNull(),
  overrides: json("overrides").$type<Array<{ date: string; price: string }>>().notNull(),
  confirmedAt: timestamp("confirmed_at", { withTimezone: true }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
}, t => [
  index("listing_price_confirmations_lookup").on(t.listingId, t.operatorId, t.confirmedAt.desc()),
  check("listing_price_confirmations_price_amount_check", sql.raw("price_amount > 0")),
  check("listing_price_confirmations_check", sql.raw("expires_at = confirmed_at + interval '2160 hours'")),
]);

// Setup reminders and price renewals for claimed businesses.
export const operatorOnboardingNudges = pgTable("operator_onboarding_nudges", {
  id: uuid("id").defaultRandom().primaryKey(),
  listingId: uuid("listing_id").notNull().references(() => listings.id, { onDelete: "cascade" }),
  operatorId: uuid("operator_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  stage: varchar("stage", { length: 32 }).notNull(), // business_details, agreement_update, listing_setup, payout_setup, payout_rejected, activate, admin_review
  recipient: varchar("recipient", { length: 320 }).notNull(),
  sentOn: date("sent_on").notNull().defaultNow(),
  sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
  providerMessageId: varchar("provider_message_id", { length: 128 }),
  priceCycleId: uuid("price_cycle_id"),
  // When the reminder's one-time sign-in button was used (migration 0022); null = unused.
  signinUsedAt: timestamp("signin_used_at", { withTimezone: true }),
}, t => [
  uniqueIndex("operator_onboarding_nudges_daily_unique").on(t.listingId, t.stage, t.sentOn),
  index("operator_onboarding_nudges_listing_idx").on(t.listingId, t.sentAt),
  uniqueIndex("operator_onboarding_nudges_price_cycle_unique").on(t.listingId, t.operatorId, t.priceCycleId),
  check("operator_onboarding_nudges_price_cycle_check", sql.raw("(stage='price_confirmation') = (price_cycle_id IS NOT NULL)")),
  check("operator_onboarding_nudges_stage_check", sql.raw("stage in ('business_details','agreement_update','listing_setup','payout_setup','payout_rejected','activate','admin_review','price_confirmation')")),
]);

export const operatorOnboardingNudgeOptouts = pgTable("operator_onboarding_nudge_optouts", {
  operatorId: uuid("operator_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  source: varchar("source", { length: 32 }).notNull().default("email_link"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// Exact consent receipts survive replacement of the current onboarding version.
export const operatorTermsAcceptances = pgTable("operator_terms_acceptances", {
  id: uuid("id").defaultRandom().primaryKey(),
  listingId: uuid("listing_id").notNull().references(() => listings.id, { onDelete: "cascade" }),
  operatorId: uuid("operator_id").notNull().references(() => users.id),
  termsVersion: varchar("terms_version", { length: 32 }).notNull(),
  acceptedAt: timestamp("accepted_at", { withTimezone: true }).notNull(),
  authorityAcceptedAt: timestamp("authority_accepted_at", { withTimezone: true }),
  businessLegalName: varchar("business_legal_name", { length: 256 }),
  businessCountry: varchar("business_country", { length: 2 }),
  businessAddress: text("business_address"),
  representativeName: varchar("representative_name", { length: 256 }),
  recordOrigin: varchar("record_origin", { length: 24 }).notNull(),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).defaultNow().notNull(),
}, t => [
  uniqueIndex("operator_terms_acceptances_receipt_idx").on(t.listingId, t.operatorId, t.termsVersion, t.acceptedAt),
  check("operator_terms_acceptances_origin_check", sql.raw("record_origin in ('observed_existing','explicit_acceptance')")),
]);
// Daily counters for paid provider calls a visitor can trigger (concierge, AI search,
// text-to-speech, verification texts). One row per UTC day, feature and caller, plus a
// site-wide row with bucket '*'. See lib/usage-budget-policy.ts and server/usage-budget.ts.
export const usageBudgetCounters = pgTable("usage_budget_counters", {
  day: date("day").notNull(),
  feature: varchar("feature", { length: 32 }).notNull(),
  bucket: varchar("bucket", { length: 80 }).notNull(),
  calls: integer("calls").notNull().default(0),
  units: integer("units").notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [primaryKey({ columns: [t.day, t.feature, t.bucket] })]);

export const rateLimitBuckets = pgTable("rate_limit_buckets", {
  bucketKey: text("bucket_key").primaryKey(),
  tokens: doublePrecision("tokens").notNull(),
  lastRefill: timestamp("last_refill", { withTimezone: true }).notNull().defaultNow(),
});
