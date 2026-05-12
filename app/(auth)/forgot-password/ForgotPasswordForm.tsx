"use client";

import { useState } from "react";
import Link from "next/link";
import { requestPasswordReset } from "@/app/actions/password-reset";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardFooter,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";

// Auth Arc Group C §5.1 — /forgot-password client form.
//
// Mirrors /login + /signup card layout. On submit, calls
// requestPasswordReset server action. The action either redirects to
// /forgot-password?sent=1 (always-redirect-invariant for email
// enumeration protection) or returns an error shape for rate-limit /
// validation cases — in which case we never reach the redirect and the
// form re-renders with the error.

export function ForgotPasswordForm({ sent }: { sent: boolean }) {
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(formData: FormData) {
    setLoading(true);
    setError(null);
    const result = await requestPasswordReset(formData);
    // Happy path: action calls redirect() which throws NEXT_REDIRECT and
    // we never reach this branch. Validation/rate-limit errors return an
    // error shape — surface it inline.
    if (result?.error) {
      setError(result.error);
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle className="text-xl">Lane</CardTitle>
          <CardDescription>Reset your password</CardDescription>
        </CardHeader>

        <CardContent>
          {sent && (
            <Alert className="mb-4">
              <AlertDescription>
                If your account exists, we sent you a reset email. Check
                your inbox for the link to choose a new password.
              </AlertDescription>
            </Alert>
          )}

          <form action={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                name="email"
                type="email"
                required
                autoComplete="email"
                placeholder="you@company.com"
              />
            </div>

            {error && (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}

            <Button
              type="submit"
              disabled={loading}
              className="w-full"
              size="lg"
            >
              {loading ? "Sending…" : "Send reset email"}
            </Button>
          </form>
        </CardContent>

        <CardFooter className="justify-center">
          <p className="text-xs text-muted-foreground">
            Remembered it?{" "}
            <Link
              href="/login"
              className="text-foreground hover:text-primary transition-colors font-medium"
            >
              Sign in
            </Link>
          </p>
        </CardFooter>
      </Card>
    </div>
  );
}
