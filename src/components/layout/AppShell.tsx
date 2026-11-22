"use client";

import * as React from "react";
import { X } from "lucide-react";
import { Sidebar } from "./Sidebar";
import { TopBar } from "./TopBar";
import { SaveConflictNotice } from "./SaveConflictNotice";
import { IconButton } from "@/components/ui/Button";

export const AppShell = ({ children }: { children: React.ReactNode }) => {
  const [mobileOpen, setMobileOpen] = React.useState(false);

  React.useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileOpen(false);
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, []);

  return (
    <div className="flex min-h-screen">
      <aside className="no-print sticky top-0 hidden h-screen w-[236px] shrink-0 border-r border-line lg:block">
        <Sidebar />
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden" data-testid="navigation-drawer">
          <div className="absolute inset-0 bg-black/70" onClick={() => setMobileOpen(false)} aria-hidden />
          <div className="relative h-full w-[260px] border-r border-line bg-panel">
            <div className="absolute right-2 top-2 z-10">
              <IconButton label="Close navigation" size="xs" onClick={() => setMobileOpen(false)}>
                <X className="h-3.5 w-3.5" />
              </IconButton>
            </div>
            <Sidebar onNavigate={() => setMobileOpen(false)} />
          </div>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar onMenu={() => setMobileOpen(true)} />
        <SaveConflictNotice />
        <main className="min-w-0 flex-1">{children}</main>
      </div>
    </div>
  );
};
