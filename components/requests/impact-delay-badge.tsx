import type { Request } from "@/db/schema";

import { Badge } from "@/components/ui/badge";
import { impactDelayDays } from "@/lib/impact-delay";

export function ImpactDelayBadge({
  request,
}: {
  request: Pick<Request, "impactDueDate" | "impactActual">;
}) {
  const days = impactDelayDays(request);
  if (days === null) return null;
  return (
    <Badge variant="destructive">
      Impact data is overdue · {days} day{days === 1 ? "" : "s"}
    </Badge>
  );
}
