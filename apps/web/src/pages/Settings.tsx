import { Page } from "@/components/layout/Page";
import * as React from "react";
import { Link } from "react-router";
import {
  CheckCircle2,
  Download,
  HardDrive,
  KeyRound,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
  XCircle,
} from "lucide-react";
import { useSettingsStore } from "@/store/settings";
import { useAnalysisStore, useProfiles } from "@/store/analysis";
import { toast } from "@/store/ui";
import { FreeUpSpace } from "@/components/settings/FreeUpSpace";
import { readApiPassword, writeApiPassword } from "@/ai/apiPassword";
import {
  AI_TASK_DESCRIPTION,
  AI_TASK_LABEL,
  PROVIDER_BY_ID,
  PROVIDERS,
  type AITask,
  type ModelInfo,
  type ProviderStatus,
} from "@facelab/ai/catalog";
import {
  clearProviderKey,
  fetchModels,
  fetchProviders,
  probeProvider,
  saveProviderCredentials,
  AIError,
} from "@/ai/client";
import {
  describeStorage,
  exportAllData,
  importAllData,
  migratePortableExport,
  type ImportConflictPolicy,
  type PortableExport,
  type StorageDescription,
} from "@/lib/persistence";
import {
  SETTINGS_BACKUP_KEY,
  TIMEOUT_SECONDS,
  clampTimeoutMs,
  settingsFromRecords,
  settingsToRecords,
} from "@/lib/settings";
import { ENGINE_VERSION } from "@facelab/domain/analysis/types";
import { releaseAll } from "@/lib/imageCache";
import { downloadJson } from "@/lib/export";
import { cn, formatRelative } from "@/lib/utils";
import { Button, IconButton } from "@/components/ui/Button";
import { Badge, StatusDot, ConfidenceBar } from "@/components/ui/Indicators";
import { Callout, Divider, Panel, PanelHeader } from "@/components/ui/Surfaces";
import { Field, Input, Select, Slider, Switch, Textarea } from "@/components/ui/Controls";
import { Modal } from "@/components/ui/Overlay";
import { Glass } from "@/components/ui/Glass";
import { applyTheme, readTheme, saveTheme, THEMES, THEME_LABELS, isTheme, type Theme } from "@/lib/theme";

type Tab = "ai" | "defaults" | "privacy" | "detection" | "interface" | "about";

const TABS: { id: Tab; label: string }[] = [
  { id: "ai", label: "AI providers" },
  { id: "defaults", label: "Analysis defaults" },
  { id: "privacy", label: "Privacy & data" },
  { id: "detection", label: "Detection" },
  { id: "interface", label: "Interface" },
  { id: "about", label: "About" },
];

