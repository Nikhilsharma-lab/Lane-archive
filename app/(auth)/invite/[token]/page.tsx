import Link from "next/link";
import { notFound } from "next/navigation";
import { InviteSignupForm } from "@/components/team/invite-signup-form";
import { InviteBlockedExistingAccount } from "@/components/team/invite-blocked-existing-account";
import { InviteEmailMismatch } from "@/components/team/invite-email-mismatch";
import { getInviteContext } from "@/lib/bootstrap-access";
import { createClient } from "@/lib/supabase/server";
import { db } from "@/db";
import { profiles, organizations } from "@/db/schema";
import { eq } from "drizzle-orm";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardFooter,
} from "@/components/ui/card";
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert";

// Spec §7 — invite acceptance flow. Server component pre-detects sub-paths
// at render time so the user sees the right UI immediately, not after a
// failed form submission. Three branches:
//   - Sub-path A (signed-out, new user) → InviteSignupForm
//   - Sub-path B (signed-in, email matches) → InviteBlockedExistingAccount
//     (Philosophy A: one email = one workspace; block joining a second)
//   - Sub-path C (signed-in, email mismatch) → InviteEmailMismatch
//     (sign-out CTA refreshes page → falls through to Sub-path A)
// Plus terminal states: accepted (already used), expired (past expires_at).
//
// Action-layer (acceptInvite) re-validates B + C server-side; this page-level
// detection is UX correctness, not security.

export default async function InvitePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;

  const invite = await getInviteContext(token);
  if (!invite) notFound();

  // getInviteContext returns expiresAt as a string (postgres-js text
  // representation of timestamptz from the SQL function), despite the
  // TypeScript type declaring `Date`. Comparing `new Date() > string`
  // coerces the string to NaN, making the check always false.
  // Wrapping in `new Date(...)` coerces the string to a Date for a
  // valid numeric comparison. Caught by D-Playwright Commit 2 Path D
  // smoke (latent production bug — expired branch never fired in any
  // environment until programmatic smoke deliberately constructed an
  // expired invite). Working Rule 10 empirical case (7th+ instance).
  const isExpired = new Date() > new Date(invite.expiresAt);
  const isAccepted = !!invite.acceptedAt;

  // Read session to pre-detect sub-paths B + C. Page is in (auth) route
  // group with no middleware auth requirement — both signed-in and
  // signed-out users land here.
  const supabase = await createClient();
  const {
    data: { user: sessionUser },
  } = await supabase.auth.getUser();

  // Mode resolution. Order matters: terminal states (accepted/expired) win
  // over auth-state branches. A signed-in user clicking an already-accepted
  // invite still sees the "already used" alert, not the existing-account block.
  type Mode = "accepted" | "expired" | "mismatch" | "blocked" | "signup";
  let mode: Mode = "signup";
  let existingWorkspaceName: string | null = null;

  if (isAccepted) {
    mode = "accepted";
  } else if (isExpired) {
    mode = "expired";
  } else if (sessionUser) {
    const sessionEmail = sessionUser.email?.toLowerCase().trim() ?? "";
    const inviteEmail = invite.email.toLowerCase().trim();
    if (sessionEmail !== inviteEmail) {
      mode = "mismatch";
    } else {
      // Sub-path B: signed in with the invited email → existing Lane account.
      // Look up the existing workspace name for the spec §7.3 body text.
      // Defensive null handling: if profile is missing (partial-signup
      // recovery state), fall back to a generic phrase rather than failing.
      mode = "blocked";
      const [existingProfile] = await db
        .select({ orgName: organizations.name })
        .from(profiles)
        .innerJoin(organizations, eq(profiles.orgId, organizations.id))
        .where(eq(profiles.id, sessionUser.id));
      existingWorkspaceName = existingProfile?.orgName ?? null;
    }
  }

  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardDescription className="uppercase tracking-wide">
            You&apos;re invited
          </CardDescription>
          <CardTitle className="text-xl">{invite.orgName}</CardTitle>
          {invite.invitedByName && (
            <CardDescription>
              {invite.invitedByName} invited you as{" "}
              <span className="capitalize text-foreground">{invite.role}</span>
            </CardDescription>
          )}
        </CardHeader>

        <CardContent>
          {mode === "accepted" ? (
            <Alert>
              <AlertTitle>Invite already used</AlertTitle>
              <AlertDescription>
                This invite has already been accepted.
              </AlertDescription>
            </Alert>
          ) : mode === "expired" ? (
            <Alert>
              <AlertTitle>Invite expired</AlertTitle>
              <AlertDescription>
                This invite has expired. Ask your team lead to send a new one.
              </AlertDescription>
            </Alert>
          ) : mode === "mismatch" ? (
            <InviteEmailMismatch
              inviteEmail={invite.email}
              sessionEmail={sessionUser?.email ?? ""}
            />
          ) : mode === "blocked" ? (
            <InviteBlockedExistingAccount
              existingWorkspaceName={existingWorkspaceName ?? "another workspace"}
              newWorkspaceName={invite.orgName}
              inviterName={invite.invitedByName ?? "your inviter"}
            />
          ) : (
            <InviteSignupForm
              token={token}
              defaultEmail={invite.email}
              orgName={invite.orgName}
            />
          )}
        </CardContent>

        {(mode === "accepted" || mode === "expired") && (
          <CardFooter className="justify-center">
            <Link href="/login" className="text-sm text-primary hover:underline">
              Sign in instead
            </Link>
          </CardFooter>
        )}
      </Card>
    </div>
  );
}
