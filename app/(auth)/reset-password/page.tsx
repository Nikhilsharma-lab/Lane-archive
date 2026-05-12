import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { ResetPasswordForm } from "./ResetPasswordForm";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardFooter,
} from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";

// Auth Arc Group C §5.1 + Q-AUTH-10 — /reset-password route.
//
// Server-side pre-validation per Q-AUTH-10 lock: render form ONLY when
// the user has a valid Supabase Auth session (set by Supabase's /verify
// endpoint when the user clicked the action_link from the forgot-password
// email). If no session exists, render an error state with link back to
// /forgot-password — never expose the form to an unauthenticated visitor
// (otherwise updateUser() would reject with a less-actionable error).
//
// Mechanism detail (Q-AUTH-9 Path B): admin.generateLink returns an
// action_link pointing at Supabase's /auth/v1/verify endpoint with a
// token query param. When user clicks the Lane-branded email link (via
// sendForgotPasswordEmail / Resend), Supabase validates the token
// server-side and 302-redirects to Lane's /auth/callback?code=...&next=
// /reset-password. The callback (app/auth/callback/route.ts) calls
// supabase.auth.exchangeCodeForSession + sets the Lane-domain session
// cookie via @supabase/ssr, then redirects to ?next= here. So
// /reset-password arrives with NO token in URL but WITH a valid Lane-
// domain session cookie — the spec §5.1 "?token=...&type=recovery"
// searchParams wording was based on a different flow shape; with Path B
// the session cookie (established by the /auth/callback exchange) IS
// the validation. Flagged for spec amendment at §5.1+§5.3 (Step 8 docs
// sync).

export default async function ResetPasswordPage() {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    return <InvalidResetTokenState />;
  }

  return <ResetPasswordForm />;
}

function InvalidResetTokenState() {
  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle className="text-xl">Lane</CardTitle>
          <CardDescription>Reset link invalid or expired</CardDescription>
        </CardHeader>

        <CardContent>
          <Alert variant="destructive" className="mb-4">
            <AlertDescription>
              This password reset link is no longer valid. It may have
              expired or already been used. Request a new reset email to
              continue.
            </AlertDescription>
          </Alert>
        </CardContent>

        <CardFooter className="justify-center">
          <Link
            href="/forgot-password"
            className="text-sm font-medium text-foreground hover:text-primary transition-colors"
          >
            Request new reset email →
          </Link>
        </CardFooter>
      </Card>
    </div>
  );
}
