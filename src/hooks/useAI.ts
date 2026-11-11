"use client";

import * as React from "react";
import { useSettingsStore } from "@/store/settings";
import { PROVIDER_BY_ID, AI_TASK_LABEL, type AITask, type ProviderStatus } from "@/ai/catalog";
import { resolveTaskBinding } from "@/lib/settings";
import { fetchProviders, AIError } from "@/ai/client";

export interface ResolvedBinding {
  providerId: string;
  model: string;
  label: string;
  local: boolean;
}

/**
 * Server-side provider status + per-task model resolution.
 *
 * Resolution order: explicit task binding from settings → first configured provider. A binding with no
 * model falls back to the provider's first suggested model, which keeps a task usable as soon as a
 * provider is configured.
 */
export const useAI = () => {
  const settings = useSettingsStore((s) => s.settings);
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

  const toBinding = React.useCallback(
    (providerId: string, model: string | undefined): ResolvedBinding | null => {
      const definition = PROVIDER_BY_ID[providerId];
      if (!definition) return null;
      return {
        providerId,
        model: model?.trim() || definition.suggestedModels[0] || "",
        label: definition.label,
        local: definition.local,
      };
    },
    []
  );

  const bindingFor = React.useCallback(
    (task: AITask): ResolvedBinding | null => {
      const explicit = settings.ai.taskBindings[task];
      if (explicit) {
        const status = providers.find((p) => p.id === explicit.providerId);
        const definition = PROVIDER_BY_ID[explicit.providerId];
        const usable = definition && (!definition.requiresKey || status?.hasKey);
        if (usable) return toBinding(explicit.providerId, explicit.model);
      }
      const fallback = resolveTaskBinding(
        settings,
        task,
        providers.map((p) => ({ providerId: p.id, hasKey: p.hasKey, kind: p.kind }))
      );
      if (!fallback) return null;
      return toBinding(fallback.providerId, fallback.model);
    },
    [providers, settings, toBinding]
  );

  const taskLabel = (task: AITask) => AI_TASK_LABEL[task];
  const configuredCount = providers.filter((p) => p.hasKey || PROVIDER_BY_ID[p.id]?.requiresKey === false).length;

  return { providers, loading, error, refresh, bindingFor, taskLabel, configuredCount, settings };
};
