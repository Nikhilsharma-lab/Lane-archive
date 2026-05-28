"use server";

import { transferBillingContact } from "./billing-contact";

// DEPRECATED — Phase A of org/roles architecture (spec: 768fdc1).
//
// The Owner permission tier was collapsed into Admin in Phase A (migration
// 0024). Ownership of an org is no longer a distinct concept; what remains
// is the single "Billing Contact" designation.
//
// This wrapper exists for one release cycle to ease callers that still
// reference `transferOwnership`. New code should call `transferBillingContact`
// from app/actions/billing-contact.ts directly.
//
// The old transfer_workspace_ownership Postgres RPC (migration 0014) is no
// longer called by application code. The RPC stays in production as dead
// code; a separate cleanup migration may drop it later.

export async function transferOwnership(formData: FormData) {
  const newOwnerUserId = (formData.get("newOwnerUserId") as string | null) ?? "";
  // The old action also took a demoteCurrentOwnerTo field — irrelevant under the
  // new model (Owner role no longer exists; current "Owner" is already Admin).
  // We just transfer the BC flag.
  return transferBillingContact({ newBillingContactUserId: newOwnerUserId });
}
