"use client";

import { useState, useRef, useEffect } from "react";
import Link from "next/link";
import { logout } from "@/app/actions/auth";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";

interface UserMenuProps {
  fullName: string;
}

export function UserMenu({ fullName }: UserMenuProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, []);

  return (
    <div className="relative" ref={ref}>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => setOpen((o) => !o)}
      >
        {fullName}
      </Button>
      {open && (
        <div className="absolute right-0 top-full mt-1.5 w-48 bg-card border border-border rounded-xl shadow-xl z-50 py-1 overflow-hidden">
          <p className="px-3 py-2 text-xs text-muted-foreground truncate">
            {fullName}
          </p>
          <Separator />
          <Link
            href="/settings/profile"
            onClick={() => setOpen(false)}
            className="flex items-center px-3 py-2 text-sm text-foreground hover:bg-accent transition-colors"
          >
            Settings
          </Link>
          <form action={logout}>
            <Button
              type="submit"
              variant="ghost"
              className="w-full justify-start rounded-none px-3 py-2 h-auto text-sm font-normal"
            >
              Sign out
            </Button>
          </form>
        </div>
      )}
    </div>
  );
}
