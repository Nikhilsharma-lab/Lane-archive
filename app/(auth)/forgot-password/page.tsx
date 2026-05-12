import { ForgotPasswordForm } from "./ForgotPasswordForm";

// Auth Arc Group C §5.1 — /forgot-password route.
//
// Server component shell that reads `?sent=1` searchParam and forwards
// it to the client form. Pattern mirrors /signup (server reads
// searchParams + session metadata, passes props to client form).
//
// The ?sent=1 banner renders the same regardless of whether the
// underlying email was actually sent — email enumeration protection
// per Q-AUTH-9 mechanism + requestPasswordReset's always-redirect
// invariant (see app/actions/password-reset.ts:requestPasswordReset).

export default async function ForgotPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ sent?: string }>;
}) {
  const params = await searchParams;
  const sent = params.sent === "1";

  return <ForgotPasswordForm sent={sent} />;
}
