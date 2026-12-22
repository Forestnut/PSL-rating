import * as React from "react";
import { Link } from "react-router";
import { ArrowUpRight, Check, Cpu, ExternalLink, Globe, KeyRound, ShieldCheck, Sparkles, Trash2 } from "lucide-react";
import { AI_TIERS, FREE_BYOK_PRESETS, type AITierId } from "@facelab/ai/catalog";
import {
  CONSUMER_DIRECT_PRESETS,
  DIRECT_PRESET_BY_ID,
  clearBrowserProviderKey,
  getBrowserKeyEntry,
  maskKeyHint,
  saveBrowserProviderKey,
} from "@/ai/browserDirect";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Controls";
import { Badge } from "@/components/ui/Indicators";
import { useAppMode } from "@/store/auth";
import { toast } from "@/store/ui";
import { cn } from "@/lib/utils";

export const AI_TIER_STORAGE_KEY = "facelab.ai.tier.v1";

export interface SavedAITierPref {
  tier: AITierId;
  presetId: string | null;
}

const DEFAULT_PREF: SavedAITierPref = { tier: "tier0-builtin", presetId: null };
const VALID_TIERS = new Set<string>(AI_TIERS.map((t) => t.id));

type StorageLike = Pick<Storage, "getItem" | "setItem">;

function getStorage(override?: StorageLike | null): StorageLike | null {
  if (override !== undefined) return override;
  try {
    return typeof window !== "undefined" ? (window.localStorage ?? null) : null;
  } catch {
    return null;
  }
}

/** SSR-safe reader for the active AI Studio engine & BYOK preset. */
export function readSavedAITier(store?: StorageLike | null): SavedAITierPref {
  const storage = getStorage(store);
  if (!storage) return DEFAULT_PREF;
  try {
    const raw = storage.getItem(AI_TIER_STORAGE_KEY);
    if (!raw) return DEFAULT_PREF;
    const parsed = JSON.parse(raw) as Partial<SavedAITierPref> | null;
    if (!parsed || typeof parsed.tier !== "string" || !VALID_TIERS.has(parsed.tier)) return DEFAULT_PREF;
    const presetId = typeof parsed.presetId === "string" && parsed.presetId.trim() ? parsed.presetId.trim() : null;
    return { tier: parsed.tier as AITierId, presetId };
  } catch {
    return DEFAULT_PREF;
  }
}

/** SSR-safe writer persisting the selected AI Studio engine & BYOK preset. */
export function writeSavedAITier(pref: SavedAITierPref, store?: StorageLike | null): void {
  const storage = getStorage(store);
  if (!storage) return;
  try {
    storage.setItem(AI_TIER_STORAGE_KEY, JSON.stringify({ tier: pref.tier, presetId: pref.presetId ?? null }));
  } catch {
    // Private mode or full storage: keep active selection in memory.
  }
}

export interface ChromeBuiltinAIStatus {
  available: boolean;
  label: string;
}

/** SSR-safe feature detection for Chrome's experimental on-device Prompt API. */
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
  activePresetId?: string | null;
  onSelectPreset?: (presetId: string) => void;
  advanced?: boolean;
  onKeysChanged?: () => void;
}

