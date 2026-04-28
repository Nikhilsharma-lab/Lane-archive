import { Suspense } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { ensureBootstrapped } from "@/app/actions/auth";
import { db } from "@/db";
import { profiles, requests, organizations, publishedViews, notifications, workspaceMembers } from "@/db/schema";
import { eq, and, sql, isNull, lte, or } from "drizzle-orm";
import { RequestsProvider } from "@/context/requests-context";
import { HotkeysProvider } from "@/components/shell/hotkeys-provider";
import { Sidebar } from "@/components/shell/sidebar";
import { DetailDock } from "@/components/shell/detail-dock";
import { StickyPad } from "@/components/stickies/sticky-pad";
import { SidebarProvider, SidebarInset } from "@/components/ui/sidebar";
import type { Request } from "@/db/schema";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  let orgRequests: Request[] = [];
  let userPinnedViews: any[] = [];
  let inboxUnreadCount = 0;
  let userId = "";
  let profileRole = "member";
  let isTestUser = false;
  let userName = "";
  let userInitials = "";
  let orgName = "Lane";
  let orgPlan = "FREE";
  let needsOnboarding = false;
  let needsWorkspaceSetup = false;

  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();

    if (user) {
      userId = user.id;

      // §5.6 partial_signup recovery — runs before profile fetch.
      // If status flips to needs_workspace_setup, we set the flag and
      // redirect after the try/catch (redirect() throws, which the
      // catch would swallow — same pattern as needsOnboarding below).
      const bootstrapStatus = await ensureBootstrapped(user.id);
      if (bootstrapStatus.status === "needs_workspace_setup") {
        needsWorkspaceSetup = true;
      }

      const [profile] = await db
        .select()
        .from(profiles)
        .where(eq(profiles.id, user.id));

      if (profile) {
        // Onboarding gate — runs before the heavy parallel queries below.
        // If needsOnboarding flips true, we skip those queries and redirect
        // after the try/catch (redirect() throws, which the catch would swallow).
        const [membership] = await db
          .select({ onboardedAt: workspaceMembers.onboardedAt })
          .from(workspaceMembers)
          .where(
            and(
              eq(workspaceMembers.workspaceId, profile.orgId),
              eq(workspaceMembers.userId, user.id)
            )
          );
        if (!membership || !membership.onboardedAt) {
          needsOnboarding = true;
        }

        profileRole = profile.role ?? "member";
        isTestUser = profile.email === "hi.nikhilsharma@gmail.com";
        userName = profile.fullName ?? user.email?.split("@")[0] ?? "";
        userInitials = userName
          .split(" ")
          .map((w) => w[0])
          .join("")
          .toUpperCase()
          .slice(0, 2);

        const [org] = await db
          .select()
          .from(organizations)
          .where(eq(organizations.id, profile.orgId));
        if (org) {
          orgName = org.name ?? "Lane";
          orgPlan = (org as Record<string, unknown>).plan as string ?? "FREE";
        }

        const now = new Date();

        if (!needsOnboarding) {
        const [orgRequestsResult, pinnedViewsResult, unreadResult] = await Promise.allSettled([
          db.select().from(requests).where(eq(requests.orgId, profile.orgId)),
          db
            .select({
              id: publishedViews.id,
              name: publishedViews.name,
              viewType: publishedViews.viewType,
              filters: publishedViews.filters,
              groupBy: publishedViews.groupBy,
              viewMode: publishedViews.viewMode,
            })
            .from(publishedViews)
            .where(
              and(
                eq(publishedViews.orgId, profile.orgId),
                eq(publishedViews.isActive, true),
                sql`${publishedViews.pinnedBy} @> ${JSON.stringify([user.id])}::jsonb`
              )
            ),
          db
            .select({ value: sql<number>`count(*)::int` })
            .from(notifications)
            .where(
              and(
                eq(notifications.recipientId, user.id),
                isNull(notifications.archivedAt),
                isNull(notifications.readAt),
                or(
                  isNull(notifications.snoozedUntil),
                  lte(notifications.snoozedUntil, now)
                )
              )
            ),
        ]);

        orgRequests = orgRequestsResult.status === "fulfilled" ? orgRequestsResult.value : [];
        userPinnedViews = pinnedViewsResult.status === "fulfilled" ? pinnedViewsResult.value : [];
        inboxUnreadCount = unreadResult.status === "fulfilled" ? unreadResult.value[0].value : 0;
        }
      }
    }
  } catch {
    // Pages handle auth redirects themselves
  }

  if (needsWorkspaceSetup) {
    redirect("/signup?recovery=needs_setup");
  }

  if (needsOnboarding) {
    redirect("/onboarding");
  }

  const activeCount = orgRequests.filter(
    (r) => !["completed", "shipped"].includes(r.status)
  ).length;

  return (
    <RequestsProvider requests={orgRequests}>
      <HotkeysProvider>
          <SidebarProvider>
            <Sidebar
              user={{ initials: userInitials || "U", name: userName || "User", role: profileRole === "lead" ? "Lead · Design" : profileRole }}
              userRole={profileRole}
              orgName={orgName}
              orgPlan={orgPlan}
              activeCount={activeCount}
              inboxUnreadCount={inboxUnreadCount}
            />
            <SidebarInset>
              {children}
            </SidebarInset>
            <Suspense>
              <DetailDock profileRole={profileRole} isTestUser={isTestUser} />
            </Suspense>
            <StickyPad />
          </SidebarProvider>
        </HotkeysProvider>
    </RequestsProvider>
  );
}
