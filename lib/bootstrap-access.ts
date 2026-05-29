import { systemSql } from "@/db/system";

export interface InviteContext {
  orgId: string;
  orgName: string;
  email: string;
  role: string;
  invitedBy: string | null;
  invitedByName: string | null;
  acceptedAt: Date | null;
  expiresAt: Date;
}

interface BootstrapOrganizationResult {
  orgId: string;
  profileCreated: boolean;
}

interface AcceptInviteResult {
  orgId: string;
  profileCreated: boolean;
}

export async function getInviteContext(token: string): Promise<InviteContext | null> {
  const rows = await systemSql<InviteContext[]>`
    select
      org_id as "orgId",
      org_name as "orgName",
      email,
      role,
      invited_by as "invitedBy",
      invited_by_name as "invitedByName",
      accepted_at as "acceptedAt",
      expires_at as "expiresAt"
    from public.get_invite_context(${token})
  `;

  return rows[0] ?? null;
}

export async function bootstrapOrganizationMembership(input: {
  userId: string;
  orgName: string;
  slug: string;
  fullName: string;
  email: string;
}): Promise<BootstrapOrganizationResult> {
  const rows = await systemSql<BootstrapOrganizationResult[]>`
    select
      org_id as "orgId",
      profile_created as "profileCreated"
    from public.bootstrap_organization_membership(
      ${input.userId},
      ${input.orgName},
      ${input.slug},
      ${input.fullName},
      ${input.email}
    )
  `;

  return rows[0];
}

export async function createAdditionalWorkspace(input: {
  userId: string;
  orgName: string;
  slug: string;
}): Promise<{ orgId: string }> {
  // Phase B.3 — calls the create_additional_workspace RPC (migration 0027),
  // NOT bootstrap_organization_membership. The bootstrap RPC has a single-org
  // idempotency guard that early-returns the user's existing primary org for
  // any user who already has a profile, so it cannot mint a second workspace.
  // create_additional_workspace always creates a new org, makes the caller
  // Admin + Billing Contact, and leaves profiles.org_id untouched.
  const rows = await systemSql<{ orgId: string }[]>`
    select org_id as "orgId"
    from public.create_additional_workspace(
      ${input.userId},
      ${input.orgName},
      ${input.slug}
    )
  `;
  return rows[0];
}

export async function acceptInviteMembership(input: {
  token: string;
  userId: string;
  fullName: string;
  email: string;
}): Promise<AcceptInviteResult> {
  const rows = await systemSql<AcceptInviteResult[]>`
    select
      org_id as "orgId",
      profile_created as "profileCreated"
    from public.accept_invite_membership(
      ${input.token},
      ${input.userId},
      ${input.fullName},
      ${input.email}
    )
  `;

  return rows[0];
}
