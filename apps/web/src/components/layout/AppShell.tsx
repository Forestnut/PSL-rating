"use client";

import * as React from "react";
import { X } from "lucide-react";
import { Sidebar } from "./Sidebar";
import { TopBar } from "./TopBar";
import { SaveConflictNotice } from "./SaveConflictNotice";
import { IconButton } from "@/components/ui/Button";

export const AppShell = ({ children }: { children: React.ReactNode }) => {
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const drawerRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    if (!mobileOpen) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileOpen(false);
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [mobileOpen]);

  // The drawer is a dialog: focus moves into it, Tab stays inside, and focus goes back to the menu
  // button on close. It was an unlabelled overlay with the page still reachable behind it.
  React.useEffect(() => {
    if (!mobileOpen) return;
    const previous = document.activeElement as HTMLElement | null;
    const container = drawerRef.current;
    const first = container?.querySelector<HTMLElement>("a, button");
    first?.focus({ preventScroll: true });
    const trap = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || !container) return;
      const items = [...container.querySelectorAll<HTMLElement>("a[href], button:not([disabled])")].filter(
        (node) => node.offsetParent !== null,
      );
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", trap, true);
    return () => {
      document.removeEventListener("keydown", trap, true);
      previous?.focus?.({ preventScroll: true });
    };
  }, [mobileOpen]);

  return (
    <div className="flex min-h-screen">
      <aside className="no-print sticky top-0 hidden h-screen w-[236px] shrink-0 border-r border-line lg:block">
        <Sidebar />
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden" data-testid="navigation-drawer">
          <div className="absolute inset-0 bg-black/70" onClick={() => setMobileOpen(false)} aria-hidden />
          <div
            ref={drawerRef}
            id="mobile-navigation"
            role="dialog"
            aria-modal="true"
            aria-label="Navigation"
            className="relative h-full w-[260px] animate-slide-in border-r border-line bg-panel"
          >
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
        <TopBar onMenu={() => setMobileOpen(true)} mobileNavOpen={mobileOpen} />
        <SaveConflictNotice />
        <main className="min-w-0 flex-1">{children}</main>
      </div>
    </div>
  );
};
