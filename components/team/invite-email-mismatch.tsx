"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

// Spec §7.4 Sub-path C: recipient's email doesn't match the invite.
// Body text VERBATIM from user-flows-spec.md §7.4 — no paraphrasing.
//
// Triggered when a user is signed in under email A and clicks an invite
// intended for email B. The action layer also rejects on mismatch (spec
// §7.4 RPC re-validation), but page-level pre-detection avoids the
// fill-form-then-error UX.
//
// Sign-out CTA: calls supabase.auth.signOut() client-side, then refreshes
// the page. After refresh, the server component re-renders with no session
// and falls through to InviteSignupForm (Sub-path A).

interface Props {
  inviteEmail: string;
  sessionEmail: string;
}

export function InviteEmailMismatch({ inviteEmail, sessionEmail }: Props) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function handleSignOut() {
    setError(null);
    startTransition(async () => {
      const supabase = createClient();
      const { error: signOutError } = await supabase.auth.signOut();
      if (signOutError) {
        setError(signOutError.message);
        return;
      }
      // Refresh server component so it re-reads session (now empty) and
      // falls through to InviteSignupForm.
      router.refresh();
    });
  }

  return (
    <div className="space-y-4">
      <Alert>
        <AlertTitle>Wrong email signed in</AlertTitle>
        <AlertDescription className="space-y-3 pt-1">
          <p>
            This invite was for <strong>{inviteEmail}</strong>. You&apos;re
            currently signed in as <strong>{sessionEmail}</strong>.
          </p>
          <p className="text-muted-foreground">
            Sign out and sign up with <strong>{inviteEmail}</strong> to accept.
          </p>
        </AlertDescription>
      </Alert>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <Button
        type="button"
        variant="outline"
        onClick={handleSignOut}
        disabled={isPending}
        className="w-full"
      >
        {isPending ? "Signing out…" : "Sign out"}
      </Button>
    </div>
  );
}
