"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { leaveWorkspace } from "@/app/actions/members";

// Spec §10.4 step 2 modal body — verbatim from user-flows-spec.md, no
// paraphrasing, no Lane voice adaptation. Locked at PART 0 Q-D3-2.
//
// Spec §10.5 owner-blocked branch: workspace owners must transfer
// ownership before leaving. Renders an inline message + Transfer link
// in lieu of the leave button (no dialog opens for the owner case).

interface Props {
  isOwner: boolean;
  workspaceName: string;
}

export function LeaveWorkspace({ isOwner, workspaceName }: Props) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  // Spec §10.5: owner cannot leave; show inline message with transfer link.
  // The leaveWorkspace action ALSO blocks owner at the server (defense in
  // depth) — this UI guard prevents the modal from opening at all so the
  // user gets immediate, clear feedback rather than a generic action error.
  if (isOwner) {
    return (
      <p className="text-sm text-muted-foreground">
        You&apos;re the workspace owner.{" "}
        <Link
          href="/settings/workspace"
          className="text-foreground underline hover:no-underline"
        >
          Transfer ownership
        </Link>{" "}
        before leaving.
      </p>
    );
  }

  function handleOpenChange(next: boolean) {
    if (!next) setError(null);
    setOpen(next);
  }

  function handleSubmit() {
    setError(null);
    startTransition(async () => {
      const result = await leaveWorkspace(new FormData());
      // Success path: action redirects to /signup; client never reaches
      // post-await code on success. Only error branch returns here.
      if (result?.error) setError(result.error);
    });
  }

  return (
    <>
      <Button variant="destructive" onClick={() => setOpen(true)}>
        Leave workspace
      </Button>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Leave {workspaceName}?</DialogTitle>
            <DialogDescription>
              You&apos;ll lose access to all Requests, ideas, and comments. Your
              historical activity stays — teammates will see your name marked
              as &quot;(no longer on team)&quot;. You can&apos;t undo this.
            </DialogDescription>
          </DialogHeader>
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => handleOpenChange(false)}
              disabled={isPending}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={handleSubmit}
              disabled={isPending}
            >
              {isPending ? "Leaving..." : "Leave workspace"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
