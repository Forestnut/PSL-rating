import * as React from "react";
import { useLocation } from "react-router";
import { ChevronDown } from "lucide-react";
import { Page } from "@/components/layout/Page";
import { Glass } from "@/components/ui/Glass";
import { Callout } from "@/components/ui/Surfaces";
import { cn } from "@/lib/utils";
import { useExpertMode } from "@/hooks/useExpertMode";
import { useSettingsStore } from "@/store/settings";
import { AboutSettings } from "./settings/AboutSettings";
import { AiSettings } from "./settings/AiSettings";
import { AppearanceSettings } from "./settings/AppearanceSettings";
import { DataSettings } from "./settings/DataSettings";
import { DefaultsSettings } from "./settings/DefaultsSettings";
import { DetectionSettings } from "./settings/DetectionSettings";

type Tab = "defaults" | "interface" | "privacy" | "advanced" | "about";

const ALL_TABS: { id: Tab; label: string }[] = [
  { id: "defaults", label: "Analysis defaults" },
  { id: "interface", label: "Appearance" },
  { id: "privacy", label: "Privacy & data" },
  { id: "advanced", label: "Advanced" },
  { id: "about", label: "About" },
];

const tabForHash = (hash: string): Tab | null => {
  if (hash === "#ai" || hash === "#detection") return "advanced";
  if (hash === "#data" || hash === "#privacy") return "privacy";
  return null;
};

/** A closed-by-default section: the title is the only text of its button. */
const Accordion = ({
  title,
  hint,
  defaultOpen = false,
  children,
}: {
  title: string;
  hint: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) => {
  const [open, setOpen] = React.useState(defaultOpen);
  React.useEffect(() => {
    if (defaultOpen) setOpen(true);
  }, [defaultOpen]);
  return (
    <section className="rounded-lg border border-line bg-surface/50">
      <div className="flex items-center justify-between gap-3 p-3">
        <div className="min-w-0">
          <p className="text-sm font-medium text-ink">{title}</p>
          <p className="text-xs leading-relaxed text-faint">{hint}</p>
        </div>
        <button
          type="button"
          aria-expanded={open}
          aria-label={title}
          onClick={() => setOpen((value) => !value)}
          className="shrink-0 rounded-full border border-line p-1.5 text-muted hover:text-ink"
        >
          <ChevronDown className={cn("h-4 w-4 transition-transform", open && "rotate-180")} />
        </button>
      </div>
      {open && <div className="border-t border-line p-3">{children}</div>}
    </section>
  );
};

export default function SettingsPage() {
  const hydrate = useSettingsStore((s) => s.hydrate);
  const { hash } = useLocation();
  // Engine, provider and raw-export options are shown only when Expert mode is explicitly enabled.
  const expert = useExpertMode();
  const TABS = expert ? ALL_TABS : ALL_TABS.filter((item) => item.id !== "advanced");
  const [tab, setTab] = React.useState<Tab>(() => tabForHash(hash) ?? "defaults");

  React.useEffect(() => {
    hydrate();
  }, [hydrate]);

  React.useEffect(() => {
    const next = tabForHash(hash);
    if (next) setTab(next);
  }, [hash]);

  return (
    <Page width="form">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Settings</h1>
        <p className="mt-1 max-w-2xl text-[15px] leading-relaxed text-muted">
          Your preferences stay in this browser. Nothing here is required: the defaults work for most people.
        </p>
      </div>

      <Glass pill className="flex w-fit max-w-full gap-1 overflow-x-auto p-1">
        {TABS.map((item) => (
          <button
            key={item.id}
            onClick={() => setTab(item.id)}
            data-settings-tab={item.id}
            aria-pressed={tab === item.id}
            className={cn(
              "shrink-0 rounded-full px-3.5 py-1.5 text-sm transition-colors",
              tab === item.id ? "bg-ink text-canvas shadow-sm" : "text-muted hover:text-ink",
            )}
          >
            {item.label}
          </button>
        ))}
      </Glass>

      {tab === "defaults" && <DefaultsSettings />}
      {tab === "interface" && <AppearanceSettings />}
      {tab === "privacy" && <DataSettings />}
      {tab === "advanced" && expert && (
        <div className="space-y-3">
          <Callout tone="neutral" title="Most people never need this">
            Technical options for people who run their own AI server or want to tune face detection. FaceLab works fully
            without changing anything here.
          </Callout>
          <Accordion
            title="AI providers"
            hint="Optional. Connect an AI service for written explanations."
            defaultOpen={hash === "#ai"}
          >
            <AiSettings />
          </Accordion>
          <Accordion
            title="Detection"
            hint="How the face points are found in your photos."
            defaultOpen={hash === "#detection"}
          >
            <DetectionSettings />
          </Accordion>
        </div>
      )}
      {tab === "about" && <AboutSettings />}
    </Page>
  );
}