function InlineBrowserKeyDrawer({
  locale,
  activePresetId,
  onSelectPreset,
  onKeysChanged,
}: {
  locale: "en" | "pl";
  activePresetId: string | null;
  onSelectPreset?: (presetId: string) => void;
  onKeysChanged?: () => void;
}) {
  const selectedId =
    activePresetId && DIRECT_PRESET_BY_ID[activePresetId]
      ? activePresetId
      : activePresetId === "ollama-local"
        ? "ollama"
        : (CONSUMER_DIRECT_PRESETS[0]?.id ?? "gemini-free");
  const preset = DIRECT_PRESET_BY_ID[selectedId] ?? CONSUMER_DIRECT_PRESETS[0];

  const [keyInput, setKeyInput] = React.useState("");
  const [endpointInput, setEndpointInput] = React.useState("");
  const [savedHint, setSavedHint] = React.useState<string | null>(null);
  const [hasSavedEntry, setHasSavedEntry] = React.useState(false);

  const syncFromStorage = React.useCallback((id: string) => {
    const entry = getBrowserKeyEntry(id);
    const presetMeta = DIRECT_PRESET_BY_ID[id];
    setSavedHint(maskKeyHint(entry?.apiKey) ?? null);
    setHasSavedEntry(Boolean(entry?.apiKey || entry?.baseUrl || entry?.model));
    setEndpointInput(entry?.baseUrl ?? presetMeta?.baseUrl ?? "");
    setKeyInput("");
  }, []);

  React.useEffect(() => {
    syncFromStorage(preset.id);
  }, [preset.id, syncFromStorage]);

  const handleSave = (event: React.FormEvent) => {
    event.preventDefault();
    if (preset.requiresKey) {
      const trimmed = keyInput.trim();
      if (!trimmed) {
        toast.info(locale === "pl" ? "Wklej najpierw klucz API." : "Paste an API key first.");
        return;
      }
      saveBrowserProviderKey({ providerId: preset.id, apiKey: trimmed, model: preset.defaultModel });
      syncFromStorage(preset.id);
      onKeysChanged?.();
      toast.success(
        locale === "pl" ? `Zapisano klucz: ${preset.label}` : `${preset.label} key saved`,
        locale === "pl" ? "Klucz jest zapisany tylko w tej przeglądarce." : "Stored locally in this browser only.",
      );
      return;
    }

    const address = endpointInput.trim() || preset.baseUrl;
    saveBrowserProviderKey({
      providerId: preset.id,
      baseUrl: address,
      apiKey: keyInput.trim() || null,
      model: preset.defaultModel,
    });
    syncFromStorage(preset.id);
    onKeysChanged?.();
    toast.success(
      locale === "pl" ? `Połączenie ${preset.label} zapisane` : `${preset.label} saved`,
      locale === "pl" ? "Ustawienia zapisane lokalnie w przeglądarce." : "Saved locally in this browser.",
    );
  };

  const handleClear = () => {
    clearBrowserProviderKey(preset.id);
    syncFromStorage(preset.id);
    onKeysChanged?.();
    toast.info(locale === "pl" ? `Usunięto klucz ${preset.label}` : `${preset.label} key removed`);
  };

  return (
    <div className="space-y-2.5 rounded-2xl border border-line/80 bg-canvas/70 p-3" data-testid="ai-byok-inline">
      <div className="no-scrollbar flex flex-nowrap gap-1.5 overflow-x-auto pb-0.5 sm:flex-wrap">
        {CONSUMER_DIRECT_PRESETS.map((item) => {
          const isSelected = preset.id === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={isSelected}
              data-testid={`ai-direct-preset-${item.id}`}
              onClick={() => onSelectPreset?.(item.id)}
              className={cn(
                "focusring inline-flex min-h-[36px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                isSelected ? "border-accent bg-accent/15 text-ink" : "border-line bg-panel text-muted hover:text-ink",
              )}
            >
              <span>{item.label}</span>
              {item.freeTier && !item.local && <span className="text-[11px] text-good">$0</span>}
            </button>
          );
        })}
      </div>

      <form onSubmit={handleSave} className="flex flex-col gap-2 sm:flex-row sm:items-center">
        {preset.requiresKey ? (
          <Input
            type="password"
            value={keyInput}
            onChange={(e) => setKeyInput(e.target.value)}
            autoComplete="off"
            aria-label={locale === "pl" ? `Klucz API dla ${preset.label}` : `${preset.label} API key`}
            placeholder={
              savedHint
                ? locale === "pl"
                  ? `Zapisany (${savedHint}) — wklej nowy, aby zamienić`
                  : `Saved (${savedHint}) — paste to replace`
                : locale === "pl"
                  ? `Wklej klucz ${preset.label}…`
                  : `Paste your ${preset.label} API key…`
            }
            className="min-h-[44px] flex-1 sm:min-h-[38px]"
          />
        ) : (
          <Input
            type="url"
            value={endpointInput}
            onChange={(e) => setEndpointInput(e.target.value)}
            aria-label={locale === "pl" ? `Adres serwera ${preset.label}` : `${preset.label} server address`}
            placeholder={preset.baseUrl}
            className="min-h-[44px] flex-1 sm:min-h-[38px]"
          />
        )}
        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            type="submit"
            size="sm"
            variant="primary"
            className="min-h-[44px] flex-1 sm:min-h-[38px] sm:flex-none"
          >
            <KeyRound className="h-3.5 w-3.5" aria-hidden />
            {locale === "pl" ? "Zapisz" : "Save"}
          </Button>
          {hasSavedEntry && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={handleClear}
              aria-label={locale === "pl" ? `Usuń klucz ${preset.label}` : `Remove ${preset.label} key`}
              className="min-h-[44px] sm:min-h-[38px]"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden />
              {locale === "pl" ? "Usuń" : "Remove"}
            </Button>
          )}
        </div>
      </form>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
        <span className="flex items-center gap-1.5">
          {hasSavedEntry ? (
            <Badge tone="good">
              {locale === "pl" ? `Gotowy · ${savedHint ?? preset.label}` : `Connected · ${savedHint ?? preset.label}`}
            </Badge>
          ) : (
            <span>
              {locale === "pl"
                ? "Klucz zapisuje się wyłącznie lokalnie w tej przeglądarce i łączy bezpośrednio z wybranym dostawcą."
                : "Saved only in this browser. Requests go straight to your chosen provider."}
            </span>
          )}
        </span>
        <a
          href={preset.keyHintUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 font-medium text-accent hover:underline"
        >
          {locale === "pl" ? "Pobierz klucz" : "Get a key"}
          <ExternalLink className="h-3 w-3" aria-hidden />
        </a>
      </div>
    </div>
  );
}

