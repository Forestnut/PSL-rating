import { ProviderCard } from "./ProviderCard";
import * as React from "react";
import { Cpu, Loader2, RefreshCw, ShieldCheck, XCircle } from "lucide-react";
import { useSettingsStore } from "@/store/settings";
import { toast } from "@/store/ui";
import { readApiPassword, writeApiPassword } from "@/ai/apiPassword";
import {
  AI_TASK_DESCRIPTION,
  AI_TASK_LABEL,
  PROVIDERS,
  type AITask,
  type ModelInfo,
  type ProviderDefinition,
  type ProviderStatus,
} from "@facelab/ai/catalog";
import { fetchModels, fetchProviders, isAiServerConfigured } from "@/ai/client";
import { CONSUMER_DIRECT_PRESETS, getProviderCatalogMeta } from "@/ai/browserDirect";
import { detectChromeBuiltinAI } from "@/components/ai/FreeAITiersBar";
import { TIMEOUT_SECONDS, clampTimeoutMs } from "@/lib/settings";
import { Button, IconButton } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Indicators";
import { Callout, Panel, PanelHeader } from "@/components/ui/Surfaces";
import { Field, Input, Select, Slider, Switch } from "@/components/ui/Controls";

const buildAllProviders = (serverMode: boolean): ProviderDefinition[] => {
  if (serverMode) return [...PROVIDERS];
  const existing = new Set(PROVIDERS.map((p) => p.id));
  const extra: ProviderDefinition[] = CONSUMER_DIRECT_PRESETS.filter((preset) => !existing.has(preset.id)).map(
    (preset) => ({
      id: preset.id,
      label: preset.label,
      kind: "openai-compatible",
      defaultBaseUrl: preset.baseUrl,
      requiresKey: preset.requiresKey,
      local: preset.local,
      freeTier: preset.freeTier,
      tier: "tier2-byok",
      visionModels: [],
      suggestedModels: [...preset.suggestedModels],
      docsUrl: preset.keyHintUrl,
      notes: "Connects directly from this browser using your own API key stored locally on this device.",
    }),
  );
  return [...extra, ...PROVIDERS];
};

