import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { db } from "@/db";
import { profiles, invites, workspaceMembers } from "@/db/schema";
import { eq, and, isNull, gt, sql } from "drizzle-orm";
import { MembersList } from "@/components/settings/members-list";
import { PendingInvites } from "@/components/settings/pending-invites";
import { Separator } from "@/components/ui/separator";
import { getStructuralRole, isStructuralAdmin } from "@/lib/structural-role";

export default async function MembersPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const [profile] = await db.select().from(profiles).where(eq(profiles.id, user.id));
  if (!profile) redirect("/login");
  const structuralRole = await getStructuralRole(user.id, profile.orgId);
  const isAdmin = isStructuralAdmin(structuralRole);

  // Members query: join profiles ↔ workspace_members to expose the
  // structural role (workspace_members.role) — the permission-relevant
  // value — instead of the functional role (profiles.role). innerJoin
  // excludes left users (their workspace_members row is deleted by C4
  // leaveWorkspace/removeMember). isNull(profiles.leftAt) is defensive:
  // Lane's membership invariants are application-enforced (spec §4.4),
  // so a partial-state row (leftAt set but workspace_members row
  // un-deleted) shouldn't surface as a phantom member here.
  const members = await db
    .select({
      id: profiles.id,
      fullName: profiles.fullName,
      email: profiles.email,
      avatarUrl: profiles.avatarUrl,
      structuralRole: workspaceMembers.role,
    })
    .from(profiles)
    .innerJoin(
      workspaceMembers,
      and(
        eq(workspaceMembers.userId, profiles.id),
        eq(workspaceMembers.workspaceId, profile.orgId),
      ),
    )
    .where(and(eq(profiles.orgId, profile.orgId), isNull(profiles.leftAt)));

  // Pending invites: only un-accepted, un-expired invites per spec §6.5.
  const pendingInvites = await db
    .select()
    .from(invites)
    .where(
      and(
        eq(invites.orgId, profile.orgId),
        isNull(invites.acceptedAt),
        gt(invites.expiresAt, sql`now()`),
      ),
    );

  return (
    <div className="max-w-2xl space-y-8">
      <div>
        <h1 className="text-lg font-semibold text-foreground mb-1">Members</h1>
        <p className="text-sm text-muted-foreground">Manage your team members and pending invites.</p>
      </div>
      <MembersList
        members={members}
        currentUserId={user.id}
        isAdmin={isAdmin}
      />
      <Separator />
      <PendingInvites
        invites={pendingInvites.map((i) => ({ id: i.id, email: i.email, role: i.role, expiresAt: i.expiresAt }))}
        isAdmin={isAdmin}
      />
    </div>
  );
}
