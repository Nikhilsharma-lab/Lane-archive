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
import { transferBillingContact } from "@/app/actions/billing-contact";

// Phase A.4 — Billing Contact transfer UI (replaces ownership-transfer.tsx).
//
// Under the new org/roles model (spec 768fdc1, migration 0024), the Owner
// permission tier is gone — all elevated permissions are Admin. What remains
// is the single "Billing Contact" designation, which determines where Stripe
// invoices and org-deletion confirmation emails go. The caller stays Admin
// after the transfer; only the BC flag moves to the target user.

interface MemberOption {
  userId: string;
  fullName: string;
  email: string;
}

interface Props {
  otherMembers: MemberOption[];
  canTransferBC: boolean;
  workspaceName: string;
}

export function BillingContactTransfer({
  otherMembers,
  canTransferBC,
  workspaceName,
}: Props) {
  const [open, setOpen] = useState(false);
  const [selectedUserId, setSelectedUserId] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  // Defense-in-depth guardrail: page also gates on canTransferBC, but the
  // component refuses to render its UI under any caller misconfiguration.
  if (!canTransferBC) {
    return null;
  }

  // Pre-empt modal open with inline message when no other workspace admins
  // exist to receive the BC designation.
  if (otherMembers.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        You need at least one other workspace admin before you can transfer
        the Billing Contact.{" "}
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
    startTransition(async () => {
      const result = await transferBillingContact({
        newBillingContactUserId: selectedUserId,
      });
      // On success: revalidate fires server-side; component remains mounted.
      // Reset local state and close modal so the user sees the refreshed page.
      if ("error" in result) {
        setError(result.error);
        return;
      }
      setOpen(false);
      setSelectedUserId("");
      setConfirmed(false);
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
        Transfer Billing Contact
      </Button>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>Transfer Billing Contact</DialogTitle>
            <DialogDescription>
              Move the Billing Contact designation for {workspaceName} to
              another admin. Stripe invoices and org-deletion confirmation
              emails will go to them after the transfer. You stay an admin.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="newBillingContactUserId">New Billing Contact</Label>
              <NativeSelect
                id="newBillingContactUserId"
                name="newBillingContactUserId"
                value={selectedUserId}
                onChange={(e) => setSelectedUserId(e.target.value)}
                className="w-full"
                required
              >
                <option value="">Choose a workspace admin</option>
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
                I understand the new Billing Contact will receive Stripe
                invoices and org-deletion confirmation emails.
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
                {isPending ? "Transferring..." : "Transfer Billing Contact"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
