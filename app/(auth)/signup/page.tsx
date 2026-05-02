import { createClient } from "@/lib/supabase/server";
import { SignupForm } from "@/components/auth/signup-form";

// Spec §5 + §5.6 — self-signup with idempotent recovery pre-fill.
// Server component reads searchParams + session metadata, passes pre-fill
// values to client SignupForm. Mirrors `/invite/[token]/page.tsx` D4
// pattern (server page, client form child).
//
// Recovery flow (§5.6): user signed up but bootstrap RPC failed → metadata
// stash on auth.users.user_metadata persists pending_full_name +
// pending_org_name → ensureBootstrapped detects missing membership →
// redirects user to /signup?recovery=needs_setup → THIS PAGE reads the
// stash from session and pre-fills the form, completing the spec §5.6
// "self-healing" story (Stripe Connect / Auth0 first-login provisioning
// pattern that spec cites).

export default async function SignupPage({
  searchParams,
}: {
  searchParams: Promise<{ recovery?: string }>;
}) {
  const params = await searchParams;
  const recovery = params.recovery === "needs_setup";

  let prefillFullName = "";
  let prefillOrgName = "";

  if (recovery) {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    // user_metadata is the Supabase Auth shape; the action stashes
    // pending_full_name + pending_org_name (snake_case) at signup time.
    // Defensive null fallbacks: if metadata is absent (rare), the form
    // shows blank inputs and the standard recovery banner copy ("re-enter
    // your details").
    const metadata = (user?.user_metadata ?? {}) as Record<string, unknown>;
    prefillFullName = (metadata.pending_full_name as string) ?? "";
    prefillOrgName = (metadata.pending_org_name as string) ?? "";
  }

  return (
    <SignupForm
      recovery={recovery}
      prefillFullName={prefillFullName}
      prefillOrgName={prefillOrgName}
    />
  );
}