export function AiSettings() {
  const { settings, update } = useSettingsStore();
  const serverMode = isAiServerConfigured();
  const allProviders = React.useMemo(() => buildAllProviders(serverMode), [serverMode]);
  const [providers, setProviders] = React.useState<ProviderStatus[]>([]);
  const [modelCache, setModelCache] = React.useState<Record<string, ModelInfo[]>>({});
  const [loadingProviders, setLoadingProviders] = React.useState(true);
  const [providersError, setProvidersError] = React.useState<string | null>(null);
  const [apiPassword, setApiPassword] = React.useState("");
  const [chromeAi, setChromeAi] = React.useState(() => ({ available: false, label: "Browser-only check" }));

  React.useEffect(() => {
    setApiPassword(readApiPassword());
    setChromeAi(detectChromeBuiltinAI());
  }, []);

  const refreshProviders = React.useCallback(async () => {
    setLoadingProviders(true);
    try {
      setProviders(await fetchProviders());
      setProvidersError(null);
    } catch (error) {
      setProviders([]);
      setProvidersError(error instanceof Error ? error.message : "The AI server did not answer.");
    } finally {
      setLoadingProviders(false);
    }
  }, []);

  React.useEffect(() => {
    void refreshProviders();
  }, [refreshProviders]);

  const loadModels = async (providerId: string) => {
    if (!providerId || modelCache[providerId]) return;
    try {
      const result = await fetchModels(providerId);
      setModelCache((cache) => ({ ...cache, [providerId]: result.models }));
    } catch {
      /* fall back to suggested models below */
    }
  };

  const bindingSelect = (task: AITask) => {
    const binding = settings.ai.taskBindings[task];
    const providerId = binding?.providerId ?? "";
    const meta = providerId ? getProviderCatalogMeta(providerId) : null;
    const options = modelCache[providerId] ?? (meta ? meta.suggestedModels.map((id) => ({ id, label: id })) : []);
    return (
      <div key={task} className="rounded border border-line bg-canvas/30 p-2">
        <div className="flex items-center justify-between">
          <span className="text-sm text-ink">{AI_TASK_LABEL[task]}</span>
          {binding && (
            <IconButton
              label="Clear binding"
              size="xs"
              onClick={() => update((draft) => void (draft.ai.taskBindings[task] = null))}
            >
              <XCircle className="h-3 w-3" />
            </IconButton>
          )}
        </div>
        <p className="mt-0.5 text-2xs leading-snug text-faint">{AI_TASK_DESCRIPTION[task]}</p>
        {/* Two equal halves below `sm`: sized by their content, the provider took the room and the model read "first availa". */}
        <div className="mt-1.5 grid grid-cols-2 gap-1 sm:flex" data-testid="task-binding">
          <Select
            aria-label={`Provider for ${AI_TASK_LABEL[task]}`}
            value={providerId}
            onChange={(event) => {
              const nextProvider = event.target.value;
              update((draft) => {
                draft.ai.taskBindings[task] = nextProvider ? { providerId: nextProvider, model: "" } : null;
              });
              void loadModels(nextProvider);
            }}
            className="h-7 w-full flex-1 text-xs sm:w-auto"
          >
            <option value="">auto</option>
            {allProviders
              .filter((provider) => provider.id !== "demo")
              .map((provider) => (
                <option key={provider.id} value={provider.id}>
                  {provider.label}
                </option>
              ))}
          </Select>
          <Select
            aria-label={`Model for ${AI_TASK_LABEL[task]}`}
            value={binding?.model ?? ""}
            onChange={(event) =>
              update((draft) => void (draft.ai.taskBindings[task] = { providerId, model: event.target.value }))
            }
            className="h-7 w-full flex-1 text-xs sm:w-auto"
            disabled={!providerId}
          >
            <option value="">first available</option>
            {options.map((model) => (
              <option key={model.id} value={model.id}>
                {model.id}
              </option>
            ))}
          </Select>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-3">
      {serverMode ? (
        <Callout tone="accent" title="Keys stay on the server" icon={<ShieldCheck className="h-4 w-4" />}>
          FaceLab writes credentials to <code className="text-ink">.facelab/keys.json</code> (mode 0600, outside git) on
          the machine running the FaceLab API (<code>apps/api</code>), or reads them from environment variables such as{" "}
          <code>FACELAB_OPENAI_KEY</code>. The browser only learns a masked hint and whether a provider is configured.
        </Callout>
      ) : (
        <Callout tone="good" title="Direct browser mode" icon={<ShieldCheck className="h-4 w-4" />}>
          No backend proxy is required on this deployment. API keys you save here stay strictly in this browser and
          connect directly to the provider you choose — never uploaded to FaceLab servers.
        </Callout>
      )}

      {serverMode && (
        <Panel>
          <PanelHeader
            title="AI server password"
            subtitle="Only if the FaceLab API runs with FACELAB_API_PASSWORD. Remembered in this browser, never exported."
            dense
          />
          <form
            className="flex flex-wrap items-center gap-2 p-3"
            onSubmit={(event) => {
              event.preventDefault();
              const remembered = writeApiPassword(apiPassword.trim());
              if (!apiPassword.trim()) toast.success("Password removed");
              else if (remembered) toast.success("Password saved in this browser");
              else
                toast.warn(
                  "Not saved in this browser",
                  "Storage is blocked, so the password lasts until you close this page.",
                );
              void refreshProviders();
            }}
          >
            <Input
              type="password"
              autoComplete="current-password"
              aria-label="AI server password"
              className="w-72"
              value={apiPassword}
              onChange={(event) => setApiPassword(event.target.value)}
              placeholder="FACELAB_API_PASSWORD"
            />
            <Button type="submit" size="sm">
              Save
            </Button>
          </form>
        </Panel>
      )}

      <Panel className="p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Cpu className="h-4 w-4 text-accent" aria-hidden />
            <span className="text-sm font-medium text-ink">Chrome Built-in AI (LanguageModel)</span>
          </div>
          <Badge tone={chromeAi.available ? "good" : "neutral"}>
            {chromeAi.available ? "Detected" : "Unavailable"}
          </Badge>
        </div>
        <p className="mt-1 text-xs leading-relaxed text-faint">
          On-device browser inference using explicit supported output languages (en, es, ja, de, fr). Polish requests
          automatically fall back to English or the grounded offline engine.
        </p>
      </Panel>

      {providersError && !loadingProviders && (
        <Callout tone="warn" title="The AI server did not list providers">
          {providersError.replace(/[.\s]+$/, "")}. AI stays optional: scores and everything else work without it.
        </Callout>
      )}

      {loadingProviders && (
        <div className="flex items-center gap-2 text-sm text-faint">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> reading provider status…
        </div>
      )}

      <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
        {allProviders.map((definition) => (
          <ProviderCard
            key={definition.id}
            definition={definition}
            status={providers.find((provider) => provider.id === definition.id)}
            serverMode={serverMode}
            onRefresh={refreshProviders}
          />
        ))}
      </div>

      <Panel>
        <PanelHeader
          title="Task routing"
          subtitle="Which provider and model handle each task. “Auto” picks the first configured provider."
          action={
            <Button
              size="xs"
              variant="ghost"
              onClick={() => void refreshProviders()}
              leadingIcon={<RefreshCw className="h-3 w-3" />}
            >
              Refresh
            </Button>
          }
        />
        <div className="grid grid-cols-1 gap-2 p-3 md:grid-cols-2 xl:grid-cols-3">
          {(Object.keys(AI_TASK_LABEL) as AITask[]).map(bindingSelect)}
        </div>
      </Panel>

      <Panel>
        <PanelHeader title="Model behaviour" dense />
        <div className="grid grid-cols-1 gap-3 p-3 sm:grid-cols-2">
          <Field
            label={`Temperature ${settings.ai.temperature.toFixed(2)}`}
            hint="Lower is more literal; useful for explanations."
          >
            <Slider
              value={settings.ai.temperature}
              min={0}
              max={1}
              step={0.05}
              onChange={(value) => update((draft) => void (draft.ai.temperature = value))}
            />
          </Field>
          <Field label={`Max tokens ${settings.ai.maxTokens}`}>
            <Slider
              value={settings.ai.maxTokens}
              min={200}
              max={4000}
              step={100}
              onChange={(value) => update((draft) => void (draft.ai.maxTokens = value))}
            />
          </Field>
          <Field
            label={`Request timeout ${Math.round(settings.ai.requestTimeoutMs / 1000)} s`}
            hint="How long one interpretation or conversation may wait for the provider before it is abandoned. Applies to interpretation and FaceGPT."
          >
            <Slider
              value={settings.ai.requestTimeoutMs / 1000}
              min={TIMEOUT_SECONDS.min}
              max={TIMEOUT_SECONDS.max}
              step={TIMEOUT_SECONDS.step}
              onChange={(value) => update((draft) => void (draft.ai.requestTimeoutMs = clampTimeoutMs(value * 1000)))}
            />
          </Field>
          <Field label="External image processing">
            <Switch
              checked={settings.ai.consentExternalImages}
              onChange={(checked) => update((draft) => void (draft.ai.consentExternalImages = checked))}
              label="Allow sending photos to remote providers"
            />
            <p className="mt-1 text-2xs leading-snug text-faint">
              Off by default. Local providers (Ollama, local OpenAI-compatible servers) are exempt because nothing
              leaves the machine.
            </p>
          </Field>
          <Field
            label="Include image in interpretation"
            hint="Pre-ticks “Attach the photograph” on the AI Analysis panel. It never sends a photograph by itself: each run shows the box, and an image is attached only when it is ticked for that run. Models not listed as vision-capable never receive one."
          >
            <Switch
              checked={settings.ai.includeImageInInterpretation}
              onChange={(checked) => update((draft) => void (draft.ai.includeImageInInterpretation = checked))}
              label="Offer the photo on metric explanations by default"
            />
          </Field>
        </div>
      </Panel>
    </div>
  );
}
