import * as React from "react";
import { TopNav } from "./TopNav";
import { BottomNav } from "./BottomNav";
import { MoreMenu } from "./MoreMenu";
import { SaveConflictNotice } from "./SaveConflictNotice";

export const AppShell = ({ children }: { children: React.ReactNode }) => {
  const [moreOpen, setMoreOpen] = React.useState(false);
  const close = React.useCallback(() => setMoreOpen(false), []);

  return (
    <div className="flex min-h-screen flex-col">
      <TopNav />
      <SaveConflictNotice />
      {/* Room under the floating bar on a phone, where it covers the foot of every page. */}
      <main className="min-w-0 flex-1 pb-24 lg:pb-6">{children}</main>
      <BottomNav onMore={() => setMoreOpen(true)} moreOpen={moreOpen} />
      <MoreMenu variant="sheet" open={moreOpen} onClose={close} />
    </div>
  );
};
