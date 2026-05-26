"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { approveGateOverride, denyGateOverride } from "@/app/actions/gate-override";

type Mode = "idle" | "approving" | "denying";

export function OverrideRequestRow({
  override,
}: {
  override: {
    id: string;
    originalTitle: string;
    originalDescription: string;
    aiExtractedProblem: string | null;
    aiClassification: string;
    createdAt: Date;
    requesterEmail: string | null;
  };
}) {
  const [mode, setMode] = useState<Mode>("idle");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit() {
    if (!reason.trim()) {
      setError("Reason is required.");
      return;
    }
    setSubmitting(true);
    setError(null);
    const result =
      mode === "approving"
        ? await approveGateOverride({
            overrideRequestId: override.id,
            approvalReason: reason,
          })
        : await denyGateOverride({
            overrideRequestId: override.id,
            denyReason: reason,
          });
    setSubmitting(false);
    if ("error" in result) setError(result.error);
  }

  return (
    <div className="rounded-md border p-4 space-y-3">
      <div className="flex justify-between items-start">
        <div>
          <div className="font-medium">{override.originalTitle}</div>
          <div className="text-xs text-muted-foreground">
            From {override.requesterEmail ?? "unknown"} ·{" "}
            {override.createdAt.toLocaleString()}
          </div>
        </div>
        <div className="text-xs uppercase font-medium text-destructive">
          {override.aiClassification.replace("_", " ")}
        </div>
      </div>
      <div className="text-sm whitespace-pre-wrap">{override.originalDescription}</div>
      {override.aiExtractedProblem && (
        <div className="rounded-md bg-muted p-3 text-sm">
          <span className="font-medium">AI extracted problem:</span>{" "}
          {override.aiExtractedProblem}
        </div>
      )}
      {mode === "idle" ? (
        <div className="flex gap-2">
          <Button type="button" onClick={() => setMode("approving")}>
            Approve
          </Button>
          <Button
            type="button"
            onClick={() => setMode("denying")}
            variant="outline"
          >
            Deny
          </Button>
        </div>
      ) : (
        <div className="space-y-2">
          <Label htmlFor={`reason-${override.id}`} className="text-sm font-medium">
            {mode === "approving" ? "Approval reason" : "Deny reason"}
          </Label>
          <Textarea
            id={`reason-${override.id}`}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={2}
          />
          {error && <p className="text-sm text-destructive">{error}</p>}
          <div className="flex gap-2">
            <Button
              type="button"
              onClick={handleSubmit}
              disabled={submitting || !reason.trim()}
            >
              {submitting ? "Saving..." : "Confirm"}
            </Button>
            <Button
              type="button"
              onClick={() => {
                setMode("idle");
                setReason("");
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
