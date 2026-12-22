import * as React from "react";
import { useLocation } from "react-router";
import { motion } from "motion/react";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { TopNav } from "./TopNav";
import { Sidebar } from "./Sidebar";
import { BottomNav } from "./BottomNav";
import { MoreMenu } from "./MoreMenu";
import { SaveConflictNotice } from "./SaveConflictNotice";

export const AppShell = ({ children }: { children: React.ReactNode }) => {
  const [moreOpen, setMoreOpen] = React.useState(false);
  const close = React.useCallback(() => setMoreOpen(false), []);
  const { pathname } = useLocation();
  const reduced = useReducedMotion();

  React.useEffect(() => {
    setMoreOpen(false);
  }, [pathname]);

  return (
    <div className="flex min-h-screen flex-col lg:pl-64">
      <Sidebar />
      <TopNav />
      <SaveConflictNotice />
      {/* Generous clearance under the floating mobile BottomNav (including safe-area inset) so bottom buttons are never covered. */}
      <motion.main
        key={pathname}
        className="min-w-0 flex-1 pb-[calc(7rem+env(safe-area-inset-bottom))] lg:pb-8"
        initial={reduced ? false : { opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.22, ease: [0.2, 0.7, 0.2, 1] }}
      >
        {children}
      </motion.main>
      <BottomNav onMore={() => setMoreOpen(true)} moreOpen={moreOpen} />
      <MoreMenu variant="sheet" open={moreOpen} onClose={close} />
    </div>
  );
};
