// components/shell/workspace-switcher.tsx
"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useTheme } from "next-themes";
import {
  Building2,
  Check,
  ChevronsUpDown,
  LogOut,
  Moon,
  Plus,
  Settings,
  Sun,
  UserPlus,
} from "lucide-react";
import { setActiveOrg } from "@/app/actions/active-org";
import { logout } from "@/app/actions/auth";
import type { AvailableWorkspace } from "@/lib/auth-context";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  SidebarMenu,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/ui/spinner";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  MultiOrgModal,
  hasSeenMultiOrgExplainer,
} from "@/components/shell/multi-org-modal";
import { CreateWorkspaceForm } from "@/components/shell/create-workspace-form";

// Phase B.2 + B.3 — multi-org workspace switcher + merged sidebar header
// dropdown (legacy SidebarHeader DropdownMenu collapsed in B.3 per
// Q-B-4 lock and B.2's TODO marker).
//
// Spec: 2026-05-27-org-roles-architecture-design.md (Multi-org model)
// Plans:
//   - 2026-05-28-phase-b-multi-org.md (Task 2.2 — switcher; Task 3.2-3.3,
//     3.6 — modal + form + legacy merge)
//
// Dropdown structure (after B.3 merge):
//   Solo user (1 workspace):
//     [Workspace label (static)]
//     [Separator]
//     [+ Create another workspace]
//     [Separator]
//     [Settings] [Invite members] [Avatar + name] [Theme toggle] [Logout]
//
//   Multi user (≥2 workspaces):
//     [Workspace A]
//     [Workspace B]
//     ...
//     [Separator]
//     [+ Create another workspace]
//     [Separator]
//     [Settings] [Invite members] [Avatar + name] [Theme toggle] [Logout]
//
// The trigger always renders the rich org-header tile that the legacy
// SidebarHeader had (org initials + name + plan badge + active count) so
// the visual shape of the sidebar doesn't regress for solo users.

interface Props {
  currentOrgId: string;
  workspaces: AvailableWorkspace[];
  orgName: string;
  orgPlan: string;
  activeCount: number;
  user: { initials: string; name: string };
}

function roleLabel(role: AvailableWorkspace["role"]): string {
  return role.charAt(0).toUpperCase() + role.slice(1);
}

