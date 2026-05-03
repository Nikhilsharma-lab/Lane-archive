import { describe, it, expect } from "vitest";
import {
  assignmentEmail,
  validationNeededEmail,
  signoffSubmittedEmail,
  handoffEmail,
  inviteEmail,
  allSignoffsEmail,
  figmaDriftEmail,
  weeklyDigestEmail,
  ownershipTransferredEmail,
  ownershipTransferConfirmationEmail,
  memberRemovedEmail,
  autoPromotedToOwnerEmail,
  signupNotificationEmail,
} from "@/lib/email/templates";

// Spec-mandated single integration test per docs/user-flows-spec.md
// line 1318: "a single integration test that calls each template with
// sample data and asserts the output contains the right substitutions.
// Smoke test, not comprehensive."
//
// Coverage objective: lift lib/email/templates.ts from 0% → ~95%
// (CI quality-gate enforces 65% lines/branches/statements + 40%
// functions globally per vitest.config.ts).
//
// Sentinel values use the "_X9" suffix to guarantee that assertions
// can only pass via real parameter substitution — none of these
// strings appear in any template's static text. Tests that check
// derived labels (signerRole → "Designer", demotedTo → "admin")
// use the actual mapping target rather than a sentinel because the
// template function transforms the input.
//
// Spec drift note: per Q-E1-2, inviteEmail's spec-prescribed wording
// (§6.4) is accepted as-shipped and parking-lotted; this test asserts
// CURRENT behavior, not §6.4 behavior. If the parking-lot drift item
// is later resolved, this test updates alongside.

