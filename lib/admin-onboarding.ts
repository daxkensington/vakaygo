export type OnboardingFollowUp = {
  listingId: string;
  title: string;
  island: string;
  type: string;
  publicPath: string | null;
  nextParty: "operator" | "team";
  nextAction: string;
  ownerPriceReview: boolean;
  reviewPath: "/admin/payout-profiles" | "/admin/listings?status=pending_review" | null;
  missing: string[];
  inquiries30d: number;
  interests30d: number;
  lastReminderAt: string | null;
  reminders: number;
  reminderLimit: number;
  reminderStatus: string;
};

export type OnboardingDashboard = {
  asOf: string;
  bookingsEnabled: boolean;
  invites30d: { sent: number; delivered: number; attributedClaims: number };
  verifiedListings: number;
  verifiedOperators: number;
  bookablePaid: number;
  bookableDining: number;
  incomplete: number;
  paid30d: { currency: string; bookings: number; grossCents: number; platformCents: number | null }[];
  followUps: OnboardingFollowUp[];
};
