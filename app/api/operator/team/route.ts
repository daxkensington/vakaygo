import { NextResponse } from "next/server";
import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { operatorTeamMembers, users } from "@/drizzle/schema";
import { eq, and } from "drizzle-orm";

import { logger } from "@/lib/logger";
import { requireOperator } from "@/server/admin-auth";
import { isListingId } from "@/lib/listing-interest";

const ALLOWED_TEAM_ROLES = new Set(["cohost", "staff"]);
const ALLOWED_TEAM_PERMISSIONS = new Set([
  "manage_listings",
  "view_bookings",
  "manage_bookings",
  "reply_messages",
  "view_analytics",
]);
const DEFAULT_PERMISSIONS = ["manage_listings", "view_bookings", "reply_messages"];

function getDb() {
  return drizzle(neon(process.env.DATABASE_URL!));
}

/**
 * GET — List operator's team members
 */
export async function GET() {
  try {
    const __auth = await requireOperator();
    if (!__auth.ok) return __auth.error;
    const operatorId = __auth.userId;

    const db = getDb();

    const members = await db
      .select({
        id: operatorTeamMembers.id,
        memberId: operatorTeamMembers.memberId,
        role: operatorTeamMembers.role,
        permissions: operatorTeamMembers.permissions,
        createdAt: operatorTeamMembers.createdAt,
        memberName: users.name,
        memberEmail: users.email,
        memberAvatar: users.avatarUrl,
      })
      .from(operatorTeamMembers)
      .innerJoin(users, eq(operatorTeamMembers.memberId, users.id))
      .where(eq(operatorTeamMembers.operatorId, operatorId));

    return NextResponse.json({ members });
  } catch (error) {
    logger.error("Team GET error", error);
    return NextResponse.json(
      { error: "Failed to fetch team members" },
      { status: 500 }
    );
  }
}

/**
 * POST — Invite a team member by email
 * Body: { email, role?: "cohost"|"staff", permissions?: string[] }
 */
export async function POST(request: Request) {
  try {
    const __auth = await requireOperator();
    if (!__auth.ok) return __auth.error;
    const operatorId = __auth.userId;

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "email required" }, { status: 400 });
    }
    const { email, role, permissions } = body as Record<string, unknown>;

    if (typeof email !== "string" || !email.trim() || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      return NextResponse.json({ error: "Valid email required" }, { status: 400 });
    }

    const cleanRole = role === undefined ? "cohost" : typeof role === "string" && ALLOWED_TEAM_ROLES.has(role) ? role : null;
    if (!cleanRole) {
      return NextResponse.json({ error: "Invalid team role" }, { status: 400 });
    }

    let cleanPermissions = DEFAULT_PERMISSIONS;
    if (permissions !== undefined) {
      if (!Array.isArray(permissions) || permissions.length > 10 || permissions.some(p => typeof p !== "string" || !ALLOWED_TEAM_PERMISSIONS.has(p))) {
        return NextResponse.json({ error: "Invalid team permissions" }, { status: 400 });
      }
      cleanPermissions = [...new Set(permissions as string[])];
    }

    const db = getDb();

    // Find the user by email — never allow attaching platform admins
    const [member] = await db
      .select({ id: users.id, role: users.role })
      .from(users)
      .where(eq(users.email, email.toLowerCase().trim()))
      .limit(1);

    if (!member || member.role === "admin") {
      return NextResponse.json(
        { error: "Unable to add that account as a team member. Ask them to sign up first." },
        { status: 400 }
      );
    }

    if (member.id === operatorId) {
      return NextResponse.json(
        { error: "Cannot add yourself as a team member" },
        { status: 400 }
      );
    }

    // Check if already a member
    const existing = await db
      .select()
      .from(operatorTeamMembers)
      .where(
        and(
          eq(operatorTeamMembers.operatorId, operatorId),
          eq(operatorTeamMembers.memberId, member.id)
        )
      )
      .limit(1);

    if (existing.length > 0) {
      return NextResponse.json(
        { error: "User is already a team member" },
        { status: 409 }
      );
    }

    const [teamMember] = await db
      .insert(operatorTeamMembers)
      .values({
        operatorId,
        memberId: member.id,
        role: cleanRole,
        permissions: cleanPermissions,
      })
      .returning();

    return NextResponse.json({ member: teamMember }, { status: 201 });
  } catch (error) {
    logger.error("Team POST error", error);
    return NextResponse.json(
      { error: "Failed to add team member" },
      { status: 500 }
    );
  }
}

/**
 * DELETE — Remove a team member
 * Query: ?id=xxx (team member row id)
 */
export async function DELETE(request: Request) {
  try {
    const __auth = await requireOperator();
    if (!__auth.ok) return __auth.error;
    const operatorId = __auth.userId;

    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");

    if (!isListingId(id)) {
      return NextResponse.json({ error: "Valid id required" }, { status: 400 });
    }

    const db = getDb();

    const deleted = await db
      .delete(operatorTeamMembers)
      .where(
        and(
          eq(operatorTeamMembers.id, id),
          eq(operatorTeamMembers.operatorId, operatorId)
        )
      )
      .returning();

    if (deleted.length === 0) {
      return NextResponse.json(
        { error: "Team member not found" },
        { status: 404 }
      );
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    logger.error("Team DELETE error", error);
    return NextResponse.json(
      { error: "Failed to remove team member" },
      { status: 500 }
    );
  }
}
