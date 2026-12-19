import * as React from "react";
import { Link } from "react-router";
import { ArrowUpRight, Cpu, Globe, KeyRound, ShieldCheck, Sparkles } from "lucide-react";
import { AI_TIERS, FREE_BYOK_PRESETS, type AITierId } from "@facelab/ai/catalog";
import { Badge } from "@/components/ui/Indicators";
import { Panel, PanelHeader } from "@/components/ui/Surfaces";
import { resolveAppMode } from "@/lib/appMode";
import { readCloudConfig } from "@/lib/cloud";
import { useAuthStore } from "@/store/auth";
import { cn } from "@/lib/utils";

export interface ChromeBuiltinAIStatus {
  available: boolean;
  label: string;
}

/** SSR-safe feature detection for Chrome's experimental on-device Prompt API (Tier 1). */
export function detectChromeBuiltinAI(): ChromeBuiltinAIStatus {
  if (typeof window === "undefined") {
    return { available: false, label: "Browser-only check" };
  }
  const win = window as unknown as {
    ai?: { languageModel?: unknown };
    LanguageModel?: unknown;
  };
  const hasPromptApi = Boolean(win.LanguageModel || win.ai?.languageModel);
  return hasPromptApi
    ? { available: true, label: "Chrome Built-in AI detected" }
    : { available: false, label: "Not available in this browser" };
}

export interface FreeAITiersBarProps {
  activeTier: AITierId;
  onSelectTier: (tier: AITierId) => void;
  locale: "en" | "pl";
}

export function FreeAITiersBar({ activeTier, onSelectTier, locale }: FreeAITiersBarProps) {
  const authStatus = useAuthStore((s) => s.status);
  const [chromeAi, setChromeAi] = React.useState<ChromeBuiltinAIStatus>(() => ({
    available: false,
    label: "Checking…",
  }));

  React.useEffect(() => {
    setChromeAi(detectChromeBuiltinAI());
  }, []);

  const appMode = React.useMemo(
    () =>
      resolveAppMode({
        cloudConfig: readCloudConfig(),
        authenticated: authStatus === "authenticated",
        online: typeof navigator !== "undefined" ? navigator.onLine : true,
      }),
    [authStatus],
  );

  const tierIcon = (id: AITierId) => {
    if (id === "tier0-builtin") return <Sparkles className="h-4 w-4 text-accent" />;
    if (id === "tier1-local") return <Cpu className="h-4 w-4 text-good" />;
    return <KeyRound className="h-4 w-4 text-muted" />;
  };

  return (
    <div data-testid="free-ai-tiers">
      <Panel>
        <PanelHeader
          title={locale === "pl" ? "3-poziomowe darmowe AI Studio ($0)" : "3-Tier Free AI Studio ($0)"}
          subtitle={
            locale === "pl"
              ? "Tier 0 działa od razu offline za $0. Tier 1 i Tier 2 są w pełni opcjonalne."
              : "Tier 0 works immediately offline for $0. Tier 1 and Tier 2 are 100% optional."
          }
          action={
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone="good">$0 free</Badge>
              <span data-testid="ai-studio-app-mode">
                <Badge tone={appMode.mode === "cloud" ? "accent" : "neutral"}>
                  {appMode.mode === "cloud" ? "Cloud mode" : "Local offline mode"}
                </Badge>
              </span>
            </div>
          }
          dense
        />
        <div className="space-y-3 p-4">
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-3" role="radiogroup" aria-label="AI Studio tier">
            {AI_TIERS.map((tier) => {
              const selected = activeTier === tier.id;
              return (
                <button
                  key={tier.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  data-testid={`ai-tier-${tier.id}`}
                  onClick={() => onSelectTier(tier.id)}
                  className={cn(
                    "focusring flex flex-col items-start gap-1.5 rounded-xl border p-3 text-left transition-colors",
                    selected
                      ? "border-accent bg-accent/[0.08]"
                      : "border-line bg-raised/40 hover:border-faint/60 hover:bg-raised/70",
                  )}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-sm font-medium text-ink">
                      {tierIcon(tier.id)}
                      <span>
                        {tier.id === "tier0-builtin" ? "Tier 0" : tier.id === "tier1-local" ? "Tier 1" : "Tier 2"}
                      </span>
                    </span>
                    <Badge tone={selected ? "accent" : "neutral"}>{tier.costLabel}</Badge>
                  </div>
                  <div className="text-xs font-medium text-ink">{tier.label.replace(/^Tier \d — /, "")}</div>
                  <p className="text-xs leading-snug text-muted">{tier.description}</p>
                  <span className="mt-auto pt-1 text-xs text-faint">{tier.privacyLabel}</span>
                </button>
              );
            })}
          </div>

          {activeTier === "tier1-local" && (
            <div
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-raised/50 p-3 text-xs"
              data-testid="ai-tier1-panel"
            >
              <div className="space-y-1">
                <div className="flex items-center gap-2 font-medium text-ink">
                  <ShieldCheck className="h-4 w-4 text-good" />
                  <span>{chromeAi.label}</span>
                  <Badge tone={chromeAi.available ? "good" : "neutral"}>
                    {chromeAi.available ? "Ready" : "Optional"}
                  </Badge>
                </div>
                <p className="leading-relaxed text-muted">
                  {chromeAi.available
                    ? "Your browser exposes the local Prompt API. Tier 0 deterministic coaching remains active as your grounded baseline."
                    : "Chrome Built-in AI is not enabled in this browser. You can still run local Ollama or LM Studio privately on your machine, or use Tier 0 offline right below."}
                </p>
              </div>
              <Link
                to="/settings#ai"
                className="inline-flex items-center gap-1 font-medium text-accent hover:underline"
              >
                Configure local runtime <ArrowUpRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          )}

          {activeTier === "tier2-free-byok" && (
            <div className="space-y-2.5 rounded-xl border border-line bg-raised/50 p-3" data-testid="ai-tier2-presets">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="flex items-center gap-1.5 font-medium text-ink">
                  <Globe className="h-3.5 w-3.5 text-accent" />
                  <span>Curated $0 free-tier BYOK presets</span>
                </span>
                <Link
                  to="/settings#ai"
                  className="inline-flex items-center gap-1 font-medium text-accent hover:underline"
                >
                  Open AI provider settings <ArrowUpRight className="h-3.5 w-3.5" />
                </Link>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {FREE_BYOK_PRESETS.map((preset) => (
                  <div key={preset.id} className="rounded-lg border border-line bg-panel p-2.5 text-xs">
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="font-medium text-ink">{preset.label}</span>
                      <Badge tone={preset.local ? "good" : "neutral"}>{preset.local ? "Local" : "Free quota"}</Badge>
                    </div>
                    <p className="mt-1 leading-snug text-muted">{preset.freeQuotaNote}</p>
                    <div className="mt-1.5 truncate text-faint">
                      {`Models: ${preset.suggestedModels.slice(0, 2).join(", ")}`}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </Panel>
    </div>
  );
}
