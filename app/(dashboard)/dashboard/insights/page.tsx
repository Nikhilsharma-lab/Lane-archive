import { redirect } from "next/navigation";
import { eq, and } from "drizzle-orm";
import { createClient } from "@/lib/supabase/server";
import { withUserDb } from "@/db/user";
import { profiles, workspaceMembers } from "@/db/schema";
import { InsightsShell } from "@/components/insights/insights-shell";

export default async function InsightsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  // Role gate: workspace_members.role (structural), NOT profiles.role — per
  // Lane's dual-enum discipline (CLAUDE.md Part 19, WORKING-RULES.md
  // "Enum-overlap verification"). Mirrors app/(dashboard)/dashboard/admin/
  // overrides/page.tsx so the page-level gate matches the sidebar gate.
  const allowed = await withUserDb(user.id, async (db) => {
    const [profile] = await db
      .select()
      .from(profiles)
      .where(eq(profiles.id, user.id));
    if (!profile?.orgId) return false;

    const [membership] = await db
      .select({ role: workspaceMembers.role })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, profile.orgId),
          eq(workspaceMembers.userId, user.id),
        ),
      );
    return !!membership && (membership.role === "owner" || membership.role === "admin");
  });

  if (!allowed) redirect("/dashboard");

  // The three panels (DigestPanel, PmCalibration, DesignRoi) fetch their own
  // data client-side. The digest is an AI call gated behind a "Generate"
  // button (user-triggered, expensive), so we deliberately do NOT server-fetch
  // initialDigest — that would run an LLM call on every page load.
  return (
    <div className="container mx-auto py-8 max-w-3xl space-y-8">
      <div>
        <h1 className="text-2xl font-bold">Insights</h1>
        <p className="text-sm text-muted-foreground">
          Predicted-vs-actual impact, PM calibration, and design ROI across the workspace.
        </p>
      </div>
      <InsightsShell />
    </div>
  );
}