describe("email templates — integration smoke", () => {
  it("assignmentEmail substitutes assigner name + request title + request id", () => {
    const html = assignmentEmail({
      assigneeName: "ASSIGNEE_SENTINEL_X9",
      assignedByName: "ASSIGNER_SENTINEL_X9",
      requestTitle: "TITLE_SENTINEL_X9",
      requestId: "request-id-sentinel-x9",
    });
    expect(html).toContain("ASSIGNER_SENTINEL_X9");
    expect(html).toContain("TITLE_SENTINEL_X9");
    expect(html).toContain("request-id-sentinel-x9");
  });

  it("validationNeededEmail substitutes derived role label + request title + requester + request id", () => {
    const html = validationNeededEmail({
      recipientName: "RECIPIENT_SENTINEL_X9", // accepted but unused in body
      signerRole: "designer",
      requestTitle: "TITLE_SENTINEL_X9",
      requestId: "request-id-sentinel-x9",
      requesterName: "REQUESTER_SENTINEL_X9",
    });
    expect(html).toContain("Designer"); // signerRole='designer' → roleLabel='Designer'
    expect(html).toContain("TITLE_SENTINEL_X9");
    expect(html).toContain("REQUESTER_SENTINEL_X9");
    expect(html).toContain("request-id-sentinel-x9");
  });

  it("signoffSubmittedEmail substitutes signer + role + decision + progress + request title", () => {
    const html = signoffSubmittedEmail({
      requestTitle: "TITLE_SENTINEL_X9",
      requestId: "request-id-sentinel-x9",
      signerName: "SIGNER_SENTINEL_X9",
      signerRole: "pm",
      decision: "approved",
      approvalsReceived: 2,
    });
    expect(html).toContain("SIGNER_SENTINEL_X9");
    expect(html).toContain("PM"); // signerRole='pm' → roleLabel='PM'
    expect(html).toContain("approved"); // decision='approved' → decisionLabel='approved'
    expect(html).toContain("TITLE_SENTINEL_X9");
    expect(html).toContain("2 / 3 approvals received");
  });

  it("handoffEmail substitutes designer + request title + figma url + request id", () => {
    const html = handoffEmail({
      recipientName: "RECIPIENT_SENTINEL_X9", // accepted but unused in body
      requestTitle: "TITLE_SENTINEL_X9",
      requestId: "request-id-sentinel-x9",
      designerName: "DESIGNER_SENTINEL_X9",
      figmaUrl: "https://figma.test/file/sentinel-x9",
    });
    expect(html).toContain("DESIGNER_SENTINEL_X9");
    expect(html).toContain("TITLE_SENTINEL_X9");
    expect(html).toContain("https://figma.test/file/sentinel-x9");
    expect(html).toContain("request-id-sentinel-x9");
  });

  it("handoffEmail with figmaUrl=null does not render figma row", () => {
    const html = handoffEmail({
      recipientName: "RECIPIENT_SENTINEL_X9",
      requestTitle: "TITLE_SENTINEL_X9",
      requestId: "request-id-sentinel-x9",
      designerName: "DESIGNER_SENTINEL_X9",
      figmaUrl: null,
    });
    expect(html).toContain("DESIGNER_SENTINEL_X9");
    expect(html).toContain("TITLE_SENTINEL_X9");
    // The "Figma" label only renders when figmaUrl is truthy
    expect(html).not.toContain("https://figma");
  });

  it("inviteEmail substitutes inviter + workspace + role + accept URL", () => {
    const html = inviteEmail({
      invitedByName: "INVITER_SENTINEL_X9",
      orgName: "WORKSPACE_SENTINEL_X9",
      role: "ROLE_SENTINEL_X9",
      inviteUrl: "https://app.test/invite/sentinel-x9",
    });
    expect(html).toContain("INVITER_SENTINEL_X9");
    expect(html).toContain("WORKSPACE_SENTINEL_X9");
    expect(html).toContain("ROLE_SENTINEL_X9");
    expect(html).toContain("https://app.test/invite/sentinel-x9");
  });

  it("allSignoffsEmail substitutes request title + request id", () => {
    const html = allSignoffsEmail({
      requestTitle: "TITLE_SENTINEL_X9",
      requestId: "request-id-sentinel-x9",
      requesterName: "REQUESTER_SENTINEL_X9", // accepted but unused in body
    });
    expect(html).toContain("TITLE_SENTINEL_X9");
    expect(html).toContain("request-id-sentinel-x9");
  });

  it("figmaDriftEmail returns object with subject + html, both substituted", () => {
    const result = figmaDriftEmail({
      requestTitle: "TITLE_SENTINEL_X9",
      requestUrl: "https://app.test/r/sentinel-x9",
      designerName: "DESIGNER_SENTINEL_X9",
    });
    expect(result.subject).toContain("TITLE_SENTINEL_X9");
    expect(result.html).toContain("DESIGNER_SENTINEL_X9");
    expect(result.html).toContain("TITLE_SENTINEL_X9");
    expect(result.html).toContain("https://app.test/r/sentinel-x9");
  });

  it("weeklyDigestEmail (isFirstDigest=false) substitutes headline + content + recommendations", () => {
    const result = weeklyDigestEmail({
      digestHeadline: "HEADLINE_SENTINEL_X9",
      shippedThisWeek: "SHIPPED_SENTINEL_X9",
      teamHealth: "HEALTH_SENTINEL_X9",
      standout: "STANDOUT_SENTINEL_X9",
      recommendations: ["REC_ONE_SENTINEL_X9", "REC_TWO_SENTINEL_X9"],
      isFirstDigest: false,
    });
    expect(result.subject).toContain("HEADLINE_SENTINEL_X9");
    expect(result.subject).toContain("Lane weekly digest");
    expect(result.html).toContain("HEADLINE_SENTINEL_X9");
    expect(result.html).toContain("SHIPPED_SENTINEL_X9");
    expect(result.html).toContain("HEALTH_SENTINEL_X9");
    expect(result.html).toContain("STANDOUT_SENTINEL_X9");
    expect(result.html).toContain("REC_ONE_SENTINEL_X9");
    expect(result.html).toContain("REC_TWO_SENTINEL_X9");
  });

  it("weeklyDigestEmail (isFirstDigest=true) renders welcome subject + preamble + empty-recs fallback", () => {
    const result = weeklyDigestEmail({
      digestHeadline: "HEADLINE_SENTINEL_X9",
      shippedThisWeek: "SHIPPED_SENTINEL_X9",
      teamHealth: "HEALTH_SENTINEL_X9",
      standout: "STANDOUT_SENTINEL_X9",
      recommendations: [],
      isFirstDigest: true,
    });
    expect(result.subject).toBe("Your first Lane weekly digest is here");
    expect(result.html).toContain("Welcome to your first Lane weekly digest");
    expect(result.html).toContain("No specific recommendations this week");
  });

  it("ownershipTransferredEmail substitutes recipient + workspace + previous owner + demotion (admin)", () => {
    const html = ownershipTransferredEmail({
      recipientName: "NEW_OWNER_SENTINEL_X9",
      workspaceName: "WORKSPACE_SENTINEL_X9",
      previousOwnerName: "PREV_OWNER_SENTINEL_X9",
      demotedTo: "admin",
    });
    expect(html).toContain("NEW_OWNER_SENTINEL_X9");
    expect(html).toContain("WORKSPACE_SENTINEL_X9");
    expect(html).toContain("PREV_OWNER_SENTINEL_X9");
    expect(html).toContain("admin"); // demotedTo='admin' → demotedLabel='admin'
  });

  it("ownershipTransferConfirmationEmail substitutes recipient + workspace + new owner + new role copy (member)", () => {
    const html = ownershipTransferConfirmationEmail({
      recipientName: "PREV_OWNER_SENTINEL_X9",
      workspaceName: "WORKSPACE_SENTINEL_X9",
      newOwnerName: "NEW_OWNER_SENTINEL_X9",
      demotedTo: "member",
    });
    expect(html).toContain("PREV_OWNER_SENTINEL_X9");
    expect(html).toContain("WORKSPACE_SENTINEL_X9");
    expect(html).toContain("NEW_OWNER_SENTINEL_X9");
    expect(html).toContain("a member"); // demotedTo='member' → newRoleCopy='a member'
  });

  it("memberRemovedEmail substitutes recipient + workspace + remover", () => {
    const html = memberRemovedEmail({
      recipientName: "REMOVED_SENTINEL_X9",
      workspaceName: "WORKSPACE_SENTINEL_X9",
      removedByName: "REMOVER_SENTINEL_X9",
    });
    expect(html).toContain("REMOVED_SENTINEL_X9");
    expect(html).toContain("WORKSPACE_SENTINEL_X9");
    expect(html).toContain("REMOVER_SENTINEL_X9");
  });

  // ── E1 NEW templates ─────────────────────────────────────────────

  it("autoPromotedToOwnerEmail returns object with subject + html, both substituted (§12.5)", () => {
    const result = autoPromotedToOwnerEmail({
      recipientName: "PROMOTED_SENTINEL_X9",
      workspaceName: "WORKSPACE_SENTINEL_X9",
    });
    expect(result.subject).toContain("WORKSPACE_SENTINEL_X9");
    expect(result.html).toContain("PROMOTED_SENTINEL_X9");
    expect(result.html).toContain("WORKSPACE_SENTINEL_X9");
    // Spec §12.5 verbatim phrasing — guards against future copy drift
    // away from the spec-prescribed body.
    expect(result.html).toContain("longest-serving admin");
  });

  it("signupNotificationEmail returns object with all 5 substituted fields (Q-E1-5)", () => {
    const result = signupNotificationEmail({
      email: "smoketest_x9@example.test",
      fullName: "FULLNAME_SENTINEL_X9",
      orgName: "WORKSPACE_SENTINEL_X9",
      signedUpAt: "2026-05-03T00:00:00.000Z",
      emailDomain: "example.test",
    });
    expect(result.subject).toContain("smoketest_x9@example.test");
    expect(result.subject).toContain("WORKSPACE_SENTINEL_X9");
    expect(result.html).toContain("smoketest_x9@example.test");
    expect(result.html).toContain("FULLNAME_SENTINEL_X9");
    expect(result.html).toContain("WORKSPACE_SENTINEL_X9");
    expect(result.html).toContain("2026-05-03T00:00:00.000Z");
    expect(result.html).toContain("example.test");
  });
});
