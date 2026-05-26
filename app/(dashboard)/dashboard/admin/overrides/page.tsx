import { redirect } from "next/navigation";
import { eq, and, isNull, desc } from "drizzle-orm";
import { createClient } from "@/lib/supabase/server";
import { withUserDb } from "@/db/user";
import {
  gateOverrideRequests,
  profiles,
  workspaceMembers,
} from "@/db/schema";
import { OverrideRequestRow } from "@/components/admin/override-request-row";

export default async function OverridesPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const data = await withUserDb(user.id, async (db) => {
    const [profile] = await db
      .select()
      .from(profiles)
      .where(eq(profiles.id, user.id));
    if (!profile?.orgId) return null;

    // Role gate: workspace_members.role (NOT profiles.role) per Lane's
    // dual-enum discipline (CLAUDE.md Part 19, WORKING-RULES.md
    // "Enum-overlap verification" sub-bullet codified at C4 close).
    const [membership] = await db
      .select({ role: workspaceMembers.role })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, profile.orgId),
          eq(workspaceMembers.userId, user.id),
        ),
      );
    if (!membership || (membership.role !== "owner" && membership.role !== "admin")) {
      return null;
    }

    const pending = await db
      .select({
        id: gateOverrideRequests.id,
        originalTitle: gateOverrideRequests.originalTitle,
        originalDescription: gateOverrideRequests.originalDescription,
        aiExtractedProblem: gateOverrideRequests.aiExtractedProblem,
        aiClassification: gateOverrideRequests.aiClassification,
        createdAt: gateOverrideRequests.createdAt,
        requesterEmail: profiles.email,
      })
      .from(gateOverrideRequests)
      .leftJoin(profiles, eq(gateOverrideRequests.requesterUserId, profiles.id))
      .where(
        and(
          eq(gateOverrideRequests.workspaceId, profile.orgId),
          isNull(gateOverrideRequests.resolvedAt),
        ),
      )
      .orderBy(desc(gateOverrideRequests.createdAt));

    return { pending };
  });

  if (!data) redirect("/dashboard");

  return (
    <div className="container mx-auto py-8 max-w-3xl space-y-4">
      <div>
        <h1 className="text-2xl font-bold">Pending overrides</h1>
        <p className="text-sm text-muted-foreground">
          Requests that didn&apos;t pass the AI intake gate and need admin review.
        </p>
      </div>
      {data.pending.length === 0 ? (
        <div className="rounded-md border p-8 text-center text-muted-foreground">
          No pending override requests.
        </div>
      ) : (
        <div className="space-y-3">
          {data.pending.map((row) => (
            <OverrideRequestRow key={row.id} override={row} />
          ))}
        </div>
      )}
    </div>
  );
}
