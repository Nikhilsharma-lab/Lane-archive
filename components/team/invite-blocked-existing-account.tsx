import Link from "next/link";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

// Spec §7.3 Sub-path B: recipient already has a Lane account.
// Body text VERBATIM from user-flows-spec.md §7.3 — no paraphrasing.
//
// Lane's Philosophy A: one email = one workspace. Joining a second workspace
// requires the user to leave their current workspace, switch emails, or ask
// the inviter to use a different email. We don't auto-resolve because any
// auto-resolution could destroy data silently.
//
// Server-component-friendly: no client interactivity. The three options are
// external actions (leave workspace, switch email, contact inviter), not
// in-page button clicks.

interface Props {
  existingWorkspaceName: string;
  newWorkspaceName: string;
  inviterName: string;
}

export function InviteBlockedExistingAccount({
  existingWorkspaceName,
  newWorkspaceName,
  inviterName,
}: Props) {
  return (
    <div className="space-y-4">
      <Alert variant="destructive">
        <AlertTitle>You already have a Lane account</AlertTitle>
        <AlertDescription className="space-y-3 pt-1">
          <p>
            You already have a Lane account at{" "}
            <strong>{existingWorkspaceName}</strong>. Lane currently supports
            one workspace per account.
          </p>
          <p>
            To join <strong>{newWorkspaceName}</strong>, you&apos;d need to:
          </p>
          <ol className="list-decimal pl-5 space-y-1 marker:text-muted-foreground">
            <li>
              Leave your current workspace (which deletes your data there), or
            </li>
            <li>Use a different email address for this invite, or</li>
            <li>
              Ask <strong>{inviterName}</strong> to invite you at a different
              email
            </li>
          </ol>
          <p className="text-muted-foreground">
            Contact{" "}
            <Link
              href="mailto:support@lane.app"
              className="text-foreground underline hover:no-underline"
            >
              support@lane.app
            </Link>{" "}
            if you need help.
          </p>
        </AlertDescription>
      </Alert>
      <div className="text-center">
        <Link
          href="/dashboard"
          className="text-sm text-primary hover:underline"
        >
          Back to {existingWorkspaceName}
        </Link>
      </div>
    </div>
  );
}
