"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { NativeSelect } from "@/components/ui/native-select";
import {
  assignRequest,
  markInProgress,
  markDone,
  markLaunched,
  markImpact,
} from "@/app/actions/lifecycle";

// Phase 7 — phase-aware action panel rendering the next legal lifecycle
// transition for the current viewer. Matches the simplified GTM v1 state
// machine in app/actions/lifecycle.ts:
//
//   CREATED       → admin sees "Assign to <designer>" dropdown
//   ASSIGNED      → assigned designer sees "Start"
//   IN_PROGRESS   → assigned designer sees "Mark done"
//   DONE          → PM (requester) sees "Mark launched"
//   LAUNCHED      → PM sees "Mark impact" (opens text form)
//   IMPACT_MARKED → terminal message
//
// Returns null when the viewer has no legal action at the current state,
// keeping the detail-dock clean.

type Phase = "predesign" | "design" | "dev" | "track" | null;
type KanbanState = "todo" | "in_progress" | "in_review" | "qa" | "done" | null;
type TrackStage = "measuring" | "complete" | null;

interface Designer {
  id: string;
  email: string | null;
  fullName: string | null;
}

interface Props {
  requestId: string;
  currentUserId: string;
  requesterId: string;
  designerOwnerId: string | null;
  phase: Phase;
  kanbanState: KanbanState;
  trackStage: TrackStage;
  workspaceDesigners: Designer[];
  isAdmin: boolean;
}

type ActionResult = { error?: string; success?: boolean };

export function LifecycleActions({
  requestId,
  currentUserId,
  requesterId,
  designerOwnerId,
  phase,
  kanbanState,
  trackStage,
  workspaceDesigners,
  isAdmin,
}: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [impactText, setImpactText] = useState("");
  const [showImpactForm, setShowImpactForm] = useState(false);
  const [assignTo, setAssignTo] = useState<string>("");

  const isPM = currentUserId === requesterId;
  const isDesigner = currentUserId === designerOwnerId;

  async function run(actionPromise: Promise<ActionResult>) {
    setBusy(true);
    setError(null);
    try {
      const result = await actionPromise;
      if ("error" in result && result.error) setError(result.error);
    } catch (e) {
      // Defensive against framework-thrown signals (NEXT_REDIRECT etc) or
      // network failures bubbling past withAuthContext. Without this guard
      // setBusy(false) below never runs and the button stays disabled.
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }

  // CREATED — admin can assign a designer
  if (phase === "predesign" && !designerOwnerId) {
    if (!isAdmin) {
      return (
        <div className="text-sm text-muted-foreground">
          Waiting for an admin to assign this request.
        </div>
      );
    }
    return (
      <div className="space-y-2">
        <Label htmlFor="assign-to" className="text-sm font-medium">
          Assign to
        </Label>
        <NativeSelect
          id="assign-to"
          value={assignTo}
          onChange={(e) => setAssignTo(e.target.value)}
        >
          <option value="">— pick a designer —</option>
          {workspaceDesigners.map((d) => (
            <option key={d.id} value={d.id}>
              {d.fullName ?? d.email ?? d.id}
            </option>
          ))}
        </NativeSelect>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <Button
          type="button"
          onClick={() => assignTo && run(assignRequest(requestId, assignTo))}
          disabled={busy || !assignTo}
        >
          {busy ? "Assigning..." : "Assign"}
        </Button>
      </div>
    );
  }

  // ASSIGNED — designer can start the work
  if (phase === "predesign" && designerOwnerId && isDesigner) {
    return (
      <div className="space-y-2">
        {error && <p className="text-sm text-destructive">{error}</p>}
        <Button
          type="button"
          onClick={() => run(markInProgress(requestId))}
          disabled={busy}
        >
          {busy ? "Starting..." : "Start"}
        </Button>
      </div>
    );
  }

  // IN_PROGRESS — designer can mark done
  if (phase === "design" && isDesigner) {
    return (
      <div className="space-y-2">
        {error && <p className="text-sm text-destructive">{error}</p>}
        <Button
          type="button"
          onClick={() => run(markDone(requestId))}
          disabled={busy}
        >
          {busy ? "Marking..." : "Mark done"}
        </Button>
      </div>
    );
  }

  // DONE — PM can mark launched
  if (phase === "dev" && kanbanState === "done" && isPM) {
    return (
      <div className="space-y-2">
        {error && <p className="text-sm text-destructive">{error}</p>}
        <Button
          type="button"
          onClick={() => run(markLaunched(requestId))}
          disabled={busy}
        >
          {busy ? "Launching..." : "Mark launched"}
        </Button>
      </div>
    );
  }

  // LAUNCHED — PM can mark impact (opens a text form)
  if (phase === "track" && trackStage === "measuring" && isPM) {
    if (!showImpactForm) {
      return (
        <div className="space-y-2">
          <Button
            type="button"
            onClick={() => setShowImpactForm(true)}
            disabled={busy}
          >
            Mark impact
          </Button>
        </div>
      );
    }
    return (
      <div className="space-y-2">
        <Label htmlFor="impact-actual" className="text-sm font-medium">
          What was the actual impact?
        </Label>
        <Textarea
          id="impact-actual"
          value={impactText}
          onChange={(e) => setImpactText(e.target.value)}
          rows={3}
        />
        {error && <p className="text-sm text-destructive">{error}</p>}
        <div className="flex gap-2">
          <Button
            type="button"
            onClick={() => run(markImpact(requestId, impactText))}
            disabled={busy || !impactText.trim()}
          >
            {busy ? "Saving..." : "Save impact"}
          </Button>
          <Button
            type="button"
            onClick={() => setShowImpactForm(false)}
            variant="ghost"
          >
            Cancel
          </Button>
        </div>
      </div>
    );
  }

  // IMPACT_MARKED — terminal state
  if (phase === "track" && trackStage === "complete") {
    return (
      <div className="text-sm text-muted-foreground">
        Impact recorded. This request is complete.
      </div>
    );
  }

  // No legal action for this viewer at the current state.
  return null;
}