export function WorkspaceSwitcher({
  currentOrgId,
  workspaces,
  orgName,
  orgPlan,
  activeCount,
  user,
}: Props) {
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const [showExplainer, setShowExplainer] = useState(false);
  const [showCreateForm, setShowCreateForm] = useState(false);

  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  // Gate the Sun/Moon theme-label swap until after hydration to avoid an
  // SSR/client mismatch (resolvedTheme is undefined on the server).
  useEffect(() => setMounted(true), []);

  const current = workspaces.find((w) => w.id === currentOrgId);
  // Fallback when the cookie / DB has self-healed to a workspace this
  // render does not yet know about (race between two server roundtrips).
  // We render the bare org id rather than crashing; next render will catch up.
  const currentName = current?.name ?? orgName;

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

  function handleCreateAnotherClick() {
    // First-time → explainer modal. Returning user → straight to form.
    if (hasSeenMultiOrgExplainer()) {
      setShowCreateForm(true);
    } else {
      setShowExplainer(true);
    }
  }

  function handleExplainerContinue() {
    setShowExplainer(false);
    setShowCreateForm(true);
  }

  const isMulti = workspaces.length >= 2;

  return (
    <>
      <SidebarMenu>
        <SidebarMenuItem>
          <DropdownMenu>
            {/*
              Base UI's DropdownMenuTrigger renders a button and merges into
              the element passed to its `render` prop. The trigger's render
              target must be a PLAIN element — NOT another Base UI render-based
              component. The original code nested a SidebarMenuButton (which is
              itself built on Base UI `useRender`) inside the trigger; that
              double-useRender composition threw Base UI error #31 → white-screen
              crash on open. A first fix attempt (passing SidebarMenuButton via
              `render`) kept the same double-render and still crashed.

              Correct fix (matches the working group-by-dropdown.tsx pattern):
              render a plain <button> styled like the sidebar tile, with the
              content as the trigger's children. No nested render-component.
            */}
            <DropdownMenuTrigger
              disabled={isPending}
              data-testid="workspace-switcher-trigger"
              className="flex w-full items-center gap-3 overflow-hidden rounded-[calc(var(--radius-sm)+2px)] p-2 h-12 text-left outline-hidden transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring disabled:pointer-events-none disabled:opacity-50"
            >
              <div className="flex size-7 items-center justify-center rounded-md bg-primary text-primary-foreground text-[11px] font-bold shrink-0">
                {currentName.charAt(0).toUpperCase()}
              </div>
              <div className="flex flex-col gap-0.5 leading-none">
                <span className="font-semibold text-sm tracking-tight">
                  {currentName}
                </span>
                <span className="flex items-center gap-1.5">
                  <Badge
                    variant="outline"
                    className="h-4 text-[9px] px-1.5 font-mono"
                  >
                    {orgPlan}
                  </Badge>
                  <span className="text-[10px] text-muted-foreground font-mono">
                    {activeCount} active
                  </span>
                </span>
              </div>
              {isPending ? (
                <Spinner className="ml-auto size-4 text-muted-foreground" />
              ) : (
                <ChevronsUpDown className="ml-auto size-4 text-muted-foreground" />
              )}
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              side="bottom"
              sideOffset={4}
              className="min-w-[16rem]"
            >
              {/* Solo branch: show current workspace as a static, non-
                  interactive label so the dropdown still communicates
                  "this is your workspace" before listing the legacy items.
                  Multi branch: show all workspaces with switcher behavior. */}
              {isMulti ? (
                workspaces.map((ws) => {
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
                })
              ) : (
                // DropdownMenuLabel maps to Base UI's Menu.GroupLabel, which
                // MUST be inside a Menu.Group — otherwise it throws Base UI
                // error #31 ("MenuGroupContext is missing") and white-screens.
                // This fired on the solo-user branch (the common case). Wrap
                // the label in DropdownMenuGroup to provide the required context.
                <DropdownMenuGroup>
                  <DropdownMenuLabel
                    data-testid="workspace-switcher-solo-label"
                    className="flex items-center gap-2 text-xs text-muted-foreground"
                  >
                    <Building2 className="size-3.5 shrink-0" />
                    <span className="truncate" title={currentName}>
                      {currentName}
                    </span>
                  </DropdownMenuLabel>
                </DropdownMenuGroup>
              )}

              <DropdownMenuSeparator />

              <DropdownMenuItem
                onClick={handleCreateAnotherClick}
                data-testid="workspace-switcher-create-another"
                className="gap-2"
              >
                <Plus className="size-3.5 shrink-0" />
                Create another workspace
              </DropdownMenuItem>

              <DropdownMenuSeparator />

              {/* Legacy SidebarHeader items merged here per Q-B-4 lock. */}
              <DropdownMenuItem>
                <Link
                  href="/settings"
                  className="flex items-center gap-2 w-full"
                >
                  <Settings className="size-3.5" />
                  Settings
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem>
                <Link
                  href="/settings/members?invite=1"
                  className="flex items-center gap-2 w-full"
                >
                  <UserPlus className="size-3.5" />
                  Invite and manage members
                </Link>
              </DropdownMenuItem>

              <DropdownMenuSeparator />

              <DropdownMenuItem>
                <div className="flex items-center gap-2.5 w-full">
                  <Avatar className="size-5 shrink-0">
                    <AvatarFallback className="text-[8px] font-semibold">
                      {user.initials}
                    </AvatarFallback>
                  </Avatar>
                  <span className="text-xs truncate">{user.name}</span>
                </div>
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() =>
                  setTheme(resolvedTheme === "dark" ? "light" : "dark")
                }
              >
                {mounted && resolvedTheme === "dark" ? (
                  <Sun className="size-3.5" />
                ) : (
                  <Moon className="size-3.5" />
                )}
                {mounted && resolvedTheme === "dark" ? "Light mode" : "Dark mode"}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="text-destructive"
                onClick={async () => {
                  await logout();
                }}
              >
                <LogOut className="size-3.5" />
                Log out
              </DropdownMenuItem>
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

      <MultiOrgModal
        open={showExplainer}
        onDismiss={() => setShowExplainer(false)}
        onContinue={handleExplainerContinue}
      />
      <CreateWorkspaceForm
        open={showCreateForm}
        onDismiss={() => setShowCreateForm(false)}
      />
    </>
  );
}
