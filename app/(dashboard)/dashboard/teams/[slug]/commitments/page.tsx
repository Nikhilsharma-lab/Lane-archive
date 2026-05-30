import { notFound, redirect } from "next/navigation";
import { getServerUser } from "@/lib/auth-context";
import { getTeamBySlug } from "@/lib/queries/nav";
import { db } from "@/db";
import { requests } from "@/db/schema/requests";
import { cycles, cycleRequests } from "@/db/schema/cycles";
import { getTableColumns, eq, desc } from "drizzle-orm";
import { CompactRequestRow } from "@/components/requests/compact-request-row";
import { TeamPageHeader } from "@/components/team/team-page-header";

export default async function CommitmentsPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const user = await getServerUser();
  if (!user) {
    redirect("/login");
  }

  const team = await getTeamBySlug(slug);
  if (!team) {
    notFound();
  }

  // Commitments = requests committed to one of this project's cycles,
  // joined through cycle_requests.
  const committedRequests = await db
    .select(getTableColumns(requests))
    .from(requests)
    .innerJoin(cycleRequests, eq(cycleRequests.requestId, requests.id))
    .innerJoin(cycles, eq(cycles.id, cycleRequests.cycleId))
    .where(eq(cycles.projectId, team.team.id))
    .orderBy(desc(requests.createdAt));

  return (
    <div className="flex flex-col gap-6">
      <TeamPageHeader
        teamName={team.team.name}
        teamSlug={team.team.slug}
        activeView="commitments"
      />

      <div className="flex flex-col">
        {committedRequests.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border p-12 text-center">
            <p className="text-sm text-muted-foreground">
              No commitments yet.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-border">
            {committedRequests.map((request) => (
              <CompactRequestRow key={request.id} request={request} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