export function FreeAITiersBar({
  activeTier,
  onSelectTier,
  locale,
  activePresetId = null,
  onSelectPreset,
  advanced = false,
  onKeysChanged,
}: FreeAITiersBarProps) {
  const appMode = useAppMode();
  const [chromeAi, setChromeAi] = React.useState<ChromeBuiltinAIStatus>(() => ({
    available: false,
    label: locale === "pl" ? "Sprawdzanie…" : "Checking…",
  }));

  React.useEffect(() => {
    setChromeAi(detectChromeBuiltinAI());
  }, []);

  // Consumer mode: slim Light iOS Liquid Glass 2-way pill selector, zero technical tier jargon.
  if (!advanced) {
    const isByok = activeTier === "tier2-free-byok";
    return (
      <div
        data-testid="free-ai-tiers"
        className="space-y-2.5 rounded-[22px] border border-line/65 bg-panel/80 p-1.5 shadow-sm backdrop-blur-xl"
      >
        <div
          className="grid grid-cols-2 gap-1 rounded-full bg-canvas/85 p-1"
          role="radiogroup"
          aria-label={locale === "pl" ? "Tryb asystenta" : "Assistant mode"}
        >
          <button
            type="button"
            role="radio"
            aria-checked={!isByok}
            data-testid="ai-mode-free"
            onClick={() => onSelectTier("tier0-builtin")}
            className={cn(
              "focusring inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-all sm:min-h-[36px] sm:text-sm",
              !isByok ? "bg-ink text-canvas shadow-sm" : "text-muted hover:text-ink",
            )}
          >
            <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden />
            <span className="truncate">
              {locale === "pl" ? "Asystent FaceLab (Darmowy)" : "FaceLab Assistant (Free)"}
            </span>
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={isByok}
            data-testid="ai-mode-byok"
            onClick={() => onSelectTier("tier2-free-byok")}
            className={cn(
              "focusring inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-all sm:min-h-[36px] sm:text-sm",
              isByok ? "bg-ink text-canvas shadow-sm" : "text-muted hover:text-ink",
            )}
          >
            <KeyRound className="h-3.5 w-3.5 shrink-0" aria-hidden />
            <span className="truncate">{locale === "pl" ? "Własny klucz / Pro" : "Own key / Pro"}</span>
          </button>
        </div>

        {isByok && (
          <div className="px-1 pb-1">
            <InlineBrowserKeyDrawer
              locale={locale}
              activePresetId={activePresetId}
              onSelectPreset={onSelectPreset}
              onKeysChanged={onKeysChanged}
            />
          </div>
        )}
      </div>
    );
  }

  const tierIcon = (id: AITierId) => {
    if (id === "tier0-builtin") return <Sparkles className="h-3.5 w-3.5" aria-hidden />;
    if (id === "tier1-local") return <Cpu className="h-3.5 w-3.5" aria-hidden />;
    return <KeyRound className="h-3.5 w-3.5" aria-hidden />;
  };

  const tierShortLabel = (id: AITierId): string => {
    if (id === "tier0-builtin") {
      return locale === "pl" ? "Tier 0 · Asystent Offline" : "Tier 0 · Offline Assistant";
    }
    if (id === "tier1-local") {
      return locale === "pl" ? "Tier 1 · Przeglądarka / Lokalny" : "Tier 1 · Browser / Local";
    }
    return locale === "pl" ? "Tier 2 · Własny klucz (BYOK)" : "Tier 2 · Your Key (BYOK)";
  };

  return (
    <div
      data-testid="free-ai-tiers"
      className="space-y-2.5 rounded-2xl border border-line/85 bg-panel px-3 py-2.5 shadow-panel"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className="no-scrollbar flex max-w-full flex-wrap items-center gap-1.5"
          role="radiogroup"
          aria-label={locale === "pl" ? "Silnik AI Studio" : "AI Studio engine"}
        >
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
                  "focusring inline-flex min-h-[34px] items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                  selected
                    ? "border-ink bg-ink text-canvas"
                    : "border-line bg-canvas text-muted hover:border-faint/60 hover:text-ink",
                )}
              >
                {tierIcon(tier.id)}
                <span>{tierShortLabel(tier.id)}</span>
                {selected && <Check className="h-3 w-3 shrink-0" aria-hidden />}
              </button>
            );
          })}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <Badge tone="good">$0 free</Badge>
          <span data-testid="ai-studio-app-mode">
            <Badge tone={appMode.mode === "cloud" ? "accent" : "neutral"}>
              {appMode.mode === "cloud"
                ? locale === "pl"
                  ? "Chmura"
                  : "Cloud mode"
                : locale === "pl"
                  ? "Offline"
                  : "Local offline"}
            </Badge>
          </span>
        </div>
      </div>

      {activeTier === "tier1-local" && (
        <div
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-raised/60 px-3 py-2 text-xs"
          data-testid="ai-tier1-panel"
        >
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <ShieldCheck className="h-4 w-4 shrink-0 text-good" aria-hidden />
            <span className="font-medium text-ink">
              {locale === "pl"
                ? chromeAi.available
                  ? "Wykryto lokalne AI przeglądarki (Prompt API)"
                  : "Brak wbudowanego Chrome AI w tej przeglądarce — odpowiedzi wrócą do Tier 0"
                : chromeAi.label}
            </span>
            <Badge tone={chromeAi.available ? "good" : "neutral"}>
              {chromeAi.available
                ? locale === "pl"
                  ? "Gotowy"
                  : "Ready"
                : locale === "pl"
                  ? "Opcjonalny"
                  : "Optional"}
            </Badge>
          </div>
          <Link
            to="/settings#ai"
            className="inline-flex shrink-0 items-center gap-1 font-medium text-accent hover:underline"
          >
            {locale === "pl" ? "Skonfiguruj lokalny model" : "Configure local runtime"}
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
          </Link>
        </div>
      )}

      {activeTier === "tier2-free-byok" && (
        <div
          className="space-y-2 rounded-xl border border-line bg-raised/60 px-3 py-2.5"
          data-testid="ai-tier2-presets"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="flex items-center gap-1.5 font-medium text-ink">
              <Globe className="h-3.5 w-3.5 text-accent" aria-hidden />
              <span>
                {locale === "pl" ? "Wybierz preset z darmowym limitem ($0)" : "Choose a $0 free-tier provider preset"}
              </span>
            </span>
            <Link to="/settings#ai" className="inline-flex items-center gap-1 font-medium text-accent hover:underline">
              {locale === "pl" ? "Pełna konfiguracja dostawców" : "Open AI provider settings"}
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
            </Link>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {FREE_BYOK_PRESETS.map((preset) => {
              const chosen = activePresetId === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  aria-pressed={chosen}
                  data-testid={`ai-preset-${preset.id}`}
                  onClick={() => onSelectPreset?.(preset.id)}
                  className={cn(
                    "focusring inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors",
                    chosen
                      ? "border-accent bg-accent/15 font-semibold text-ink"
                      : "border-line bg-panel text-muted hover:border-faint/60 hover:text-ink",
                  )}
                >
                  <span>{preset.label}</span>
                  <span className="text-[11px] text-faint">
                    {preset.local ? (locale === "pl" ? "Lokalny" : "Local") : "$0"}
                  </span>
                </button>
              );
            })}
          </div>
          <InlineBrowserKeyDrawer
            locale={locale}
            activePresetId={activePresetId}
            onSelectPreset={onSelectPreset}
            onKeysChanged={onKeysChanged}
          />
        </div>
      )}
    </div>
  );
}
