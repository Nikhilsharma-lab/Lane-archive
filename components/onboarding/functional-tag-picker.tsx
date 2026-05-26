"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { setFunctionalTags } from "@/app/actions/functional-tags";
import type { FunctionalTag } from "@/db/schema";

const TAG_LABELS: Record<FunctionalTag, { label: string; helper: string }> = {
  pm: { label: "Product Manager", helper: "Creates requests, marks impact" },
  design_head: { label: "Design Head", helper: "Sees unassigned queue, assigns work" },
  lead_designer: { label: "Lead Designer", helper: "Can be assigned to lead a request" },
  designer: { label: "Designer", helper: "Picks up assigned requests" },
  developer: { label: "Developer", helper: "Reserved for future dev-handoff features" },
};

const TAG_ORDER: FunctionalTag[] = ["pm", "design_head", "lead_designer", "designer", "developer"];

export function FunctionalTagPicker({
  initialTags = [],
  onComplete,
}: {
  initialTags?: FunctionalTag[];
  onComplete?: () => void;
}) {
  const [selected, setSelected] = useState<Set<FunctionalTag>>(new Set(initialTags));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function toggle(tag: FunctionalTag) {
    const next = new Set(selected);
    if (next.has(tag)) next.delete(tag);
    else next.add(tag);
    setSelected(next);
  }

  async function handleSubmit() {
    if (selected.size === 0) {
      setError("Pick at least one role.");
      return;
    }
    setSubmitting(true);
    setError(null);
    const result = await setFunctionalTags(Array.from(selected));
    setSubmitting(false);
    if ("error" in result) {
      setError(result.error ?? "Something went wrong. Please try again.");
      return;
    }
    onComplete?.();
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Pick the roles you play. You can pick more than one (e.g., both Design Head and Designer).
      </p>
      <div className="space-y-2">
        {TAG_ORDER.map((tag) => (
          <label
            key={tag}
            className="flex items-start gap-3 rounded-md border p-3 cursor-pointer hover:bg-muted"
          >
            <Checkbox
              checked={selected.has(tag)}
              onCheckedChange={() => toggle(tag)}
              className="mt-1"
            />
            <div>
              <div className="font-medium">{TAG_LABELS[tag].label}</div>
              <div className="text-sm text-muted-foreground">{TAG_LABELS[tag].helper}</div>
            </div>
          </label>
        ))}
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      <Button onClick={handleSubmit} disabled={submitting || selected.size === 0}>
        {submitting ? "Saving..." : "Continue"}
      </Button>
    </div>
  );
}
