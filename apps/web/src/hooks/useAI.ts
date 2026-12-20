import * as React from "react";
import { useSettingsStore } from "@/store/settings";
import { AI_TASK_LABEL, PROVIDER_BY_ID, type AITask, type ProviderStatus } from "@facelab/ai/catalog";
import { resolveTaskBinding } from "@/lib/settings";
import { fetchProviders, AIError, isAiServerConfigured } from "@/ai/client";
import { getProviderCatalogMeta } from "@/ai/browserDirect";

export interface ResolvedBinding {
  providerId: string;
  model: string;
  label: string;
  local: boolean;
}

/**
 * Server-side or browser-direct provider status + per-task model resolution.
 *
 * Resolution order: explicit task binding from settings → first configured provider. On static
 * deployments without an API backend, unconfigured local runtimes and the offline demo entry do not
 * count as active external bindings so the consumer chat remains cleanly focused.
 */
export const useAI = () => {
  const settings = useSettingsStore((s) => s.settings);
  const serverConfigured = isAiServerConfigured();
  const [providers, setProviders] = React.useState<ProviderStatus[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const refresh = React.useCallback(async () => {
    setLoading(true);
    try {
      const next = await fetchProviders();
      setProviders(next);
      setError(null);
    } catch (err) {
      setError(err instanceof AIError ? err.message : "Could not read provider status");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void refresh();
  }, [refresh]);

  const toBinding = React.useCallback((providerId: string, model: string | undefined): ResolvedBinding | null => {
    const meta = getProviderCatalogMeta(providerId);
    if (!meta) return null;
    return {
      providerId,
      model: model?.trim() || meta.suggestedModels[0] || "",
      label: meta.label,
      local: meta.local,
    };
  }, []);

  const usableProviders = React.useMemo(
    () => (serverConfigured ? providers : providers.filter((p) => p.hasKey || (p.configured && p.id !== "demo"))),
    [providers, serverConfigured],
  );

  const bindingFor = React.useCallback(
    (task: AITask): ResolvedBinding | null => {
      const explicit = settings.ai.taskBindings[task];
      if (explicit) {
        const status = usableProviders.find((p) => p.id === explicit.providerId);
        const meta = getProviderCatalogMeta(explicit.providerId);
        const usable = Boolean(
          meta && status && (status.hasKey || (!meta.requiresKey && (serverConfigured || status.configured))),
        );
        if (usable) return toBinding(explicit.providerId, explicit.model);
      }
      const fallback = resolveTaskBinding(
        settings,
        task,
        usableProviders.map((p) => ({ providerId: p.id, hasKey: p.hasKey, kind: p.kind })),
      );
      if (!fallback) return null;
      return toBinding(fallback.providerId, fallback.model);
    },
    [usableProviders, serverConfigured, settings, toBinding],
  );

  const taskLabel = (task: AITask) => AI_TASK_LABEL[task];
  const configuredCount = serverConfigured
    ? providers.filter((p) => p.hasKey || PROVIDER_BY_ID[p.id]?.requiresKey === false).length
    : usableProviders.length;

  return { providers, loading, error, refresh, bindingFor, taskLabel, configuredCount, settings, serverConfigured };
};
