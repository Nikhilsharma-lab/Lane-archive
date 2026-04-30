"use client";

import { useState, useTransition } from "react";
import { removeMember } from "@/app/actions/members";
import { InviteForm } from "@/components/team/invite-form";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";

interface Member {
  id: string;
  fullName: string;
  email: string;
  avatarUrl: string | null;
  structuralRole: "owner" | "admin" | "member" | "guest";
}
interface Props {
  members: Member[];
  currentUserId: string;
  isAdmin: boolean;
}

export function MembersList({ members, currentUserId, isAdmin }: Props) {
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function handleRemove(targetUserId: string) {
    startTransition(async () => {
      const fd = new FormData();
      fd.append("targetUserId", targetUserId);
      const result = await removeMember(fd);
      if (result && "error" in result) {
        setError(result.error);
        return;
      }
      setConfirmRemoveId(null);
    });
  }

  return (
    <div className="space-y-6">
      {isAdmin && (
        <Card>
          <CardHeader>
            <CardTitle>Invite member</CardTitle>
          </CardHeader>
          <CardContent>
            <InviteForm />
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Team ({members.length})</CardTitle>
        </CardHeader>
        <CardContent>
          {error && (
            <Alert variant="destructive" className="mb-4">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <div className="space-y-2">
            {members.map((m) => (
              <div
                key={m.id}
                data-member-id={m.id}
                className="flex items-center justify-between border border-border rounded-lg px-4 py-3"
              >
                <div className="flex items-center gap-3">
                  <Avatar size="sm">
                    <AvatarFallback>{m.fullName.charAt(0).toUpperCase()}</AvatarFallback>
                  </Avatar>
                  <div>
                    <p className="text-sm text-foreground">
                      {m.fullName}
                      {m.id === currentUserId && <span className="text-xs text-muted-foreground/60 ml-1.5">(you)</span>}
                    </p>
                    <p className="text-xs text-muted-foreground/60">{m.email}</p>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <Badge variant={m.structuralRole === "owner" ? "default" : "secondary"}>
                    {m.structuralRole.charAt(0).toUpperCase() + m.structuralRole.slice(1)}
                  </Badge>
                  {isAdmin && m.id !== currentUserId && (
                    confirmRemoveId === m.id ? (
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs text-muted-foreground">Remove?</span>
                        <Button variant="link" size="xs" className="text-destructive" onClick={() => handleRemove(m.id)} disabled={isPending}>
                          Yes
                        </Button>
                        <Button variant="link" size="xs" onClick={() => setConfirmRemoveId(null)}>
                          No
                        </Button>
                      </div>
                    ) : (
                      <Button variant="ghost" size="xs" className="text-muted-foreground/60 hover:text-destructive" onClick={() => setConfirmRemoveId(m.id)}>
                        Remove
                      </Button>
                    )
                  )}
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
