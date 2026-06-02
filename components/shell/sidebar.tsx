// components/shell/sidebar.tsx
"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Home,
  Inbox,
  Layers,
  FileEdit,
  Bookmark,
  Lightbulb,
  Send,
  Search,
  ShieldCheck,
  BarChart3,
  Plus,
  Sparkles,
} from "lucide-react";
import { useState } from "react";
import { useSidebarData } from "@/hooks/use-sidebar-data";
import { TeamSection } from "@/components/nav/team-section";
import { NavBadge } from "@/components/nav/badge";
import { WorkspaceSwitcher } from "@/components/shell/workspace-switcher";
import type { AvailableWorkspace } from "@/lib/auth-context";

import {
  Sidebar as ShadcnSidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarSeparator,
} from "@/components/ui/sidebar";
import { Button } from "@/components/ui/button";

// ── Types ────────────────────────────────────────────────────────────────────

interface Props {
  user: { initials: string; name: string; role: string };
  userRole?: string;
  orgName: string;
  orgPlan: string;
  activeCount: number;
  inboxUnreadCount?: number;
  // Phase B.2 — workspace switcher data (resolved server-side in the
  // dashboard layout from withAuthContext.profile). currentOrgId may be
  // null in transient pre-bootstrap states; the switcher's solo branch
  // covers the empty-array case.
  currentOrgId?: string | null;
  availableWorkspaces?: AvailableWorkspace[];
}

// ── Nav Config ──────────────────────────────────────────────────────────────

const personalNav = [
  { href: "/dashboard", icon: Home, label: "Home" },
  { href: "/dashboard/inbox", icon: Inbox, label: "Inbox" },
  { href: "/dashboard/my-requests", icon: Layers, label: "My requests" },
  { href: "/dashboard/submitted", icon: Send, label: "Submitted by me" },
  { href: "/dashboard/drafts", icon: FileEdit, label: "My drafts" },
  { href: "/dashboard/saved", icon: Bookmark, label: "Saved" },
  { href: "/dashboard/ideas", icon: Lightbulb, label: "Ideas" },
] as const;

// ── Sidebar ──────────────────────────────────────────────────────────────────

