import * as React from "react";
import { BookOpen, CheckCircle2, Clock } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Checkbox } from "@/components/ui/Controls";
import { Badge } from "@/components/ui/Indicators";
import { Callout, Panel } from "@/components/ui/Surfaces";
import { pickLocale, useLocale } from "@/lib/i18n";
import { describeSocialError, isSocialSchemaMissing } from "@/lib/social/errors";
import { listCompletedGuideIds, listCuratedGuides, setGuideCompleted } from "@/lib/social/guides";
import {
  GUIDE_CATEGORIES,
  SEED_BILINGUAL_GUIDES,
  createSeedCatalogSandbox,
  mapCloudGuideToItem,
  readCatalogSandbox,
  toggleSandboxGuideCompleted,
  toggleSandboxGuideStep,
  writeCatalogSandbox,
  type BilingualGuideItem,
  type CatalogSandboxState,
} from "@/lib/social/forumGuidesSandbox";
import type { GuideCategory } from "@/lib/social/types";
import { supabase } from "@/lib/supabase";
import { useAppCapabilities, useAuthStore } from "@/store/auth";

export interface GuidesTabProps {
  compact?: boolean;
}

export function GuidesTab({ compact = false }: GuidesTabProps = {}) {
  const locale = useLocale();
  const L = <T,>(en: T, pl: T): T => pickLocale(locale, { en, pl });

  const capabilities = useAppCapabilities();
  const user = useAuthStore((s) => s.user);

  const [sandbox, setSandbox] = React.useState<CatalogSandboxState>(() => createSeedCatalogSandbox());
  const [cloudGuides, setCloudGuides] = React.useState<BilingualGuideItem[] | null>(null);
  const [cloudCompletedIds, setCloudCompletedIds] = React.useState<string[]>([]);
  const [usingCloud, setUsingCloud] = React.useState(false);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [category, setCategory] = React.useState<GuideCategory | "all">("all");

  React.useEffect(() => {
    setSandbox(readCatalogSandbox());
  }, []);

  React.useEffect(() => {
    const client = capabilities.readSocial ? supabase() : null;
    if (!client) {
      setUsingCloud(false);
      setCloudGuides(null);
      return;
    }

    let active = true;
    void Promise.all([
      listCuratedGuides(client, { locale }),
      user ? listCompletedGuideIds(client, user.id) : Promise.resolve([]),
    ])
      .then(([rows, completed]) => {
        if (!active) return;
        if (rows.length > 0) {
          setCloudGuides(rows.map(mapCloudGuideToItem));
          setCloudCompletedIds(completed);
          setUsingCloud(true);
        } else {
          setUsingCloud(false);
          setCloudGuides(null);
        }
      })
      .catch((err) => {
        if (!active) return;
        if (!isSocialSchemaMissing(err as { code?: string; message?: string })) {
          setNotice(describeSocialError(err as { code?: string; message?: string }, locale));
        }
        setUsingCloud(false);
      });

    return () => {
      active = false;
    };
  }, [capabilities.readSocial, locale, user]);

  const updateSandbox = React.useCallback((updater: (prev: CatalogSandboxState) => CatalogSandboxState) => {
    setSandbox((prev) => {
      const next = updater(prev);
      writeCatalogSandbox(next);
      return next;
    });
  }, []);

  const guides = usingCloud && cloudGuides ? cloudGuides : SEED_BILINGUAL_GUIDES;
  const completedSet = React.useMemo(
    () => new Set(usingCloud ? cloudCompletedIds : sandbox.completedGuideIds),
    [usingCloud, cloudCompletedIds, sandbox.completedGuideIds],
  );
  const checkedStepsSet = React.useMemo(() => new Set(sandbox.checkedStepKeys), [sandbox.checkedStepKeys]);

  const filteredGuides = React.useMemo(
    () => guides.filter((g) => category === "all" || g.category === category),
    [guides, category],
  );

  const handleToggleCompleted = async (guide: BilingualGuideItem) => {
    const nextCompleted = !completedSet.has(guide.id);
    const stepIds = guide.steps.map((s) => s.id);
    updateSandbox((prev) => toggleSandboxGuideCompleted(prev, guide.id, stepIds));

    if (usingCloud && capabilities.writeSocial && user) {
      const client = supabase();
      if (!client) return;
      setCloudCompletedIds((prev) =>
        nextCompleted ? Array.from(new Set([...prev, guide.id])) : prev.filter((id) => id !== guide.id),
      );
      try {
        await setGuideCompleted(client, user.id, guide.id, nextCompleted);
      } catch (err) {
        setNotice(describeSocialError(err as { code?: string; message?: string }, locale));
      }
    }
  };

  const handleToggleStep = (guide: BilingualGuideItem, stepId: string) => {
    const allStepIds = guide.steps.map((s) => s.id);
    updateSandbox((prev) => toggleSandboxGuideStep(prev, guide.id, stepId, allStepIds));
  };

  return (
    <div className="space-y-4" data-testid="curated-guides-checklists">
      {notice ? (
        <Callout tone="warn" title={L("Notice", "Informacja")}>
          {notice}
        </Callout>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BookOpen className="h-4 w-4 text-accent" aria-hidden />
          <h2 className="text-base font-semibold text-ink">
            {L("Bilingual Action Checklists (EN / PL)", "Dwujęzyczne poradniki z checklistami (PL / EN)")}
          </h2>
          <Badge tone="good">
            {L(`${completedSet.size}/${guides.length} completed`, `Ukończono ${completedSet.size}/${guides.length}`)}
          </Badge>
        </div>

        <div className="flex flex-wrap gap-1.5" role="group" aria-label={L("Guide categories", "Kategorie poradników")}>
          <Button
            type="button"
            size="xs"
            variant={category === "all" ? "primary" : "outline"}
            onClick={() => setCategory("all")}
          >
            {L("All", "Wszystkie")}
          </Button>
          {GUIDE_CATEGORIES.map((cat) => (
            <Button
              key={cat.id}
              type="button"
              size="xs"
              variant={category === cat.id ? "primary" : "outline"}
              onClick={() => setCategory(cat.id)}
            >
              {L(cat.en, cat.pl)}
            </Button>
          ))}
        </div>
      </div>

      <div className={compact ? "grid gap-4 md:grid-cols-2" : "grid gap-4 lg:grid-cols-2"}>
        {filteredGuides.map((guide) => {
          const isCompleted = completedSet.has(guide.id);
          const doneSteps = guide.steps.filter((s) => checkedStepsSet.has(`${guide.id}:${s.id}`)).length;
          return (
            <article key={guide.id} data-testid={`curated-guide-${guide.slug}`}>
              <Panel className="flex h-full flex-col justify-between gap-4 p-4 sm:p-5">
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone="accent">{guide.category}</Badge>
                      <Badge tone="neutral">{guide.difficulty}</Badge>
                      <span className="inline-flex items-center gap-1 text-xs text-faint">
                        <Clock className="h-3 w-3" aria-hidden />
                        {guide.read_minutes} min
                      </span>
                    </div>
                    {isCompleted ? (
                      <Badge tone="good">
                        <CheckCircle2 className="h-3 w-3" aria-hidden />
                        {L("Done", "Ukończono")}
                      </Badge>
                    ) : null}
                  </div>

                  <div>
                    <h3 className="text-base font-semibold text-ink">{L(guide.title.en, guide.title.pl)}</h3>
                    <p className="mt-1 text-xs leading-relaxed text-muted">{L(guide.summary.en, guide.summary.pl)}</p>
                  </div>

                  <div className="space-y-2 rounded-xl border border-line bg-raised p-3">
                    <p className="text-xs font-semibold text-ink">
                      {L(
                        `Step checklist (${doneSteps}/${guide.steps.length})`,
                        `Checklista kroków (${doneSteps}/${guide.steps.length})`,
                      )}
                    </p>
                    <div className="space-y-2">
                      {guide.steps.map((step) => {
                        const checked = checkedStepsSet.has(`${guide.id}:${step.id}`) || isCompleted;
                        return (
                          <Checkbox
                            key={step.id}
                            checked={checked}
                            onChange={() => handleToggleStep(guide, step.id)}
                            label={L(step.en, step.pl)}
                          />
                        );
                      })}
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-end border-t border-line pt-3">
                  <Button
                    type="button"
                    size="xs"
                    variant={isCompleted ? "secondary" : "primary"}
                    onClick={() => void handleToggleCompleted(guide)}
                    leadingIcon={<CheckCircle2 className="h-3.5 w-3.5" aria-hidden />}
                  >
                    {isCompleted ? L("Completed", "Ukończono") : L("Mark guide complete", "Oznacz jako ukończony")}
                  </Button>
                </div>
              </Panel>
            </article>
          );
        })}
      </div>
    </div>
  );
}
