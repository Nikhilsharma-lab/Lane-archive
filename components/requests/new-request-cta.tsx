"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { NewRequestForm } from "@/components/requests/new-request-form";

interface Props {
  /** The team/project this request will be pre-scoped to. */
  project: { id: string; name: string; color: string };
}

/**
 * Client wrapper that lets a user open the New-request form directly from a
 * team's empty state. The active-requests page is a server component, so this
 * thin client island owns the open/close state and renders the form modal
 * pre-scoped to the current project.
 *
 * Anyone in the workspace can create a request (the AI intake gate enforces
 * problem-framing regardless of who submits); the CTA is surfaced here so the
 * keystone action is reachable from where work lands, per nav-spec.md.
 */
export function NewRequestCta({ project }: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button type="button" onClick={() => setOpen(true)} className="text-sm">
        New request
      </Button>

      {open && (
        <NewRequestForm
          onClose={() => {
            setOpen(false);
            router.refresh();
          }}
          projects={[project]}
        />
      )}
    </>
  );
}
