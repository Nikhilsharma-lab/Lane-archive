import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { db } from "@/db";
import { profiles, organizations, workspaceMembers } from "@/db/schema";
import { eq, and, ne, isNull } from "drizzle-orm";
import { WorkspaceForm } from "@/components/settings/workspace-form";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { getStructuralRole, isStructuralAdmin, isBillingContact } from "@/lib/structural-role";
import { BillingContactTransfer } from "@/components/settings/billing-contact-transfer";

export default async function WorkspacePage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const [profile] = await db.select().from(profiles).where(eq(profiles.id, user.id));
  if (!profile) redirect("/login");
  const [org] = await db.select().from(organizations).where(eq(organizations.id, profile.orgId));
  if (!org) redirect("/login");
  const structuralRole = await getStructuralRole(user.id, profile.orgId);
  const isAdmin = isStructuralAdmin(structuralRole);
  const canTransferBC = await isBillingContact(user.id, profile.orgId);

  const otherMembers = await db
    .select({
      userId: workspaceMembers.userId,
      fullName: profiles.fullName,
      email: profiles.email,
    })
    .from(workspaceMembers)
    .innerJoin(profiles, eq(workspaceMembers.userId, profiles.id))
    .where(
      and(
        eq(workspaceMembers.workspaceId, profile.orgId),
        ne(workspaceMembers.userId, user.id),
        isNull(profiles.leftAt),
      ),
    );

  const [currentBillingContact] = await db
    .select({ fullName: profiles.fullName })
    .from(workspaceMembers)
    .innerJoin(profiles, eq(workspaceMembers.userId, profiles.id))
    .where(
      and(
        eq(workspaceMembers.workspaceId, profile.orgId),
        eq(workspaceMembers.isBillingContact, true),
      ),
    );

  return (
    <div className="max-w-lg space-y-8">
      <div>
        <h1 className="text-lg font-semibold text-foreground mb-1">Workspace</h1>
        <p className="text-sm text-muted-foreground">Your organization name, slug, and plan.</p>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Organization details</CardTitle>
          <CardDescription>
            {isAdmin
              ? "Update your workspace name and slug."
              : "Contact your admin to change workspace settings."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <WorkspaceForm org={{ name: org.name, slug: org.slug, plan: org.plan }} isAdmin={isAdmin} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Billing Contact</CardTitle>
          <CardDescription>
            {canTransferBC
              ? "You're the Billing Contact. Stripe invoices and org-deletion confirmation emails go to you. Transfer this designation to another admin if you're stepping down."
              : `${currentBillingContact?.fullName ?? "Someone"} is the current Billing Contact.`}
          </CardDescription>
        </CardHeader>
        {canTransferBC && (
          <CardContent>
            <BillingContactTransfer
              otherMembers={otherMembers}
              canTransferBC={canTransferBC}
              workspaceName={org.name}
            />
          </CardContent>
        )}
      </Card>
    </div>
  );
}
