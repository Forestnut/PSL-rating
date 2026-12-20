import * as React from "react";
import { KeyRound, RefreshCw } from "lucide-react";
import { toast } from "@/store/ui";
import { type ModelInfo, type ProviderDefinition, type ProviderStatus } from "@facelab/ai/catalog";
import { clearProviderKey, fetchModels, probeProvider, saveProviderCredentials, AIError } from "@/ai/client";
import { cn, formatRelative } from "@/lib/utils";
import { Button } from "@/components/ui/Button";
import { Badge, StatusDot } from "@/components/ui/Indicators";
import { Panel } from "@/components/ui/Surfaces";
import { Field, Input } from "@/components/ui/Controls";

export const ProviderCard = ({
  definition,
  status,
  serverMode = true,
  onRefresh,
}: {
  definition: ProviderDefinition;
  status?: ProviderStatus;
  serverMode?: boolean;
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
        serverMode
          ? "The key is stored on the server and never sent to the browser again."
          : "Saved locally in this browser for direct access — never uploaded to FaceLab servers.",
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
            <StatusDot
              tone={
                isDemo || status?.hasKey || (serverMode ? !definition.requiresKey : Boolean(status?.configured))
                  ? "good"
                  : "neutral"
              }
            />
            <span className="text-base text-ink">{definition.label}</span>
            {definition.local && <Badge tone="good">local</Badge>}
            {status?.source === "environment" && <Badge tone="measured">env</Badge>}
            {status?.source === "vault" && <Badge tone="manual">{serverMode ? "vault" : "browser"}</Badge>}
          </div>
          <p className="mt-0.5 max-w-lg text-xs leading-relaxed text-faint">{definition.notes}</p>
        </div>
        {definition.docsUrl && (
          <a
            href={definition.docsUrl}
            target="_blank"
            rel="noreferrer"
            className="tap-link text-xs text-accent hover:underline"
          >
            docs
          </a>
        )}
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
              hint={
                serverMode
                  ? "Sent once to the server; never persisted in the browser."
                  : "Stored locally in this browser; sent only to this provider."
              }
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
