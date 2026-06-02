"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import {
  assignRequest,
  markInProgress,
  markDone,
  markLaunched,
  closeRequest,
} from "@/app/actions/lifecycle";

// Phase 7 — phase-aware action panel rendering the next legal lifecycle
// transition for the current viewer. Matches the simplified GTM v1 state
// machine in app/actions/lifecycle.ts:
//
//   CREATED       → admin sees "Assign to <designer>" dropdown
//   ASSIGNED      → assigned designer sees "Start"
//   IN_PROGRESS   → assigned designer sees "Mark done"
//   DONE          → PM (requester) sees "Mark launched"
//   LAUNCHED      → (impact logging handled by TrackPhasePanel below)
//   IMPACT_LOGGED → PM sees "Close request" button; others see waiting message
//   CLOSED        → terminal message (closedAt set)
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
  closedAt: string | null;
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
  closedAt,
  workspaceDesigners,
  isAdmin,
}: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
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

  // LAUNCHED — impact logging is handled by TrackPhasePanel below this component.
  // No action button needed here; the PM uses the Track panel's "Log impact" form.
  // (Unified in feat/numeric-impact to ensure impact_records row is always created.)

  // CLOSED — terminal state (closedAt is set)
  if (closedAt) {
    return (
      <div className="text-sm text-muted-foreground">
        Closed. Impact recorded and request complete.
      </div>
    );
  }

  // IMPACT LOGGED, NOT YET CLOSED — PM can close the request
  if (phase === "track" && trackStage === "complete") {
    if (isPM) {
      return (
        <div className="space-y-2">
          {error && <p className="text-sm text-destructive">{error}</p>}
          <p className="text-sm text-muted-foreground">
            Impact recorded. Ready to close.
          </p>
          <Button
            type="button"
            variant="default"
            onClick={() => run(closeRequest(requestId))}
            disabled={busy}
          >
            {busy ? "Closing..." : "Close request"}
          </Button>
        </div>
      );
    }
    return (
      <div className="text-sm text-muted-foreground">
        Impact recorded. Waiting for the requester to close.
      </div>
    );
  }

  // No legal action for this viewer at the current state.
  return null;
}
