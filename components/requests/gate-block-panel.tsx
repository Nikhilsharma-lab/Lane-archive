"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

interface Props {
  /**
   * Drives copy variant. Per GTM v1 amendment 2026-05-26 both hybrid and
   * solution_specific are hard-blocked, but the messaging differs to
   * reflect why each was caught (solution_specific = pure solution with
   * no problem; hybrid = a mix that needs the problem isolated).
   */
  classification: "solution_specific" | "hybrid";
  aiExtractedProblem: string | null;
  onAcceptRewrite: () => void;
  onEdit: () => void;
  onRequestOverride: (reason: string) => Promise<void>;
}

export function GateBlockPanel({
  classification,
  aiExtractedProblem,
  onAcceptRewrite,
  onEdit,
  onRequestOverride,
}: Props) {
  const heading =
    classification === "solution_specific"
      ? "This reads as a solution, not a problem."
      : "This mixes a problem and a proposed solution.";
  const subhead =
    classification === "solution_specific"
      ? "Lane works best when designers understand the WHY before the WHAT."
      : "Lane works best when the problem and the proposed solution are filed separately so the designer can explore the problem independently.";
  const [showOverrideForm, setShowOverrideForm] = useState(false);
  const [overrideReason, setOverrideReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleOverride() {
    if (!overrideReason.trim()) {
      setError("Please explain why this request should bypass the gate.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onRequestOverride(overrideReason.trim());
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to send override request"
      );
      setSubmitting(false);
    }
  }

  return (
    <div
      className="mt-4 rounded-lg border p-4 space-y-3"
      style={{
        backgroundColor: "var(--color-background-warning)",
        borderColor:
          "var(--color-border-warning, var(--color-background-warning))",
      }}
    >
      <h3
        className="font-semibold text-sm"
        style={{ color: "var(--color-text-warning)" }}
      >
        {heading}
      </h3>
      <p className="text-sm" style={{ color: "var(--color-text-warning)" }}>
        {subhead}
      </p>

      {aiExtractedProblem && (
        <div className="rounded-md bg-background p-3">
          <p className="text-xs font-medium text-muted-foreground mb-1">
            Problem we detected:
          </p>
          <p className="text-sm">{aiExtractedProblem}</p>
        </div>
      )}

      {!showOverrideForm ? (
        <div className="flex flex-wrap gap-2 pt-1">
          {aiExtractedProblem && (
            <Button type="button" onClick={onAcceptRewrite}>
              Use rewrite
            </Button>
          )}
          <Button type="button" onClick={onEdit} variant="secondary">
            Edit description
          </Button>
          <Button
            type="button"
            onClick={() => setShowOverrideForm(true)}
            variant="ghost"
            className="text-muted-foreground"
          >
            Request admin override
          </Button>
        </div>
      ) : (
        <div className="space-y-2 pt-2">
          <Label htmlFor="override-reason" className="text-sm font-medium">
            Why should this bypass the gate?
          </Label>
          <Textarea
            id="override-reason"
            value={overrideReason}
            onChange={(e) => setOverrideReason(e.target.value)}
            rows={3}
            placeholder="Explain the context — executive mandate, time-critical fix, etc."
          />
          {error && <p className="text-sm text-destructive">{error}</p>}
          <div className="flex gap-2">
            <Button
              type="button"
              onClick={handleOverride}
              disabled={submitting || !overrideReason.trim()}
            >
              {submitting ? "Sending..." : "Send to admin"}
            </Button>
            <Button
              type="button"
              onClick={() => {
                setShowOverrideForm(false);
                setError(null);
              }}
              variant="ghost"
            >
              Cancel
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
