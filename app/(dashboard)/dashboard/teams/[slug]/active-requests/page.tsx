import { notFound, redirect } from "next/navigation";
import { getServerUser } from "@/lib/auth-context";
import { getTeamBySlug } from "@/lib/queries/nav";
import { db } from "@/db";
import { requests } from "@/db/schema/requests";
import { eq, and, inArray, desc } from "drizzle-orm";
import { CompactRequestRow } from "@/components/requests/compact-request-row";
import { TeamPageHeader } from "@/components/team/team-page-header";

export default async function ActiveRequestsPage({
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

  // Active requests = in-flight work after intake (predesign) and before
  // archive (track): the design and dev phases.
  const activeRequests = await db
    .select()
    .from(requests)
    .where(
      and(
        eq(requests.projectId, team.team.id),
        inArray(requests.phase, ["design", "dev"]),
      ),
    )
    .orderBy(desc(requests.createdAt));

  return (
    <div className="flex flex-col gap-6">
      <TeamPageHeader
        teamName={team.team.name}
        teamSlug={team.team.slug}
        activeView="active-requests"
      />

      <div className="flex flex-col">
        {activeRequests.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border p-12 text-center">
            <p className="text-sm text-muted-foreground">
              No active requests yet.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-border">
            {activeRequests.map((request) => (
              <CompactRequestRow key={request.id} request={request} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
