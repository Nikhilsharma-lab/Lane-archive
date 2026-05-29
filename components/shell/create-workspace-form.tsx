"use client";

import { useState, useTransition } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { createAnotherWorkspace } from "@/app/actions/create-another-workspace";

// Phase B.3 — create-another-workspace form.
//
// Spec: 2026-05-27-org-roles-architecture-design.md (Multi-org model)
// Plan: 2026-05-28-phase-b-multi-org.md (Task 3.3)
//
// Lightweight modal: workspace-name input + submit. The action handles
// the heavy lifting (bootstrap RPC + active-org flip + redirect to
// /onboarding for the new workspace). On submit success the action
// throws NEXT_REDIRECT, so the form never sees a "success" return —
// only errors. On submit error the form re-enables for retry.

interface Props {
  open: boolean;
  onDismiss: () => void;
}

export function CreateWorkspaceForm({ open, onDismiss }: Props) {
  const [workspaceName, setWorkspaceName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const result = await createAnotherWorkspace({
        workspaceName,
      });
      // Happy path: action redirects, this code never runs. Error path:
      // the action returned {error}; surface it inline so the user can
      // adjust the name and retry.
      if (result && "error" in result) {
        setError(result.error);
      }
    });
  }

  function handleOpenChange(next: boolean) {
    if (!next) {
      setWorkspaceName("");
      setError(null);
      onDismiss();
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent size="md" data-testid="create-workspace-form-modal">
        <DialogHeader>
          <DialogTitle>Create a new workspace</DialogTitle>
          <DialogDescription>
            Give your new workspace a name. You can change it later from
            workspace settings.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="newWorkspaceName">Workspace name</Label>
            <Input
              id="newWorkspaceName"
              name="newWorkspaceName"
              type="text"
              required
              maxLength={50}
              minLength={2}
              placeholder="Acme Client Project"
              value={workspaceName}
              onChange={(e) => setWorkspaceName(e.target.value)}
              disabled={isPending}
              autoFocus
              data-testid="create-workspace-name-input"
            />
          </div>
          {error && (
            <Alert variant="destructive">
              <AlertDescription data-testid="create-workspace-error">
                {error}
              </AlertDescription>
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
              type="submit"
              disabled={isPending || workspaceName.trim().length < 2}
              data-testid="create-workspace-submit"
            >
              {isPending ? "Creating workspace..." : "Create workspace"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
