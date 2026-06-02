"use client";

import { useState, useRef } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { NativeSelect } from "@/components/ui/native-select";
import { Badge } from "@/components/ui/badge";
import { SectionLabel } from "@/components/ui/section-label";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { GateBlockPanel } from "./gate-block-panel";
import { requestGateOverride } from "@/app/actions/gate-override";

interface Props {
  onClose: () => void;
  projects: { id: string; name: string; color: string }[];
}

interface PreflightResult {
  qualityScore: number;
  qualityFlags: string[];
  suggestions: string[];
  potentialDuplicates: Array<{ id: string; title: string; reason: string }>;
  classification: "problem_framed" | "solution_specific" | "hybrid";
  reframedProblem: string | null;
  extractedSolution: string | null;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Builds the collapsed toggle label, e.g. "7 issues · 7 suggestions". */
function detailCountsLabel(p: PreflightResult): string {
  const parts: string[] = [];
  if (p.qualityFlags.length) parts.push(plural(p.qualityFlags.length, "issue"));
  if (p.suggestions.length) parts.push(plural(p.suggestions.length, "suggestion"));
  if (p.potentialDuplicates.length) parts.push(plural(p.potentialDuplicates.length, "possible duplicate"));
  return parts.join(" · ");
}

export function NewRequestForm({ onClose, projects }: Props) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const descriptionRef = useRef<HTMLTextAreaElement>(null);
  const [description, setDescription] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preflight, setPreflight] = useState<PreflightResult | null>(null);
  const [preflightLoading, setPreflightLoading] = useState(false);
  const [preflightError, setPreflightError] = useState<string | null>(null);
  const [showIntakeGate, setShowIntakeGate] = useState(false);
  // Quality-panel details (issues + suggestions) collapsed by default — the
  // panel shows only score + verdict until the user opts in. Controlled so the
  // chevron + View/Hide label are driven by React, not a CSS data-attr.
  const [detailsOpen, setDetailsOpen] = useState(false);
  // intakeJustification + showJustificationField state removed per GTM v1
  // amendment 2026-05-26 — the hybrid soft-justification panel was replaced
  // by the unified GateBlockPanel (hard-block + admin override for both
  // hybrid and solution_specific).
  const [goLiveDate, setGoLiveDate] = useState<string>("");
  const [impactDueDate, setImpactDueDate] = useState<string>("");
  const [overrideSent, setOverrideSent] = useState(false);

  /**
   * Runs the AI preflight check and returns the result. State is also
   * updated so the quality-score panel + GateBlockPanel can render.
   * Returns null if preflight failed (network/AI error) — caller decides
   * whether to surface an error or proceed.
   */
  async function runPreflightCheck(): Promise<PreflightResult | null> {
    if (!formRef.current) return null;
    const form = new FormData(formRef.current);
    const title = (form.get("title") as string) ?? "";
    const description = (form.get("description") as string) ?? "";

    if (!title.trim() || !description.trim()) {
      setPreflightError("Add a title and description first");
      return null;
    }

    setPreflightLoading(true);
    setPreflightError(null);
    setPreflight(null);

    try {
      const res = await fetch("/api/requests/preflight", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          description,
          businessContext: (form.get("businessContext") as string) || undefined,
          successMetrics: (form.get("successMetrics") as string) || undefined,
          impactMetric: (form.get("impactMetric") as string) || undefined,
          impactPrediction: (form.get("impactPrediction") as string) || undefined,
        }),
      });

      if (res.status === 429) {
        setPreflightError(
          "You're submitting a lot right now. Wait a moment, then press Submit again."
        );
        return null;
      }
      if (!res.ok) throw new Error("preflight_failed");
      const data: PreflightResult = await res.json();
      setPreflight(data);
      return data;
    } catch {
      // Network error or AI service down (500). This is not the user's
      // fault — the request text is fine, the classifier is temporarily
      // unavailable. Make it clearly retryable rather than a dead end.
      setPreflightError(
        "The AI check is temporarily unavailable — your request is fine. Press Submit to try again."
      );
      return null;
    } finally {
      setPreflightLoading(false);
    }
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLoading(true);
    setError(null);

    // GTM v1 hard-gate: always run the AI classifier before submission.
    // If the user already ran preflight manually (cached in state), use that;
    // otherwise run it now. Either way, the gate decision happens BEFORE
    // /api/requests is called.
    const classification = preflight ?? (await runPreflightCheck());
    if (!classification) {
      // Preflight failed — runPreflightCheck already set preflightError.
      setLoading(false);
      return;
    }

    // Hard-block hybrid + solution_specific. Server enforces this too
    // (app/api/requests/route.ts:96-129), but blocking here saves a
    // round-trip and surfaces the GateBlockPanel for the override flow.
    if (
      classification.classification === "solution_specific" ||
      classification.classification === "hybrid"
    ) {
      setShowIntakeGate(true);
      setLoading(false);
      return;
    }

    // problem_framed — proceed to actual submit.
    //
    // Guard the WHOLE submit so the button can never get stuck on "Submitting…":
    //  - build the payload from `formRef.current`, NOT `e.currentTarget` — after
    //    the preflight `await` above, React has reset e.currentTarget to null, so
    //    `new FormData(e.currentTarget)` threw "Failed to construct FormData"
    //    before any request fired (the real first-submit hang);
    //  - a fetch rejection, a non-JSON error body (res.json() throwing), or an
    //    indefinitely-pending request would otherwise leave loading=true forever.
    // try/catch/finally guarantees the reset; the AbortController turns a hung
    // request into a clear timeout instead of an endless spinner.
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 45000);
    try {
      const formEl = formRef.current;
      if (!formEl) throw new Error("form_unavailable");
      const form = new FormData(formEl);
      const body = {
        title: form.get("title"),
        description: form.get("description"),
        businessContext: form.get("businessContext") || null,
        successMetrics: form.get("successMetrics") || null,
        figmaUrl: form.get("figmaUrl") || null,
        impactMetric: form.get("impactMetric") || null,
        impactPrediction: form.get("impactPrediction") || null,
        impactPredictedValue: form.get("impactPredictedValue") ? Number(form.get("impactPredictedValue")) : null,
        deadlineAt: form.get("deadlineAt") || null,
        goLiveDate: goLiveDate || null,
        impactDueDate: impactDueDate || null,
        projectId: form.get("projectId") || null,
        submitJustification: null, // deprecated — server no longer reads this
        aiClassifierResult: classification.classification,
        aiFlagged: null, // problem_framed is never flagged
        aiExtractedProblem: classification.reframedProblem || null,
        aiExtractedSolution: classification.extractedSolution || null,
      };

      const res = await fetch("/api/requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!res.ok) {
        // Error responses aren't guaranteed to be JSON (gateway timeouts,
        // HTML 500 pages) — guard the parse so it can't throw past finally.
        let message = "Something went wrong";
        try {
          const data = await res.json();
          message = data.message ?? data.error ?? message;
        } catch {
          message = `Request failed (${res.status}). Please try again.`;
        }
        setError(message);
        return;
      }

      router.refresh();
      onClose();
    } catch (err) {
      setError(
        err instanceof DOMException && err.name === "AbortError"
          ? "The request timed out. Please try again."
          : "Couldn't submit your request — check your connection and try again.",
      );
    } finally {
      clearTimeout(timeout);
      setLoading(false);
    }
  }

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 z-50">
      {/* max-h-[90vh] + overflow-y-auto so a tall form (esp. once the AI
          quality panel renders) scrolls inside the modal and the Submit
          footer stays reachable without zooming the browser. Matches the
          app convention (edit-request-modal.tsx, idea-validation-panel.tsx). */}
      <div className="bg-card border border-border rounded-2xl w-full max-w-3xl shadow-2xl max-h-[90vh] overflow-y-auto">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-5 border-b border-border">
          <div>
            <h2 className="text-sm font-semibold text-foreground">New request</h2>
            <p className="text-xs text-muted-foreground mt-0.5">AI will triage after you submit</p>
          </div>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={onClose}
            className="text-muted-foreground hover:text-foreground text-xl leading-none"
          >
            ×
          </Button>
        </div>

        {/* Form */}
        <form
          ref={formRef}
          onSubmit={handleSubmit}
          onChange={(e) => {
            // Reset preflight + gate state whenever the user edits any field.
            // The old "don't reset inside the justification field" carve-out
            // was removed alongside the soft-justification escape (GTM v1
            // amendment 2026-05-26).
            if (preflight || preflightError) {
              setPreflight(null);
              setPreflightError(null);
              setShowIntakeGate(false);
            }
          }}
          className="px-6 py-5"
        >
          <div className="grid grid-cols-2 gap-x-6 gap-y-4">
            {/* Left column */}
            <div className="space-y-4">
              <div>
                <Label className="block text-xs font-medium text-muted-foreground mb-1.5 uppercase tracking-wide">
                  Title <span className="text-accent-danger">*</span>
                </Label>
                <Input
                  name="title"
                  type="text"
                  required
                  autoFocus
                  className="w-full bg-background rounded-lg px-3 py-2.5 h-auto text-sm"
                  placeholder="e.g. Redesign onboarding flow for mobile"
                />
              </div>

              <div>
                <Label className="block text-xs font-medium text-muted-foreground mb-1.5 uppercase tracking-wide">
                  Project <span className="text-accent-danger">*</span>
                </Label>
                <NativeSelect
                  name="projectId"
                  required
                  className="w-full rounded-lg px-3 py-2.5 text-sm"
                >
                  <option value="">Select a project…</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </NativeSelect>
              </div>

              <div>
                <Label className="block text-xs font-medium text-muted-foreground mb-1.5 uppercase tracking-wide">
                  Description <span className="text-accent-danger">*</span>
                </Label>
                <Textarea
                  id="request-description"
                  name="description"
                  required
                  rows={3}
                  ref={descriptionRef}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  size="lg"
                  className="w-full"
                  placeholder="What needs to be designed? What problem does this solve?"
                />
              </div>

              <div>
                <Label className="block text-xs font-medium text-muted-foreground mb-1.5 uppercase tracking-wide">
                  Business context
                </Label>
                <Textarea
                  name="businessContext"
                  rows={2}
                  size="default"
                  className="w-full"
                  placeholder="Why does this matter? What's the business impact?"
                />
              </div>
            </div>

            {/* Right column */}
            <div className="space-y-4">
              <div>
                <Label className="block text-xs font-medium text-muted-foreground mb-1.5 uppercase tracking-wide">
                  Success metrics
                </Label>
                <Input
                  name="successMetrics"
                  type="text"
                  className="w-full bg-background rounded-lg px-3 py-2.5 h-auto text-sm"
                  placeholder="How will we know it worked?"
                />
              </div>

              <div>
                <Label className="block text-xs font-medium text-muted-foreground mb-1.5 uppercase tracking-wide">
                  Deadline
                </Label>
                <Input
                  name="deadlineAt"
                  type="date"
                  className="w-full bg-background rounded-lg px-3 py-2.5 h-auto text-sm"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label
                    htmlFor="go-live-date"
                    className="block text-xs font-medium text-muted-foreground mb-1.5 uppercase tracking-wide"
                  >
                    Go-live date <span className="text-muted-foreground/60 normal-case">(optional)</span>
                  </Label>
                  <Input
                    id="go-live-date"
                    type="date"
                    value={goLiveDate}
                    onChange={(e) => setGoLiveDate(e.target.value)}
                    className="w-full bg-background rounded-lg px-3 py-2.5 h-auto text-sm"
                  />
                  <p className="mt-1 text-[11px] text-muted-foreground/60">
                    When do you expect this to ship?
                  </p>
                </div>
                <div>
                  <Label
                    htmlFor="impact-due-date"
                    className="block text-xs font-medium text-muted-foreground mb-1.5 uppercase tracking-wide"
                  >
                    Impact data due <span className="text-muted-foreground/60 normal-case">(optional)</span>
                  </Label>
                  <Input
                    id="impact-due-date"
                    type="date"
                    value={impactDueDate}
                    onChange={(e) => setImpactDueDate(e.target.value)}
                    className="w-full bg-background rounded-lg px-3 py-2.5 h-auto text-sm"
                  />
                  <p className="mt-1 text-[11px] text-muted-foreground/60">
                    When will you have impact data?
                  </p>
                </div>
              </div>

              <div>
                <Label className="block text-xs font-medium text-muted-foreground mb-1.5 uppercase tracking-wide">
                  Figma link
                </Label>
                <Input
                  name="figmaUrl"
                  type="url"
                  className="w-full bg-background rounded-lg px-3 py-2.5 h-auto text-sm"
                  placeholder="https://figma.com/file/..."
                />
              </div>

              <div className="border border-border rounded-xl p-3 space-y-3 bg-muted">
                <div>
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide mb-0.5">Impact prediction</p>
                  <p className="text-[11px] text-muted-foreground/60">What metric will this move, and by how much?</p>
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <Label className="block text-xs font-medium text-muted-foreground mb-1">Metric</Label>
                    <Input
                      name="impactMetric"
                      type="text"
                      className="w-full bg-background rounded-lg px-3 py-2 h-auto text-sm"
                      placeholder="e.g. checkout conversion"
                    />
                  </div>
                  <div>
                    <Label className="block text-xs font-medium text-muted-foreground mb-1">Value</Label>
                    <Input
                      name="impactPredictedValue"
                      type="number"
                      step="any"
                      className="w-full bg-background rounded-lg px-3 py-2 h-auto text-sm"
                      placeholder="e.g. 5"
                    />
                  </div>
                  <div>
                    <Label className="block text-xs font-medium text-muted-foreground mb-1">Description</Label>
                    <Input
                      name="impactPrediction"
                      type="text"
                      className="w-full bg-background rounded-lg px-3 py-2 h-auto text-sm"
                      placeholder="e.g. +5% improvement"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/*
           * Intake gate — hard-block for BOTH solution_specific AND hybrid
           * per GTM v1 amendment 2026-05-26. Old hybrid soft-justification
           * panel removed; both classifications now flow through the same
           * GateBlockPanel which differentiates copy via the `classification`
           * prop. Admin override is the only path through for either.
           */}
          {showIntakeGate &&
            (preflight?.classification === "solution_specific" ||
              preflight?.classification === "hybrid") && (
              <GateBlockPanel
                classification={preflight.classification}
                aiExtractedProblem={preflight.reframedProblem ?? null}
                onAcceptRewrite={() => {
                  if (preflight.reframedProblem) {
                    setDescription(preflight.reframedProblem);
                    setShowIntakeGate(false);
                    setPreflight(null);
                  }
                }}
                onEdit={() => {
                  setShowIntakeGate(false);
                  setPreflight(null);
                  // Focus description field — ref-first, getElementById fallback.
                  const el =
                    descriptionRef.current ??
                    (document.getElementById(
                      "request-description"
                    ) as HTMLTextAreaElement | null);
                  el?.focus();
                }}
                onRequestOverride={async (reason) => {
                  const result = await requestGateOverride({
                    title:
                      (formRef.current?.elements.namedItem(
                        "title"
                      ) as HTMLInputElement | null)?.value ?? "",
                    description,
                    aiExtractedProblem: preflight.reframedProblem ?? null,
                    aiClassification: preflight.classification,
                    reason,
                  });
                  if ("error" in result) throw new Error(result.error);
                  setShowIntakeGate(false);
                  setPreflight(null);
                  setOverrideSent(true);
                }}
              />
            )}

          {overrideSent && (
            <Callout variant="success">
              Override request sent. An admin will review it shortly.
            </Callout>
          )}

          {/* Pre-flight results panel */}
          {(preflight || preflightError) && (
            <div className="mt-4 rounded-xl border border-border p-4 space-y-3 bg-muted">
              {preflightError ? (
                <p className="text-xs text-accent-danger">{preflightError}</p>
              ) : preflight && (
                <>
                  {/* Score */}
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-medium text-muted-foreground">Quality score</span>
                    <Badge
                      variant="outline"
                      className={`text-xs font-bold px-2 py-0.5 rounded-full ${
                        preflight.qualityScore >= 80
                          ? "bg-primary/10 text-primary"
                          : preflight.qualityScore >= 50
                          ? "bg-accent-warning/10 text-accent-warning"
                          : "bg-destructive/10 text-destructive"
                      }`}
                    >
                      {preflight.qualityScore}/100
                    </Badge>
                    <span className="text-xs text-muted-foreground/60">
                      {preflight.qualityScore >= 80
                        ? "Good to go"
                        : preflight.qualityScore >= 50
                        ? "Could be stronger"
                        : "Needs more detail"}
                    </span>
                  </div>

                  {/* Details (issues + suggestions + duplicates) — collapsed by
                      default so the panel shows only score + verdict; the
                      coaching is opt-in. Content/wording unchanged, just moved
                      behind the toggle. The score never blocks submit. */}
                  {(preflight.qualityFlags.length > 0 ||
                    preflight.suggestions.length > 0 ||
                    preflight.potentialDuplicates.length > 0) && (
                    <Collapsible open={detailsOpen} onOpenChange={setDetailsOpen}>
                      <CollapsibleTrigger className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors">
                        <ChevronDown
                          className={`size-3.5 transition-transform ${detailsOpen ? "rotate-180" : ""}`}
                        />
                        {detailsOpen ? "Hide" : "View"} {detailCountsLabel(preflight)}
                      </CollapsibleTrigger>
                      <CollapsibleContent className="space-y-3 pt-2">
                        {/* Flags */}
                        {preflight.qualityFlags.length > 0 && (
                          <div>
                            <SectionLabel className="font-semibold mb-1">Issues</SectionLabel>
                            <ul className="space-y-0.5">
                              {preflight.qualityFlags.map((flag, i) => (
                                <li key={i} className="text-xs text-muted-foreground flex items-start gap-1.5">
                                  <span className="text-accent-danger mt-0.5">·</span>
                                  {flag}
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {/* Suggestions */}
                        {preflight.suggestions.length > 0 && (
                          <div>
                            <SectionLabel className="font-semibold mb-1">Suggestions</SectionLabel>
                            <ol className="space-y-0.5 list-none">
                              {preflight.suggestions.map((s, i) => (
                                <li key={i} className="text-xs text-muted-foreground flex items-start gap-1.5">
                                  <span className="font-mono text-muted-foreground/60">{i + 1}.</span>
                                  {s}
                                </li>
                              ))}
                            </ol>
                          </div>
                        )}

                        {/* Duplicates */}
                        {preflight.potentialDuplicates.length > 0 && (
                          <div>
                            <SectionLabel className="font-semibold mb-1">Possible duplicates</SectionLabel>
                            <ul className="space-y-1">
                              {preflight.potentialDuplicates.map((d) => (
                                <li key={d.id} className="text-xs text-muted-foreground">
                                  <span className="font-medium text-foreground">{d.title}</span>
                                  <span className="text-muted-foreground/60"> — {d.reason}</span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </CollapsibleContent>
                    </Collapsible>
                  )}
                </>
              )}
            </div>
          )}

          {error && (
            <Callout variant="error" className="mt-3">{error}</Callout>
          )}

          <div className="flex items-center justify-end gap-3 pt-3">
            <Button
              type="button"
              variant="ghost"
              onClick={onClose}
              className="text-sm text-muted-foreground"
            >
              Cancel
            </Button>
            {/*
             * Single Submit button per GTM v1 amendment 2026-05-26 — the
             * old "Check quality" button (which separately triggered the
             * AI gate) was redundant + bypassable. Submit now always runs
             * preflight via handleSubmit → runPreflightCheck → branch on
             * classification (block hybrid/solution_specific, proceed for
             * problem_framed).
             */}
            <Button
              type="submit"
              variant="default"
              disabled={loading || preflightLoading || showIntakeGate}
              className="text-sm px-5"
            >
              {loading || preflightLoading ? (
                <>
                  <span className="inline-block w-3.5 h-3.5 border-2 border-primary-foreground/40 border-t-primary-foreground rounded-full animate-spin" />
                  {preflightLoading ? "Checking…" : "Submitting…"}
                </>
              ) : (
                "Submit"
              )}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
