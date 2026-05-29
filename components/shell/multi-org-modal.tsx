"use client";

import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";

// Phase B.3 — one-time multi-org explainer modal.
//
// Spec: 2026-05-27-org-roles-architecture-design.md (Multi-org model)
// Plan: 2026-05-28-phase-b-multi-org.md (Task 3.2)
//
// Renders the first time a user clicks "+ Create another workspace" in
// the WorkspaceSwitcher dropdown. Seen-state is tracked in a long-lived
// cookie (lane_seen_multi_org_explainer) — pure UX state, no DB write
// needed. On "Got it..." the parent flips the cookie + opens the
// create-workspace form. Subsequent clicks bypass this modal entirely.

export const MULTI_ORG_SEEN_COOKIE = "lane_seen_multi_org_explainer";

// 10 years — effectively permanent. Don't re-explain to returning users.
const TEN_YEARS_SECONDS = 10 * 365 * 24 * 60 * 60;

export function markMultiOrgExplainerSeen(): void {
  document.cookie =
    `${MULTI_ORG_SEEN_COOKIE}=true; max-age=${TEN_YEARS_SECONDS}; path=/; SameSite=Lax`;
}

export function hasSeenMultiOrgExplainer(): boolean {
  if (typeof document === "undefined") return false;
  const match = document.cookie.match(
    new RegExp(`(?:^|; )${MULTI_ORG_SEEN_COOKIE}=([^;]*)`),
  );
  return match?.[1] === "true";
}

interface Props {
  open: boolean;
  onDismiss: () => void;
  onContinue: () => void;
}

export function MultiOrgModal({ open, onDismiss, onContinue }: Props) {
  function handleContinue() {
    markMultiOrgExplainerSeen();
    onContinue();
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onDismiss();
      }}
    >
      <DialogContent
        size="md"
        data-testid="multi-org-explainer-modal"
      >
        <DialogHeader>
          <DialogTitle>Creating another workspace</DialogTitle>
          <DialogDescription>
            {/* Verbatim from plan Task 3.2 body text (spec lines 196-198). */}
            Each workspace is fully isolated &mdash; separate members,
            requests, billing, settings. Agencies use multiple workspaces
            for client work. Most people only ever need one.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            onClick={handleContinue}
            data-testid="multi-org-explainer-continue"
          >
            Got it, create new workspace
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
