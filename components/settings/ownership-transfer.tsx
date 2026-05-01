"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { NativeSelect } from "@/components/ui/native-select";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { transferOwnership } from "@/app/actions/ownership";

// Spec drift from §9.4: spec calls for a two-step modal sequence (checkbox
// in modal 1 + second confirmation modal). We ship a single modal with
// dropdown + checkbox + confirm button. Same intent (comprehension + intent
// gates), simpler UX, matches industry standard (Linear, Notion, Figma).

interface MemberOption {
  userId: string;
  fullName: string;
  email: string;
}

interface Props {
  otherMembers: MemberOption[];
  isOwner: boolean;
  workspaceName: string;
}

export function OwnershipTransfer({
  otherMembers,
  isOwner,
  workspaceName,
}: Props) {
  const [open, setOpen] = useState(false);
  const [selectedUserId, setSelectedUserId] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  // Defense-in-depth guardrail: page also gates on isOwner, but the
  // component refuses to render its UI under any caller misconfiguration.
  if (!isOwner) {
    return null;
  }

  // Spec §9.5 case 4: pre-empt modal open with inline message.
  if (otherMembers.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        You need at least one other workspace member before you can transfer
        ownership.{" "}
        <Link
          href="/settings/members"
          className="text-foreground underline hover:no-underline"
        >
          Invite someone first
        </Link>
        .
      </p>
    );
  }

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const formData = new FormData(e.currentTarget);
    startTransition(async () => {
      const result = await transferOwnership(formData);
      // On success: server redirects to /dashboard; client never sees a
      // resolved success value. Only need to handle error branch.
      if (result?.error) setError(result.error);
    });
  }

  function handleOpenChange(nextOpen: boolean) {
    if (!nextOpen) {
      setSelectedUserId("");
      setConfirmed(false);
      setError(null);
    }
    setOpen(nextOpen);
  }

  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        Transfer ownership
      </Button>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>Transfer workspace ownership</DialogTitle>
            <DialogDescription>
              The new owner will have full control over {workspaceName},
              including billing, settings, and member management. You will
              become an admin and can be removed by the new owner.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="newOwnerUserId">New owner</Label>
              <NativeSelect
                id="newOwnerUserId"
                name="newOwnerUserId"
                value={selectedUserId}
                onChange={(e) => setSelectedUserId(e.target.value)}
                className="w-full"
                required
              >
                <option value="">Choose a workspace member</option>
                {otherMembers.map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {m.fullName} ({m.email})
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="flex items-start gap-2.5">
              <Checkbox
                id="confirm"
                checked={confirmed}
                onCheckedChange={(checked) => setConfirmed(!!checked)}
              />
              <Label
                htmlFor="confirm"
                className="font-normal text-muted-foreground leading-tight"
              >
                I understand I will no longer be the owner of this workspace.
              </Label>
            </div>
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
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={!selectedUserId || !confirmed || isPending}
              >
                {isPending ? "Transferring..." : "Transfer ownership"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