export function Sidebar({
  user,
  userRole,
  orgName,
  orgPlan,
  activeCount,
  inboxUnreadCount,
  currentOrgId,
  availableWorkspaces,
}: Props) {
  const pathname = usePathname();
  const [showUpdates, setShowUpdates] = useState(false);

  // Fetch team data for Zone 3
  const { data: sidebarData } = useSidebarData();
  const teams = sidebarData?.teams ?? [];

  // Structural workspace role gating (workspace_members.role, NOT profiles.role)
  // per Lane's enum-overlap discipline (CLAUDE.md Part 19; WORKING-RULES.md
  // "Enum-overlap verification" sub-bullet codified at C4 close).
  const isWorkspaceAdmin =
    sidebarData?.workspace?.role === "owner" ||
    sidebarData?.workspace?.role === "admin";

  function isActive(href: string) {
    return href === "/dashboard"
      ? pathname === "/dashboard"
      : pathname.startsWith(href);
  }

  return (
    <ShadcnSidebar variant="inset">
      {/* ── Zone 1: Workspace Header ──────────────────────── */}
      <SidebarHeader>
        {/* Phase B.3 — WorkspaceSwitcher is now the sole header dropdown.
            The legacy SidebarHeader DropdownMenu (Settings / Members /
            Avatar / Theme / Logout) merged into the switcher's dropdown
            footer per Q-B-4 lock and B.2's TODO(B.3) marker. Solo-
            workspace users see all the legacy actions in the same
            dropdown (with the current workspace shown as a static
            label above the create-another CTA); multi-workspace users
            see the workspace list first, then the create-another CTA,
            then the legacy actions. Visual contract: the trigger tile
            still shows org initials + name + plan badge + active-count
            so single-workspace users don't perceive a regression. */}
        {currentOrgId && availableWorkspaces ? (
          <WorkspaceSwitcher
            currentOrgId={currentOrgId}
            workspaces={availableWorkspaces}
            orgName={orgName}
            orgPlan={orgPlan}
            activeCount={activeCount}
            user={user}
          />
        ) : null}

        {/* Search */}
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton className="text-muted-foreground">
              <Search className="size-4" />
              <span className="flex-1">Search...</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      {/* ── Scrollable Content ─────────────────────────────── */}
      <SidebarContent>
        {/* Zone 2: Personal */}
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>
              {/* Keystone action — step 1 of the loop. Deep-links to the
                  requests list with ?new=1, which auto-opens the intake modal
                  (see requests-client.tsx). Rendered above Home + accented so
                  creating a request is always discoverable. */}
              <SidebarMenuItem>
                <Link href="/dashboard/requests?new=1" className="contents">
                  <SidebarMenuButton
                    tooltip="New request"
                    className="text-primary font-medium"
                  >
                    <Plus />
                    <span>New request</span>
                  </SidebarMenuButton>
                </Link>
              </SidebarMenuItem>

              {personalNav.map((item) => (
                <SidebarMenuItem key={item.href}>
                  <Link href={item.href} className="contents">
                    <SidebarMenuButton
                      isActive={isActive(item.href)}
                      tooltip={item.label}
                    >
                      <item.icon />
                      <span>{item.label}</span>
                    </SidebarMenuButton>
                  </Link>
                  {item.label === "Inbox" && inboxUnreadCount ? (
                    <SidebarMenuBadge>
                      <NavBadge tier={2} value={inboxUnreadCount} />
                    </SidebarMenuBadge>
                  ) : null}
                  {item.label === "My requests" && sidebarData?.personal?.myRequests ? (
                    <SidebarMenuBadge>
                      <NavBadge tier={2} value={sidebarData.personal.myRequests} />
                    </SidebarMenuBadge>
                  ) : null}
                  {item.label === "Submitted by me" && sidebarData?.personal?.submittedByMe ? (
                    <SidebarMenuBadge>
                      <NavBadge tier={2} value={sidebarData.personal.submittedByMe} />
                    </SidebarMenuBadge>
                  ) : null}
                </SidebarMenuItem>
              ))}

              {/* Admin Overrides — gated on workspace_members.role IN ('owner','admin'). */}
              {/* Lands users on the gate-override admin page from Phase 6. */}
              {isWorkspaceAdmin && (
                <SidebarMenuItem>
                  <Link href="/dashboard/admin/overrides" className="contents">
                    <SidebarMenuButton
                      isActive={isActive("/dashboard/admin/overrides")}
                      tooltip="Overrides"
                    >
                      <ShieldCheck />
                      <span>Overrides</span>
                    </SidebarMenuButton>
                  </Link>
                </SidebarMenuItem>
              )}

              {/* Insights — admin/owner only (predicted-vs-actual + PM calibration). */}
              {/* Same structural-role gate as Overrides. */}
              {isWorkspaceAdmin && (
                <SidebarMenuItem>
                  <Link href="/dashboard/insights" className="contents">
                    <SidebarMenuButton
                      isActive={isActive("/dashboard/insights")}
                      tooltip="Insights"
                    >
                      <BarChart3 />
                      <span>Insights</span>
                    </SidebarMenuButton>
                  </Link>
                </SidebarMenuItem>
              )}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        {/* Zone 3: Teams */}
        {teams.length > 0 && (
          <>
            <SidebarSeparator />
            {teams.map((team, i) => (
              <TeamSection
                key={team.id}
                team={team}
                defaultOpen={i < 4}
              />
            ))}
          </>
        )}
      </SidebarContent>

      {/* ── Footer ─────────────────────────────────────────── */}
      <SidebarFooter>
        <SidebarSeparator />
        <div className="px-3 py-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setShowUpdates((v) => !v)}
            className="flex items-center gap-2 text-[11px] text-muted-foreground hover:text-sidebar-accent-foreground transition-colors w-full"
          >
            <Sparkles className="size-3.5" />
            <span>What&apos;s new</span>
          </Button>
          {showUpdates && (
            <div className="mt-2 rounded-lg border bg-popover p-3 text-popover-foreground shadow-md">
              <p className="text-xs font-medium mb-1">Latest updates</p>
              <p className="text-[11px] text-muted-foreground leading-relaxed">
                Turbopack enabled, query performance improved, dark mode refined.
              </p>
            </div>
          )}
        </div>
      </SidebarFooter>
    </ShadcnSidebar>
  );
}
