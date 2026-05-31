"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { withUserDb } from "@/db/user";
import { profiles, organizations, invites, workspaceMembers } from "@/db/schema";
import { eq, and, ne, count } from "drizzle-orm";

// ─── Profile ────────────────────────────────────────────────────────────────

export async function updateProfile(formData: FormData) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not authenticated" };

  const fullName = (formData.get("fullName") as string)?.trim();
  const timezone = formData.get("timezone") as string;

  if (!fullName) return { error: "Name is required" };

  return withUserDb(user.id, async (db) => {
    await db
      .update(profiles)
      .set({ fullName, timezone, updatedAt: new Date() })
      .where(eq(profiles.id, user.id));

    revalidatePath("/settings/profile");
    return { success: true };
  });
}

// ─── Organization ────────────────────────────────────────────────────────────

export async function updateOrganization(formData: FormData) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not authenticated" };

  const name = (formData.get("name") as string)?.trim();
  const slug = (formData.get("slug") as string)?.trim().toLowerCase();

  if (!name) return { error: "Name is required" };
  if (!slug) return { error: "Slug is required" };
  if (!/^[a-z0-9-]+$/.test(slug)) {
    return { error: "Slug must be lowercase letters, numbers, and hyphens only" };
  }

  return withUserDb(user.id, async (db) => {
    const [profile] = await db.select().from(profiles).where(eq(profiles.id, user.id));
    if (!profile || profile.role !== "admin") return { error: "Admin only" };

    const [existing] = await db
      .select({ id: organizations.id })
      .from(organizations)
      .where(and(eq(organizations.slug, slug), ne(organizations.id, profile.orgId)));
    if (existing) return { error: "That slug is already taken" };

    await db
      .update(organizations)
      .set({ name, slug, updatedAt: new Date() })
      .where(eq(organizations.id, profile.orgId));

    revalidatePath("/settings/workspace");
    return { success: true };
  });
}

// ─── Members ─────────────────────────────────────────────────────────────────

export async function updateMemberRole(profileId: string, role: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not authenticated" };
  if (profileId === user.id) return { error: "Cannot change your own role" };

  const valid = ["pm", "designer", "developer", "lead", "admin"];
  if (!valid.includes(role)) return { error: "Invalid role" };

  return withUserDb(user.id, async (db) => {
    const [me] = await db.select().from(profiles).where(eq(profiles.id, user.id));
    if (!me || me.role !== "admin") return { error: "Admin only" };

    await db
      .update(profiles)
      .set({ role: role as "pm" | "designer" | "developer" | "lead" | "admin", updatedAt: new Date() })
      .where(and(eq(profiles.id, profileId), eq(profiles.orgId, me.orgId)));

    revalidatePath("/settings/members");
    return { success: true };
  });
}

export async function removeMember(profileId: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not authenticated" };
  if (profileId === user.id) return { error: "Cannot remove yourself" };

  return withUserDb(user.id, async (db) => {
    const [me] = await db.select().from(profiles).where(eq(profiles.id, user.id));
    if (!me || me.role !== "admin") return { error: "Admin only" };

    await db
      .delete(profiles)
      .where(and(eq(profiles.id, profileId), eq(profiles.orgId, me.orgId)));

    revalidatePath("/settings/members");
    return { success: true };
  });
}

export async function revokeInvite(inviteId: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not authenticated" };

  return withUserDb(user.id, async (db) => {
    const [me] = await db.select().from(profiles).where(eq(profiles.id, user.id));
    if (!me) return { error: "Not authenticated" };

    // Authorize on STRUCTURAL workspace role (workspace_members.role), not the
    // functional profile.role. Same fix as createInvite (app/actions/invites.ts)
    // and the (u)/(af) sidebar+invite-gate fixes: a workspace owner whose
    // functional profile.role is 'lead' has structural authority to revoke
    // invites, but the old `profile.role !== "admin"` check wrongly blocked them
    // with "Admin only". owner + admin are the structural roles that may revoke.
    const [wsMembership] = await db
      .select({ role: workspaceMembers.role })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, me.orgId),
          eq(workspaceMembers.userId, me.id),
        ),
      )
      .limit(1);
    const isWorkspacePrivileged =
      wsMembership?.role === "owner" || wsMembership?.role === "admin";

    if (!isWorkspacePrivileged) {
      return { error: "Only workspace owners and admins can revoke invites." };
    }

    await db
      .delete(invites)
      .where(and(eq(invites.id, inviteId), eq(invites.orgId, me.orgId)));

    revalidatePath("/settings/members");
    return { success: true };
  });
}

// ─── Danger Zone ─────────────────────────────────────────────────────────────
// leaveOrg removed at D3 Commit 2 — replaced by leaveWorkspace at /settings/profile
// (canonical action in app/actions/members.ts). Legacy was spec-incorrect on three
// points: hard-deleted profiles row (violates §10.3 soft-delete), gated on
// profile.role === "admin" (wrong permission model — should be structural via
// workspace_members.role), and signed out + redirected to /login (conflated
// leaving a workspace with leaving Lane).

export async function deleteOrg(confirmedSlug: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not authenticated" };

  let orgSlug: string | null = null;
  let orgId: string | null = null;
  let isAdmin = false;

  await withUserDb(user.id, async (db) => {
    const [me] = await db.select().from(profiles).where(eq(profiles.id, user.id));
    if (!me) return;
    isAdmin = me.role === "admin";
    orgId = me.orgId;

    const [org] = await db.select().from(organizations).where(eq(organizations.id, me.orgId));
    if (org) orgSlug = org.slug;
  });

  if (!isAdmin) return { error: "Admin only" };
  if (!orgSlug) return { error: "Organization not found" };
  if (confirmedSlug !== orgSlug) return { error: "Slug does not match. Try again." };

  await withUserDb(user.id, async (db) => {
    await db.delete(organizations).where(eq(organizations.id, orgId!));
  });

  await supabase.auth.signOut();
  redirect("/login");
}
