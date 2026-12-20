import * as React from "react";
import { useNavigate } from "react-router";
import { GO_TO_ROUTES } from "@/lib/shortcuts";
import { useSettingsStore } from "@/store/settings";
import { installAutosaveGuards, useAnalysisStore } from "@/store/analysis";
import { toast, useUIStore } from "@/store/ui";
import { Toaster } from "@/components/ui/Overlay";
import { CommandPalette } from "./CommandPalette";
import { ShortcutSheet } from "./ShortcutSheet";
import { MetricDetailDrawer } from "./MetricDetailDrawer";
import { LiquidGlassDefs } from "@/components/ui/Glass";
import { supportsRefraction } from "@/lib/liquidGlass";
import { useLocaleStore } from "@/lib/i18n";
import { useAuthStore } from "@/store/auth";

export const AppProviders = ({ children }: { children: React.ReactNode }) => {
  const hydrateSettings = useSettingsStore((s) => s.hydrate);
  const hydrateAnalysis = useAnalysisStore((s) => s.hydrate);
  const setPaletteOpen = useUIStore((s) => s.setPaletteOpen);

  const recovered = useAnalysisStore((s) => s.recovered);
  const pruned = useAnalysisStore((s) => s.pruned);
  const reduceMotion = useSettingsStore((s) => s.settings.ui.reduceMotion);

  // Settings → Appearance → Motion. Set on <html> so the CSS can shorten every transition at once;
  // it adds to the operating system's own reduce-motion setting rather than replacing it.
  React.useEffect(() => {
    const root = document.documentElement;
    if (reduceMotion) root.dataset.reduceMotion = "true";
    else delete root.dataset.reduceMotion;
  }, [reduceMotion]);

  // Refraction through an SVG filter is Chromium-only; elsewhere the glass is blur and saturation alone.
  React.useEffect(() => {
    if (supportsRefraction()) document.documentElement.classList.add("lg-refract-on");
  }, []);

  // Every change is copied to the recovery journal as it is made; pending changes are written the
  // moment the page is hidden, reloaded or closed, and other tabs are told about stored changes. Installed before start-up reads storage, so a change recovered
  // from the journal at start-up is announced as well.
  React.useEffect(() => installAutosaveGuards(), []);

  React.useEffect(() => {
    useLocaleStore.getState().hydrate();
    hydrateSettings();
    void hydrateAnalysis();
  }, [hydrateSettings, hydrateAnalysis]);

  React.useEffect(() => {
    let active = true;
    let cleanup: (() => void) | undefined;
    void useAuthStore
      .getState()
      .initialize()
      .then((fn) => {
        if (active) cleanup = fn;
        else fn();
      });
    return () => {
      active = false;
      cleanup?.();
    };
  }, []);

  // Say so when a change that had not reached the store was found in the journal and stored now: the
  // page that made it is gone (closed, crashed, discarded) before it could save. A change that belongs
  // to a tab that is still open is not in this list — start-up leaves it to that tab — and neither is
  // one the store already had: in both cases nothing was restored, so nothing is announced. A change
  // that conflicts with what is stored is not announced here either; `SaveConflictNotice` asks about it.
  // Retention removes analyses at start-up when a window is set. It used to delete them without a
  // word; the removal is irreversible, so it is announced with the names and where the rule lives.
  React.useEffect(() => {
    if (pruned.length === 0) return;
    toast.warn(
      pruned.length === 1
        ? `“${pruned[0].name}” was removed by the retention rule`
        : `${pruned.length} analyses were removed by the retention rule`,
      "Settings → Privacy & data → Retention deletes analyses untouched for longer than the chosen window. Export a backup first if this was not intended.",
    );
  }, [pruned]);

  React.useEffect(() => {
    if (recovered.length === 0) return;
    // Announce once: clearing the list keeps a remount (navigation, hot reload) from showing it again.
    useAnalysisStore.setState({ recovered: [] });
    toast.info(
      "Last edit recovered",
      recovered.length === 1
        ? "The last edit of one analysis had not reached storage. It has been restored from the recovery copy."
        : `The last edits of ${recovered.length} analyses had not reached storage. They have been restored from the recovery copy.`,
    );
  }, [recovered]);

  const [shortcutsOpen, setShortcutsOpen] = React.useState(false);
  const navigate = useNavigate();
  const goPending = React.useRef<number | null>(null);

  React.useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = !!target && (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || target.isContentEditable);
      const isPalette = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k";
      if (isPalette) {
        event.preventDefault();
        setPaletteOpen(true);
        return;
      }
      // "G then a letter" jumps between the main pages. The first key only arms the sequence.
      if (!typing && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
        const key = event.key.toLowerCase();
        if (goPending.current !== null) {
          window.clearTimeout(goPending.current);
          goPending.current = null;
          const route = GO_TO_ROUTES[key];
          if (route) {
            event.preventDefault();
            navigate(route);
            return;
          }
        } else if (key === "g") {
          goPending.current = window.setTimeout(() => (goPending.current = null), 1000);
          return;
        }
      }
      // `?` opens the shortcut list, unless a text field has focus — where it is a question mark.
      if (!typing && !event.metaKey && !event.ctrlKey && (event.key === "?" || (event.key === "/" && event.shiftKey))) {
        event.preventDefault();
        setShortcutsOpen(true);
      }
    };
    window.addEventListener("keydown", handler);
    return () => {
      window.removeEventListener("keydown", handler);
      if (goPending.current !== null) window.clearTimeout(goPending.current);
    };
  }, [setPaletteOpen, navigate]);

  return (
    <>
      <LiquidGlassDefs />
      {children}
      <Toaster />
      <CommandPalette onShowShortcuts={() => setShortcutsOpen(true)} />
      <ShortcutSheet open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      <MetricDetailDrawer />
    </>
  );
};
