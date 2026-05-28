// components/shell/workspace-switcher.tsx
"use client";

import { useState, useTransition } from "react";
import { Building2, Check, ChevronsUpDown } from "lucide-react";
import { setActiveOrg } from "@/app/actions/active-org";
import type { AvailableWorkspace } from "@/lib/auth-context";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/ui/spinner";

// Phase B.2 — multi-org workspace switcher.
//
// Spec: 2026-05-27-org-roles-architecture-design.md (Multi-org model)
// Plan: 2026-05-28-phase-b-multi-org.md (Task 2.2)
//
// onClick fires the Phase B.1 setActiveOrg server action, which flips
// profiles.last_active_workspace_id + the lane_active_workspace cookie
// in that order (rationale in app/actions/active-org.ts header) and
// calls revalidatePath('/dashboard', 'layout') so the layout re-renders
// with the new orgId resolved through withAuthContext.
//
// Single-workspace UX: when availableWorkspaces.length === 1, render a
// non-interactive label (no chevron, no dropdown). The switcher exists
// only for multi-org users; solo-workspace users see a static label so
// the sidebar shape matches the prior single-workspace experience.
//
// The "+ Create another workspace" CTA is intentionally NOT included in
// this component — that ships in Phase B.3 (plan Task 3.1+).

interface Props {
  currentOrgId: string;
  workspaces: AvailableWorkspace[];
}

function roleLabel(role: AvailableWorkspace["role"]): string {
  // Capitalize for display; underlying enum stays lowercase.
  return role.charAt(0).toUpperCase() + role.slice(1);
}

export function WorkspaceSwitcher({ currentOrgId, workspaces }: Props) {
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const current = workspaces.find((w) => w.id === currentOrgId);
  // Fallback when the cookie / DB has self-healed to a workspace this
  // render does not yet know about (race between two server roundtrips).
  // We render the bare org id rather than crashing; next render will catch up.
  const currentName = current?.name ?? "Workspace";

  // Solo-workspace mode: static label, no interactivity. Visual shape
  // matches the existing org-header pill so the sidebar doesn't shift.
  if (workspaces.length <= 1) {
    return (
      <SidebarMenu>
        <SidebarMenuItem>
          <div
            data-testid="workspace-switcher-solo"
            className="flex items-center gap-2 px-2 py-1.5 text-xs text-muted-foreground"
          >
            <Building2 className="size-3.5 shrink-0" />
            <span className="truncate" title={currentName}>
              {currentName}
            </span>
          </div>
        </SidebarMenuItem>
      </SidebarMenu>
    );
  }

  function handleSelect(workspaceId: string) {
    if (workspaceId === currentOrgId) return;
    setError(null);
    startTransition(async () => {
      const result = await setActiveOrg({ workspaceId });
      if ("error" in result) {
        setError(result.error);
      }
      // On success: revalidatePath('/dashboard', 'layout') in the
      // action triggers the layout (and this client component's
      // server-rendered props) to refresh with the new orgId.
    });
  }

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger
            disabled={isPending}
            data-testid="workspace-switcher-trigger"
          >
            <SidebarMenuButton
              size="sm"
              className="gap-2"
              render={<div />}
            >
              <Building2 className="size-3.5 shrink-0" />
              <span className="flex-1 truncate text-left text-xs font-medium">
                {currentName}
              </span>
              {isPending ? (
                <Spinner className="size-3.5 shrink-0" />
              ) : (
                <ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground" />
              )}
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            side="bottom"
            sideOffset={4}
            className="min-w-[14rem]"
          >
            {workspaces.map((ws) => {
              const isCurrent = ws.id === currentOrgId;
              return (
                <DropdownMenuItem
                  key={ws.id}
                  data-testid={`workspace-switcher-item-${ws.slug}`}
                  data-current={isCurrent || undefined}
                  disabled={isCurrent || isPending}
                  onClick={() => handleSelect(ws.id)}
                  className="gap-2"
                >
                  <Building2 className="size-3.5 shrink-0" />
                  <span className="flex-1 truncate">{ws.name}</span>
                  <Badge
                    variant="outline"
                    className="h-4 px-1.5 text-[9px] font-mono"
                  >
                    {roleLabel(ws.role)}
                  </Badge>
                  {isCurrent ? (
                    <Check className="size-3.5 shrink-0 text-muted-foreground" />
                  ) : null}
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>
        {error ? (
          <p
            role="alert"
            data-testid="workspace-switcher-error"
            className="mt-1 px-2 text-[10px] text-destructive"
          >
            {error}
          </p>
        ) : null}
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
