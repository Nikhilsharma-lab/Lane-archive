import type { Request } from "@/db/schema";

export function impactDelayDays(
  request: Pick<Request, "impactDueDate" | "impactActual">,
): number | null {
  if (!request.impactDueDate || request.impactActual) return null;
  const now = Date.now();
  const due = new Date(request.impactDueDate).getTime();
  const delta = now - due;
  if (delta <= 0) return null;
  return Math.floor(delta / (1000 * 60 * 60 * 24));
}

export function averageImpactDelayDays(
  requests: Array<Pick<Request, "impactDueDate" | "impactActual">>,
): number | null {
  const delays = requests
    .map((r) => impactDelayDays(r))
    .filter((d): d is number => d !== null);
  if (delays.length === 0) return null;
  return delays.reduce((sum, d) => sum + d, 0) / delays.length;
}
