"use client";

import { useState } from "react";
import Link from "next/link";
import { signup } from "@/app/actions/auth";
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

// Spec §5 client form. Refactored from inline page.tsx in D5 Commit 1
// to support server-component recovery pre-fill (per spec §5.6).
//
// Pre-fill flow: page server component reads `auth.users.user_metadata`
// (pending_full_name + pending_org_name stashed by signup() at signup
// time) and passes them as defaults when ?recovery=needs_setup. This
// matches the Stripe Connect / Auth0 first-login provisioning pattern
// that spec §5.6 cites.

interface Props {
  recovery: boolean;
  prefillFullName: string;
  prefillOrgName: string;
}

export function SignupForm({ recovery, prefillFullName, prefillOrgName }: Props) {
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(formData: FormData) {
    setLoading(true);
    setError(null);
    setErrorCode(null);
    const result = await signup(formData);
    if (result?.error) {
      setError(result.error);
      setErrorCode(result.errorCode ?? null);
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle className="text-xl">Lane</CardTitle>
          <CardDescription>Create your workspace</CardDescription>
        </CardHeader>

        <CardContent>
          {recovery && (
            <Alert className="mb-4">
              <AlertDescription>
                {prefillFullName || prefillOrgName
                  ? "We saved your details from earlier. Confirm or edit before completing setup."
                  : "Your previous signup didn’t complete. Please re-enter your details below to finish setting up your workspace."}
              </AlertDescription>
            </Alert>
          )}
          <form action={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="fullName">Full name</Label>
              <Input
                id="fullName"
                name="fullName"
                type="text"
                required
                autoComplete="name"
                placeholder="Nikhil Sharma"
                defaultValue={prefillFullName}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="orgName">Organization name</Label>
              <Input
                id="orgName"
                name="orgName"
                type="text"
                required
                maxLength={100}
                placeholder="Acme Design Team"
                defaultValue={prefillOrgName}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="email">Work email</Label>
              <Input
                id="email"
                name="email"
                type="email"
                required
                autoComplete="email"
                placeholder="you@company.com"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="password">Password</Label>
              <Input
                id="password"
                name="password"
                type="password"
                required
                autoComplete="new-password"
                minLength={8}
                placeholder="Min. 8 characters"
              />
            </div>

            {error && (
              <Alert variant="destructive">
                <AlertDescription>
                  {error}
                  {errorCode === "email_already_registered" && (
                    <>
                      {" "}
                      <Link
                        href="/login"
                        className="underline underline-offset-4 hover:no-underline"
                      >
                        Sign in
                      </Link>
                    </>
                  )}
                </AlertDescription>
              </Alert>
            )}

            <Button
              type="submit"
              disabled={loading}
              className="w-full"
              size="lg"
            >
              {loading ? "Creating workspace…" : "Create workspace"}
            </Button>
          </form>
        </CardContent>

        <CardFooter className="justify-center">
          <p className="text-xs text-muted-foreground">
            Already have an account?{" "}
            <Link href="/login" className="text-foreground hover:text-primary transition-colors font-medium">
              Sign in
            </Link>
          </p>
        </CardFooter>
      </Card>
    </div>
  );
}