const ProviderCard = ({
  definition,
  status,
  onRefresh,
}: {
  definition: (typeof PROVIDERS)[number];
  status?: ProviderStatus;
  onRefresh: () => Promise<void>;
}) => {
  const [apiKey, setApiKey] = React.useState("");
  const [baseUrl, setBaseUrl] = React.useState(status?.baseUrl ?? definition.defaultBaseUrl);
  const [saving, setSaving] = React.useState(false);
  const [testing, setTesting] = React.useState(false);
  const [models, setModels] = React.useState<ModelInfo[] | null>(null);
  const [probe, setProbe] = React.useState<string | null>(null);

  React.useEffect(() => {
    setBaseUrl(status?.baseUrl ?? definition.defaultBaseUrl);
  }, [status?.baseUrl, definition.defaultBaseUrl]);

  const isDemo = definition.id === "demo";

  const save = async () => {
    setSaving(true);
    try {
      await saveProviderCredentials({
        providerId: definition.id,
        apiKey: apiKey ? apiKey : undefined,
        baseUrl: baseUrl !== definition.defaultBaseUrl ? baseUrl : undefined,
      });
      setApiKey("");
      await onRefresh();
      toast.success(
        `${definition.label} saved`,
        "The key is stored on the server and never sent to the browser again.",
      );
    } catch (error) {
      toast.error("Could not save credentials", error instanceof AIError ? error.message : "Unknown error");
    } finally {
      setSaving(false);
    }
  };

  const test = async () => {
    setTesting(true);
    setProbe(null);
    try {
      const result = await probeProvider(definition.id);
      setProbe(
        result.reachable
          ? `Reachable at ${result.baseUrl ?? baseUrl} · ${result.modelCount} models`
          : (result.detail ?? "Reachable check completed without a model list."),
      );
      const list = await fetchModels(definition.id).catch(() => null);
      if (list) setModels(list.models.slice(0, 12));
    } catch (error) {
      setProbe(
        error instanceof AIError ? `${error.message}${error.detail ? ` — ${error.detail}` : ""}` : "Connection failed",
      );
    } finally {
      setTesting(false);
    }
  };

  const clear = async () => {
    try {
      await clearProviderKey(definition.id);
      await onRefresh();
      toast.info(`${definition.label} key cleared`);
    } catch (error) {
      toast.error("Could not clear key", error instanceof AIError ? error.message : "Unknown error");
    }
  };

  return (
    <Panel className="p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-1.5">
            <StatusDot tone={isDemo || status?.hasKey || !definition.requiresKey ? "good" : "neutral"} />
            <span className="text-base text-ink">{definition.label}</span>
            {definition.local && <Badge tone="good">local</Badge>}
            {status?.source === "environment" && <Badge tone="measured">env</Badge>}
            {status?.source === "vault" && <Badge tone="manual">vault</Badge>}
          </div>
          <p className="mt-0.5 max-w-lg text-xs leading-relaxed text-faint">{definition.notes}</p>
        </div>
        <a
          href={definition.docsUrl}
          target="_blank"
          rel="noreferrer"
          className="text-xs text-accent hover:underline tap-link"
        >
          docs
        </a>
      </div>

      {!isDemo && (
        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Field label="Base URL">
            <Input
              value={baseUrl}
              onChange={(event) => setBaseUrl(event.target.value)}
              placeholder={definition.defaultBaseUrl}
            />
          </Field>
          {definition.requiresKey && (
            <Field
              label={status?.hasKey ? `API key (stored ${status.keyHint ?? ""})` : "API key"}
              hint="Sent once to the server; never persisted in the browser."
            >
              <Input
                type="password"
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                placeholder={status?.hasKey ? "•••••••• (unchanged)" : "sk-…"}
                autoComplete="off"
              />
            </Field>
          )}
          {!definition.requiresKey && (
            <Field label="Authentication" hint="Ollama and local OpenAI-compatible servers usually need no key.">
              <Input
                type="password"
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                placeholder="optional bearer token"
                autoComplete="off"
              />
            </Field>
          )}
        </div>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {!isDemo && (
          <>
            <Button
              size="xs"
              variant="primary"
              onClick={() => void save()}
              loading={saving}
              leadingIcon={!saving ? <KeyRound className="h-3 w-3" /> : undefined}
            >
              Save
            </Button>
            <Button
              size="xs"
              variant="secondary"
              onClick={() => void test()}
              loading={testing}
              leadingIcon={!testing ? <RefreshCw className="h-3 w-3" /> : undefined}
            >
              Test connection
            </Button>
            {status?.hasKey && status.source === "vault" && (
              <Button size="xs" variant="ghost" onClick={() => void clear()}>
                Remove key
              </Button>
            )}
          </>
        )}
        {isDemo && <Badge tone="neutral">Always available · no network</Badge>}
        {status?.updatedAt && <span className="text-2xs text-faint">updated {formatRelative(status.updatedAt)}</span>}
      </div>

      {probe && (
        <div
          className={cn(
            "mt-1.5 rounded border px-2 py-1 text-xs",
            probe.startsWith("Reachable") ? "border-good/30 text-good" : "border-warn/30 text-warn",
          )}
        >
          {probe}
        </div>
      )}
      {models && models.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {models.map((model) => (
            <span key={model.id} className="numeric rounded border border-line px-1 py-0.5 text-2xs text-muted">
              {model.id}
              {model.vision ? " · vision" : ""}
            </span>
          ))}
        </div>
      )}
    </Panel>
  );
};

export default function SettingsPage() {
  const { settings, update, reset, replace: replaceSettings } = useSettingsStore();
  const hydrate = useSettingsStore((s) => s.hydrate);
  const refreshProfiles = useAnalysisStore((s) => s.refreshProfiles);
  const beforeStorageChange = useAnalysisStore((s) => s.beforeStorageChange);
  const beforeExport = useAnalysisStore((s) => s.beforeExport);
  const afterStorageChange = useAnalysisStore((s) => s.afterStorageChange);
  const wipeLocalData = useAnalysisStore((s) => s.wipeLocalData);
  const profiles = useProfiles();
  const [tab, setTab] = React.useState<Tab>("ai");
  const [theme, setTheme] = React.useState<Theme>(() => readTheme());
  const [providers, setProviders] = React.useState<ProviderStatus[]>([]);
  const [modelCache, setModelCache] = React.useState<Record<string, ModelInfo[]>>({});
  const [loadingProviders, setLoadingProviders] = React.useState(true);
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const [usage, setUsage] = React.useState<{ used: number; quota: number } | null>(null);
  const [importing, setImporting] = React.useState(false);
  const [storage, setStorage] = React.useState<StorageDescription | null>(null);
  /** A validated backup waiting for the user to choose how collisions are resolved. */
  const [pendingImport, setPendingImport] = React.useState<{ fileName: string; payload: PortableExport } | null>(null);
  const [importPolicy, setImportPolicy] = React.useState<ImportConflictPolicy>("skip");

  React.useEffect(() => {
    hydrate();
  }, [hydrate]);

  const [providersError, setProvidersError] = React.useState<string | null>(null);
  const [apiPassword, setApiPassword] = React.useState("");
  React.useEffect(() => setApiPassword(readApiPassword()), []);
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

  React.useEffect(() => {
    if (typeof navigator !== "undefined" && navigator.storage?.estimate) {
      void navigator.storage
        .estimate()
        .then((estimate) => setUsage({ used: estimate.usage ?? 0, quota: estimate.quota ?? 0 }));
    }
    void describeStorage()
      .then(setStorage)
      .catch(() => setStorage(null));
  }, []);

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
    const options =
      modelCache[providerId] ??
      (providerId ? (PROVIDER_BY_ID[providerId]?.suggestedModels ?? []).map((id) => ({ id, label: id })) : []);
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
            {PROVIDERS.filter((provider) => provider.id !== "demo").map((provider) => (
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
    <Page width="form">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Settings</h1>
        <p className="mt-1 max-w-2xl text-[15px] leading-relaxed text-muted">
          Stored in this browser only. Provider keys are never shown again after saving.
        </p>
      </div>

      <Glass pill className="flex w-fit max-w-full gap-1 overflow-x-auto p-1" id="ai">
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

      {tab === "ai" && (
        <div className="space-y-3">
          <Callout tone="accent" title="Keys stay on the server" icon={<ShieldCheck className="h-4 w-4" />}>
            FaceLab writes credentials to <code className="text-ink">.facelab/keys.json</code> (mode 0600, outside git)
            on the machine running the FaceLab API (<code>apps/api</code>), or reads them from environment variables
            such as <code>FACELAB_OPENAI_KEY</code>. The browser only learns a masked hint and whether a provider is
            configured.
          </Callout>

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
            {PROVIDERS.map((definition) => (
              <ProviderCard
                key={definition.id}
                definition={definition}
                status={providers.find((provider) => provider.id === definition.id)}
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
                  onChange={(value) =>
                    update((draft) => void (draft.ai.requestTimeoutMs = clampTimeoutMs(value * 1000)))
                  }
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
      )}

      {tab === "defaults" && (
        <div className="space-y-3">
          <Panel>
            <PanelHeader
              title="New analysis defaults"
              subtitle="Applied when you import images; every analysis can override them."
              dense
            />
            <div className="grid grid-cols-1 gap-3 p-3 sm:grid-cols-2">
              <Field label="Reference presentation">
                <Select
                  value={settings.analysis.referenceSex ?? "none"}
                  onChange={(event) =>
                    update((draft) => {
                      const value = event.target.value === "none" ? null : (event.target.value as "male" | "female");
                      draft.analysis.referenceSex = value;
                      draft.analysis.targetSex = value;
                    })
                  }
                >
                  <option value="none">pooled / not specified</option>
                  <option value="female">women</option>
                  <option value="male">men</option>
                </Select>
              </Field>
              <Field label="Auto-detect on import">
                <Switch
                  checked={settings.analysis.autoDetectOnUpload}
                  onChange={(checked) => update((draft) => void (draft.analysis.autoDetectOnUpload = checked))}
                  label="Run landmark detection automatically after import"
                />
              </Field>
              <Field label="Auto-snapshot on save">
                <Switch
                  checked={settings.analysis.autoSnapshotOnSave}
                  onChange={(checked) => update((draft) => void (draft.analysis.autoSnapshotOnSave = checked))}
                  label="Freeze a snapshot when changes are saved — at most one every 10 minutes"
                />
              </Field>
              <Field label="Default profile">
                <Select
                  value={settings.analysis.defaultProfileId}
                  onChange={(event) => update((draft) => void (draft.analysis.defaultProfileId = event.target.value))}
                >
                  {profiles.length === 0 && (
                    <option value={settings.analysis.defaultProfileId}>Built-in default</option>
                  )}
                  {profiles.map((profile) => (
                    <option key={profile.id} value={profile.id}>
                      {profile.name} ({profile.scale.min}–{profile.scale.max})
                    </option>
                  ))}
                  {profiles.length > 0 && !profiles.some((p) => p.id === settings.analysis.defaultProfileId) && (
                    <option value={settings.analysis.defaultProfileId}>
                      Missing profile — {settings.analysis.defaultProfileId}
                    </option>
                  )}
                </Select>
                <p className="mt-1 text-2xs text-faint">
                  Manage profiles in{" "}
                  <Link to="/profiles" className="text-accent hover:underline">
                    Scoring profiles
                  </Link>
                  .
                </p>
              </Field>
            </div>
          </Panel>
        </div>
      )}

      {tab === "privacy" && (
        <div className="space-y-3">
          <Panel>
            <PanelHeader
              title="Local data"
              subtitle="Analyses, images, chats and settings live in this browser's IndexedDB."
              dense
            />
            <div className="space-y-3 p-3">
              <div className="flex items-center gap-2">
                <HardDrive className="h-3.5 w-3.5 text-faint" />
                <span className="text-sm text-muted">Storage used</span>
                <span className="numeric text-sm text-ink">
                  {usage
                    ? `${(usage.used / 1e6).toFixed(1)} MB of ${(usage.quota / 1e6).toFixed(0)} MB`
                    : "not reported"}
                </span>
                {usage && usage.quota > 0 && (
                  <span className="w-32">
                    <ConfidenceBar value={Math.min(1, usage.used / usage.quota)} />
                  </span>
                )}
              </div>
              {storage && (
                <p className="numeric text-2xs text-faint">
                  schema v{storage.schemaVersion} · {storage.counts.analyses} analyses · {storage.counts.images} images
                  · {storage.counts.profiles} profiles
                  {storage.migratedAt ? ` · migrated ${formatRelative(storage.migratedAt)}` : ""}
                </p>
              )}
              <Divider />
              <div className="rounded border border-line/70 bg-canvas/30 px-2 py-1.5">
                <div className="text-sm text-ink">Photographs stay in this browser</div>
                <p className="mt-0.5 text-2xs leading-relaxed text-faint">
                  Images are stored as local IndexedDB blobs and exposed to the UI only through short-lived object URLs.
                  They are never uploaded by the measurement pipeline; only the vision features can send them, and only
                  with the consent toggle above. Deleting an analysis deletes its images.
                </p>
              </div>
              <Field label="Remember conversations">
                <Switch
                  checked={settings.privacy.rememberChats}
                  onChange={(checked) => update((draft) => void (draft.privacy.rememberChats = checked))}
                  label="Store FaceGPT chats locally"
                />
              </Field>
              <Field label="Retention" hint="Deletes analyses older than the selected window when the app starts.">
                <Select
                  value={settings.privacy.retentionDays ?? "never"}
                  onChange={(event) =>
                    update(
                      (draft) =>
                        void (draft.privacy.retentionDays =
                          event.target.value === "never" ? null : Number(event.target.value)),
                    )
                  }
                >
                  <option value="never">keep everything</option>
                  <option value="30">30 days</option>
                  <option value="90">90 days</option>
                  <option value="365">1 year</option>
                </Select>
              </Field>
            </div>
          </Panel>

          <FreeUpSpace
            onChanged={() => {
              void describeStorage().then(setStorage);
              void navigator.storage?.estimate?.().then((e) => setUsage({ used: e.usage ?? 0, quota: e.quota ?? 0 }));
            }}
          />

          <Panel>
            <PanelHeader
              title="Export & import"
              subtitle="A single JSON file contains analyses, images, profiles, chats and prompts."
              dense
            />
            <div className="flex flex-wrap gap-2 p-3">
              <Button
                size="sm"
                variant="secondary"
                leadingIcon={<Download className="h-3.5 w-3.5" />}
                onClick={async () => {
                  try {
                    // The file is read from storage, so a change still waiting to be written would be
                    // missing from it. Pending changes are written first; one that cannot be written
                    // is named instead of being left out silently.
                    const pending = await beforeExport();
                    const data = await exportAllData();
                    // Settings live in localStorage (synchronous hydration) but belong in a backup.
                    const payload = {
                      ...data,
                      settings: [
                        ...data.settings.filter((record) => record.key !== SETTINGS_BACKUP_KEY),
                        ...settingsToRecords(settings),
                      ],
                    };
                    downloadJson(payload, `facelab-backup-${new Date().toISOString().slice(0, 10)}.json`);
                    toast.success(
                      "Backup exported",
                      `Format v${payload.version} · ${payload.analyses.length} analyses · ${payload.images.length} images`,
                    );
                    if (!pending.stored) {
                      toast.warn(
                        "Some changes are not in the file",
                        `${pending.missing.slice(0, 3).join(", ")}${pending.missing.length > 3 ? "…" : ""} could not be written to local storage before the export, so the file has the last saved version.`,
                      );
                    }
                    if (payload.skipped.length) {
                      toast.warn(
                        "Some records were not exported",
                        `${payload.skipped.length} unreadable record(s) were left out: ${payload.skipped[0].reason}`,
                      );
                    }
                  } catch (error) {
                    toast.error("Export failed", error instanceof Error ? error.message : "Unknown error");
                  }
                }}
              >
                Export everything
              </Button>
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-line px-2 py-1 text-sm text-muted hover:text-ink">
                <Upload className="h-3.5 w-3.5" />
                {importing ? "Importing…" : "Import backup"}
                <input
                  type="file"
                  accept="application/json"
                  className="hidden"
                  onChange={async (event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (!file) return;
                    setImporting(true);
                    try {
                      const text = await file.text();
                      // Validate and migrate before touching the database, so the dialog can show
                      // exactly what is in the file and a bad file never opens a transaction.
                      const payload = migratePortableExport(JSON.parse(text));
                      setImportPolicy("skip");
                      setPendingImport({ fileName: file.name, payload });
                    } catch (error) {
                      toast.error("Import failed", error instanceof Error ? error.message : "Invalid file");
                    } finally {
                      setImporting(false);
                    }
                  }}
                />
              </label>
              <Button
                size="sm"
                variant="danger"
                leadingIcon={<Trash2 className="h-3.5 w-3.5" />}
                onClick={() => setDeleteOpen(true)}
              >
                Delete all local data
              </Button>
            </div>
          </Panel>
        </div>
      )}

      {tab === "detection" && (
        <Panel>
          <PanelHeader
            title="Landmark detection"
            subtitle="MediaPipe Face Landmarker runs in the browser via WASM."
            dense
          />
          <div className="grid grid-cols-1 gap-3 p-3">
            <Field
              label="Model URLs"
              hint="Tried in order. Leave empty to use the bundled path and the official CDN fallback."
            >
              <Textarea
                rows={3}
                value={settings.detection.modelUrls.join("\n")}
                onChange={(event) =>
                  update((draft) => {
                    draft.detection.modelUrls = event.target.value
                      .split("\n")
                      .map((line) => line.trim())
                      .filter(Boolean);
                  })
                }
                placeholder="/models/face_landmarker.task"
                className="font-mono text-xs"
              />
            </Field>
            <Field
              label="Delegate"
              hint="The CPU computes the same landmarks on every device, which is what makes two measurements comparable. The GPU computes in the graphics driver: results differ by a few pixels from the CPU's and between devices, and it falls back to the CPU when it fails. The delegate that produced a detection is recorded with it and shown in the editor's Quality tab."
            >
              <Select
                value={settings.detection.delegate}
                data-testid="detection-delegate"
                onChange={(event) =>
                  update((draft) => {
                    draft.detection.delegate = event.target.value === "GPU" ? "GPU" : "CPU";
                    // Marks the value as a choice, so it survives a later change of the default.
                    draft.detection.delegateChosen = true;
                  })
                }
              >
                <option value="CPU">CPU — default, repeatable</option>
                <option value="GPU">GPU — optional, device-dependent results</option>
              </Select>
            </Field>
            <Field label="Auto-run">
              <Switch
                checked={settings.detection.autoRunOnOpen}
                onChange={(checked) => update((draft) => void (draft.detection.autoRunOnOpen = checked))}
                label="Detect automatically when the editor opens"
              />
            </Field>
            <p className="text-xs leading-relaxed text-faint">
              The model file is downloaded once and cached by the browser. Without it, detection fails with an explicit
              message and you can place every landmark manually — measurements work identically either way.
            </p>
          </div>
        </Panel>
      )}

      {tab === "interface" && (
        <div className="space-y-3">
          <Panel>
            <PanelHeader title="Appearance" dense />
            <div className="grid grid-cols-1 gap-3 p-3 sm:grid-cols-2">
              <Field label="Theme" hint="Kept in this browser only. Light is the default.">
                <Select
                  value={theme}
                  onChange={(event) => {
                    if (!isTheme(event.target.value)) return;
                    setTheme(event.target.value);
                    saveTheme(event.target.value);
                    applyTheme(event.target.value);
                  }}
                >
                  {THEMES.map((t) => (
                    <option key={t} value={t}>
                      {THEME_LABELS[t]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field
                label="Overlays"
                hint="Guides and metric constructions drawn over photographs outside the editor. The editor always draws them — that is its job."
              >
                <Switch
                  checked={settings.ui.showOverlays}
                  onChange={(checked) => update((draft) => void (draft.ui.showOverlays = checked))}
                  label="Show overlays on analysis photographs"
                />
              </Field>
              <Field
                label="Landmark labels"
                hint="Takes effect the next time the editor opens; the toolbar's eye button still overrides it for the session."
              >
                <Switch
                  checked={settings.ui.showLandmarkLabels}
                  onChange={(checked) => update((draft) => void (draft.ui.showLandmarkLabels = checked))}
                  label="Label landmarks in the editor by default"
                />
              </Field>
              <Field
                label="Motion"
                hint="Animations shorten to almost nothing. Your operating system's own reduce-motion setting is always honoured, whatever this says."
              >
                <Switch
                  checked={settings.ui.reduceMotion}
                  onChange={(checked) => update((draft) => void (draft.ui.reduceMotion = checked))}
                  label="Reduce animations"
                />
              </Field>
            </div>
          </Panel>

          <Panel>
            <PanelHeader
              title="Getting started"
              subtitle="The guided start appears on the dashboard while no analysis exists."
              dense
            />
            <div className="grid grid-cols-1 gap-3 p-3 sm:grid-cols-2">
              <Field
                label="Onboarding"
                hint={
                  settings.onboardingDismissed
                    ? "Hidden. It stays hidden until you open it, even after every analysis is deleted."
                    : "Shown whenever the library is empty."
                }
              >
                <Button
                  size="xs"
                  variant="secondary"
                  onClick={() => update((draft) => void (draft.onboardingDismissed = false))}
                >
                  {settings.onboardingDismissed ? "Show the guided start again" : "Guided start is shown"}
                </Button>
              </Field>
              <Field
                label="Reset preferences"
                hint="Every preference on these tabs returns to its default. Analyses, images and profiles are untouched."
              >
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => {
                    reset();
                    toast.info("Preferences reset", "Analyses and images were not touched.");
                  }}
                >
                  Restore defaults
                </Button>
              </Field>
            </div>
          </Panel>
        </div>
      )}

      {tab === "about" && (
        <div className="space-y-3">
          <Panel className="p-3">
            <div className="text-base text-ink">FaceLab</div>
            <div className="numeric text-xs text-faint">
              app 0.1.0 · engine {ENGINE_VERSION} · React / Vite / TypeScript
            </div>
            <p className="mt-1.5 max-w-2xl text-xs leading-relaxed text-muted">
              An experimental facial anthropometry workbench. Geometry is computed deterministically from landmarks;
              models only explain what the engine already produced. Reference bands are drawn from clinical
              anthropometry, published aesthetic literature and clearly-labelled heuristics — each metric declares
              which.
            </p>
            <div className="mt-2 grid grid-cols-1 gap-1 text-xs text-faint sm:grid-cols-2">
              <div className="flex items-center gap-1">
                <CheckCircle2 className="h-3 w-3 text-good" /> Deterministic measurements
              </div>
              <div className="flex items-center gap-1">
                <CheckCircle2 className="h-3 w-3 text-good" /> Local-first storage
              </div>
              <div className="flex items-center gap-1">
                <CheckCircle2 className="h-3 w-3 text-good" /> Provenance on every value
              </div>
              <div className="flex items-center gap-1">
                <CheckCircle2 className="h-3 w-3 text-good" /> No key in the browser
              </div>
              <div className="flex items-center gap-1">
                <CheckCircle2 className="h-3 w-3 text-good" /> Optional AI, never required
              </div>
              <div className="flex items-center gap-1">
                <CheckCircle2 className="h-3 w-3 text-good" /> Full export and deletion
              </div>
            </div>
          </Panel>
          <Panel className="p-3">
            <div className="micro-label mb-1">Not medical</div>
            <p className="text-xs leading-relaxed text-muted">
              FaceLab does not diagnose, does not assess health and does not rate human worth. It is a measurement and
              visualisation tool for aesthetic self-study. Scores express agreement with a declared model, nothing more.
            </p>
          </Panel>
        </div>
      )}

      <Modal
        open={!!pendingImport}
        onClose={() => setPendingImport(null)}
        title="Import backup"
        description={
          pendingImport
            ? `${pendingImport.fileName} — format v${pendingImport.payload.version}, ${pendingImport.payload.counts.analyses} analyses, ${pendingImport.payload.counts.images} images, ${pendingImport.payload.counts.profiles} profiles.`
            : undefined
        }
        footer={
          <>
            <Button size="sm" variant="ghost" onClick={() => setPendingImport(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              loading={importing}
              onClick={async () => {
                if (!pendingImport) return;
                setImporting(true);
                try {
                  // Pending edits are written first, so the import sees them; afterwards the analysis
                  // held in memory is released, because the stored copy may now be the newer one.
                  await beforeStorageChange();
                  const summary = await importAllData(pendingImport.payload, {
                    includeImages: true,
                    onConflict: importPolicy,
                  });
                  if (importPolicy === "replace") {
                    const restored = settingsFromRecords(pendingImport.payload.settings);
                    if (restored) replaceSettings(restored);
                  }
                  await afterStorageChange();
                  setPendingImport(null);
                  toast.success(
                    "Backup imported",
                    `${summary.analyses} analyses · ${summary.images} images · ${summary.profiles} profiles`,
                  );
                  if (summary.conflicts > 0) {
                    toast.info(
                      `${summary.conflicts} id conflict(s)`,
                      importPolicy === "skip"
                        ? "Existing records were kept; nothing was overwritten."
                        : importPolicy === "replace"
                          ? "Existing records with the same id were replaced."
                          : `${summary.copied.length} record(s) were imported as copies.`,
                    );
                  }
                  if (summary.skipped.length) {
                    const first = summary.skipped[0];
                    toast.warn(
                      "Some records were skipped",
                      `${summary.skipped.length} unreadable record(s), starting with ${first.kind} "${first.id}": ${first.reason}`,
                    );
                  }
                  if (summary.foreignOwners.length) {
                    toast.info(
                      "Imported from another owner",
                      `${summary.foreignOwners.join(", ")} — ownership is preserved as recorded in the file.`,
                    );
                  }
                } catch (error) {
                  toast.error("Import failed", error instanceof Error ? error.message : "Unknown error");
                } finally {
                  setImporting(false);
                }
              }}
            >
              Import
            </Button>
          </>
        }
      >
        <div className="space-y-2">
          <p className="text-sm leading-relaxed text-muted">
            Some records in this file may share an id with something already in this workspace. Choose what should
            happen:
          </p>
          {(
            [
              {
                id: "skip" as ImportConflictPolicy,
                title: "Keep mine (recommended)",
                detail:
                  "Existing records win; only new records are added. Merging someone else's backup cannot change your data.",
              },
              {
                id: "copy" as ImportConflictPolicy,
                title: "Keep both",
                detail:
                  "Matching records are imported under new ids, including their images, so both versions survive.",
              },
              {
                id: "replace" as ImportConflictPolicy,
                title: "Replace mine",
                detail:
                  "Matching records are overwritten — what restoring your own backup usually means. Settings are restored too.",
              },
            ] as const
          ).map((option) => (
            <button
              key={option.id}
              type="button"
              onClick={() => setImportPolicy(option.id)}
              className={cn(
                "w-full rounded-md border px-2.5 py-2 text-left transition-colors",
                importPolicy === option.id
                  ? "border-accent/60 bg-accent/[0.07]"
                  : "border-line hover:border-line/80 hover:bg-raised/40",
              )}
            >
              <div className="flex items-center gap-2">
                <span
                  className={cn(
                    "h-2.5 w-2.5 rounded-full border",
                    importPolicy === option.id ? "border-accent bg-accent" : "border-line",
                  )}
                />
                <span className="text-sm text-ink">{option.title}</span>
              </div>
              <p className="mt-1 pl-[18px] text-xs leading-relaxed text-faint">{option.detail}</p>
            </button>
          ))}
          {!!pendingImport?.payload.skipped.length && (
            <Callout tone="warn" title={`${pendingImport.payload.skipped.length} unreadable record(s) in this file`}>
              <span className="text-xs">{pendingImport.payload.skipped[0].reason}</span>
            </Callout>
          )}
        </div>
      </Modal>

      <Modal
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title="Delete all local data?"
        description="Every analysis, image, profile, chat, prompt and preference stored by FaceLab in this browser will be removed. Server-side API keys are not touched — remove those from the AI tab."
        footer={
          <>
            <Button size="sm" variant="ghost" onClick={() => setDeleteOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="danger"
              onClick={async () => {
                try {
                  // Through the store: a save that is still pending would otherwise write the open
                  // analysis back after everything has been deleted.
                  await wipeLocalData();
                  releaseAll();
                  try {
                    localStorage.removeItem("facelab.settings.v2");
                  } catch {
                    /* storage may be blocked */
                  }
                  reset();
                  await refreshProfiles();
                  setDeleteOpen(false);
                  toast.success("Local data deleted");
                } catch (error) {
                  toast.error("Deletion failed", error instanceof Error ? error.message : "Unknown error");
                }
              }}
            >
              Delete everything
            </Button>
          </>
        }
      >
        <div className="flex items-center gap-2 text-sm text-muted">
          <ShieldCheck className="h-4 w-4 text-warn" />
          Export a backup first if you might want this data later.
        </div>
      </Modal>
    </Page>
  );
}
