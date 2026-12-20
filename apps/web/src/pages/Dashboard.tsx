import { isEmptySnapshot, newestScoredSnapshot } from "@facelab/domain/analysis/snapshots";
import type { Analysis, AnalysisSnapshot } from "@facelab/domain/analysis/types";
import { Page } from "@/components/layout/Page";
import * as React from "react";
import { Link } from "react-router";
import { motion } from "motion/react";
import { AlertTriangle, ArrowUpRight, Camera, Eye, ScanFace, Trash2 } from "lucide-react";
import { useAnalysisLibrary, useAnalysisStore } from "@/store/analysis";
import { AnalysisCard } from "@/components/analysis/AnalysisCard";
import { Onboarding } from "@/components/analysis/Onboarding";
import { SnapshotViewerModal } from "@/components/analysis/SnapshotViewerModal";
import { Button } from "@/components/ui/Button";
import { AnimatedNumber } from "@/components/ui/AnimatedNumber";
import { Modal } from "@/components/ui/Overlay";
import { Skeleton } from "@/components/ui/Surfaces";
import { TrendChart, scoreColor } from "@/components/ui/DataViz";
import { METRIC_CATEGORY_LABEL } from "@facelab/domain/scoring/types";
import { useImageUrl } from "@/hooks/useAnalysisData";
import { pickLocale, useLocale, type Locale } from "@/lib/i18n";
import { formatRelative } from "@/lib/utils";
import { useSettingsStore } from "@/store/settings";
import { toast } from "@/store/ui";

const PL_PILLAR_LABELS: Record<string, string> = {
  features: "Cechy",
  harmony: "Harmonia",
  "harmony.front": "Przód",
  "harmony.front.balance": "Przód",
  "harmony.side": "Profil",
  angularity: "Struktura",
  dimorphism: "Dymorfizm",
  symmetry: "Symetria",
};

const pillarLabel = (id: string, locale: Locale) => {
  if (locale === "pl")
    return PL_PILLAR_LABELS[id] ?? METRIC_CATEGORY_LABEL[id as keyof typeof METRIC_CATEGORY_LABEL] ?? id;
  return id === "features" ? "Features" : (METRIC_CATEGORY_LABEL[id as keyof typeof METRIC_CATEGORY_LABEL] ?? id);
};

interface RecentSnapshotItem {
  analysisId: string;
  analysisName: string;
  snapshot: AnalysisSnapshot;
}

/** The newest analysis, large: the face, the one number, the pillars, and where to go next. */
const LatestHero = ({ onDelete }: { onDelete: (analysis: Analysis) => void }) => {
  const locale = useLocale();
  const L = <T,>(en: T, pl: T): T => pickLocale(locale, { en, pl });
  const library = useAnalysisLibrary();
  const latest = library[0];
  const image = latest?.images.find((i) => i.role === "front") ?? latest?.images[0];
  const url = useImageUrl(image?.blobId);
  if (!latest) return null;
  const snapshot = newestScoredSnapshot(latest);
  const scale = snapshot?.scores.scale ?? latest.profile.scale;
  const display = snapshot?.scores.display ?? null;
  const percent = display === null ? null : ((display - scale.min) / (scale.max - scale.min)) * 100;
  const pillars = Object.entries(snapshot?.summary.pillars ?? {}).filter(([, v]) => v !== null) as [string, number][];

  return (
    <section className="panel grid grid-cols-1 gap-6 p-5 sm:p-6 md:grid-cols-[220px_1fr]" data-testid="latest-analysis">
      <div className="overflow-hidden rounded-2xl bg-raised md:h-[270px]">
        {url ? (
          <img src={url} alt="" className="h-56 w-full object-cover object-[50%_25%] md:h-full" />
        ) : (
          <div className="flex h-56 items-center justify-center text-faint md:h-full">
            <Camera className="h-6 w-6" aria-hidden />
          </div>
        )}
      </div>
      <div className="flex min-w-0 flex-col justify-between gap-5">
        <div>
          <div className="text-xs font-medium uppercase tracking-wider text-faint">
            {L("Latest scan", "Ostatni skan")}
          </div>
          <h2 className="mt-1 truncate text-xl font-semibold tracking-tight text-ink" title={latest.name}>
            {latest.name}
          </h2>
          <div className="mt-4 flex items-end gap-3">
            {display === null ? (
              <span className="text-md text-muted">
                {L("Not scored yet. Open to check landmarks.", "Brak wyniku. Otwórz, aby sprawdzić punkty.")}
              </span>
            ) : (
              <>
                <span
                  className="numeric text-[52px] font-semibold leading-none tracking-tight"
                  style={{ color: scoreColor(percent) }}
                >
                  <AnimatedNumber value={display} decimals={scale.decimals} />
                </span>
                <span className="pb-1.5 text-sm text-muted">
                  {scale.label}
                  {snapshot?.scores.tier ? ` · ${snapshot.scores.tier}` : ""}
                </span>
              </>
            )}
          </div>
        </div>
        {pillars.length > 0 && (
          <ul className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
            {pillars.slice(0, 6).map(([id, value]) => (
              <li key={id} className="min-w-0">
                <div className="flex items-baseline justify-between gap-2 text-xs">
                  <span className="truncate text-muted">{pillarLabel(id, locale)}</span>
                  <span className="numeric font-semibold text-ink">{Math.round(value)}</span>
                </div>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-raised">
                  <motion.div
                    className="h-full rounded-full"
                    style={{ background: scoreColor(value) }}
                    initial={{ width: 0 }}
                    animate={{ width: `${Math.max(2, Math.min(100, value))}%` }}
                    transition={{ type: "spring", stiffness: 120, damping: 22 }}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Link to={`/analysis/${latest.id}`}>
            <Button variant="primary" trailingIcon={<ArrowUpRight className="h-4 w-4" />}>
              {L("Open results", "Otwórz wyniki")}
            </Button>
          </Link>
          <Link to={`/analysis/${latest.id}/editor`}>
            <Button variant="secondary">{L("Edit landmarks", "Edytuj punkty")}</Button>
          </Link>
          <Button
            type="button"
            variant="ghost"
            leadingIcon={<Trash2 className="h-4 w-4" aria-hidden />}
            onClick={() => onDelete(latest)}
            className="text-muted hover:text-bad"
          >
            {L("Delete", "Usuń")}
          </Button>
        </div>
      </div>
    </section>
  );
};

export default function DashboardPage() {
  const locale = useLocale();
  const L = <T,>(en: T, pl: T): T => pickLocale(locale, { en, pl });
  const library = useAnalysisLibrary();
  const hydrated = useAnalysisStore((s) => s.hydrated);
  const loading = useAnalysisStore((s) => s.loading);
  const removeAnalysis = useAnalysisStore((s) => s.removeAnalysis);
  const onboardingDismissed = useSettingsStore((s) => s.settings.onboardingDismissed);

  const updateSettings = useSettingsStore((s) => s.update);
  const [confirmDelete, setConfirmDelete] = React.useState<Analysis | null>(null);
  const [deleting, setDeleting] = React.useState(false);
  const [viewedSnapshot, setViewedSnapshot] = React.useState<RecentSnapshotItem | null>(null);

  const stats = React.useMemo(
    () => ({
      analyses: library.length,
      images: library.reduce((acc, x) => acc + x.images.length, 0),
      snapshots: library.reduce((acc, x) => acc + x.snapshots.length, 0),
    }),
    [library],
  );

  const trend = React.useMemo(() => {
    const points = library
      .flatMap((a) => a.snapshots.map((s) => ({ t: s.createdAt, value: s.summary.overall })))
      .filter((p): p is { t: number; value: number } => p.value !== null)
      .sort((a, b) => a.t - b.t);
    return [
      {
        id: "overall",
        label: L("Overall score", "Wynik ogólny"),
        color: "rgb(var(--measured))",
        points,
      },
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [library, locale]);

  const recentSnapshots = React.useMemo<RecentSnapshotItem[]>(
    () =>
      library
        .flatMap((analysis) =>
          analysis.snapshots
            .filter((snapshot) => !isEmptySnapshot(snapshot))
            .map((snapshot) => ({
              analysisId: analysis.id,
              analysisName: analysis.name,
              snapshot,
            })),
        )
        .sort((a, b) => b.snapshot.createdAt - a.snapshot.createdAt)
        .slice(0, 6),
    [library],
  );

  const handleConfirmDelete = async () => {
    if (!confirmDelete || deleting) return;
    const target = confirmDelete;
    setDeleting(true);
    try {
      await removeAnalysis(target.id);
      setConfirmDelete(null);
      toast.success(L("Analysis deleted", "Usunięto analizę"), target.name);
    } catch (error) {
      toast.error(
        L("Could not delete analysis", "Nie udało się usunąć analizy"),
        error instanceof Error ? error.message : L("Unknown error", "Nieznany błąd"),
      );
    } finally {
      setDeleting(false);
    }
  };

  if (!hydrated || loading) {
    return (
      <Page>
        <Skeleton className="h-8 w-64" />
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <Skeleton className="h-32" />
          <Skeleton className="h-32" />
          <Skeleton className="h-32" />
        </div>
        <Skeleton className="h-64" />
      </Page>
    );
  }

  if (library.length === 0 || !onboardingDismissed) {
    return (
      <Page>
        <Onboarding onDismiss={() => updateSettings((draft) => void (draft.onboardingDismissed = true))} />
      </Page>
    );
  }

  return (
    <Page className="gap-6 lg:gap-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">{L("Your scans", "Twoje analizy")}</h1>
          <p className="mt-1 text-sm text-muted">
            {locale === "pl"
              ? `${stats.analyses} analiz · ${stats.images} zdjęć · ${stats.snapshots} migawek zapisanych lokalnie`
              : `${stats.analyses} ${stats.analyses === 1 ? "analysis" : "analyses"} · ${stats.images} photos · ${stats.snapshots} snapshots, stored on this device`}
          </p>
        </div>
        <Link to="/new">
          <Button variant="primary" size="sm" leadingIcon={<ScanFace className="h-4 w-4" />}>
            {L("New scan", "Nowy skan")}
          </Button>
        </Link>
      </div>

      <LatestHero onDelete={setConfirmDelete} />

      {trend[0].points.length >= 3 && (
        <section className="panel p-5">
          <h2 className="text-md font-semibold text-ink">{L("Score over time", "Wynik w czasie")}</h2>
          <p className="mb-3 text-xs text-muted">
            {L("Overall score across stored snapshots (0–100).", "Wynik ogólny w zapisanych migawkach (0–100).")}
          </p>
          <TrendChart series={trend} height={156} formatY={(v) => v.toFixed(0)} />
        </section>
      )}

      {recentSnapshots.length > 0 && (
        <section aria-labelledby="recent-snapshots-heading">
          <div className="mb-3 flex items-baseline justify-between">
            <h2 id="recent-snapshots-heading" className="text-section font-semibold text-ink">
              {L("Recent snapshots", "Ostatnie migawki")}
            </h2>
            <Link to="/history" className="tap-link text-sm text-accent hover:underline">
              {L("History", "Historia")}
            </Link>
          </div>
          <div className="panel divide-y divide-line/60 overflow-hidden" data-testid="recent-snapshots">
            {recentSnapshots.map((item) => {
              const scale = item.snapshot.scores.scale ?? item.snapshot.profile.scale;
              const display = item.snapshot.scores.display;
              const percent = display === null ? null : ((display - scale.min) / (scale.max - scale.min || 1)) * 100;
              return (
                <div
                  key={`${item.analysisId}-${item.snapshot.id}`}
                  className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-5"
                >
                  <div className="min-w-[min(100%,12rem)] flex-1">
                    <div className="truncate text-sm font-medium text-ink" title={item.analysisName}>
                      {item.analysisName}
                    </div>
                    <div className="text-xs text-muted">
                      {formatRelative(item.snapshot.createdAt)} · {item.snapshot.profile.name} v
                      {item.snapshot.profile.version}
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="text-right">
                      {display === null ? (
                        <span className="text-sm text-faint">—</span>
                      ) : (
                        <span className="numeric text-md font-semibold" style={{ color: scoreColor(percent) }}>
                          {display.toFixed(scale.decimals)}{" "}
                          <span className="text-xs font-normal text-muted">{scale.label}</span>
                        </span>
                      )}
                    </div>
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      leadingIcon={<Eye className="h-3.5 w-3.5" aria-hidden />}
                      onClick={() => setViewedSnapshot(item)}
                    >
                      {L("View", "Podgląd")}
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {library.length > 1 && (
        <section aria-labelledby="library-heading">
          <div className="mb-3 flex items-baseline justify-between">
            <h2 id="library-heading" className="text-section font-semibold text-ink">
              {L("Library", "Biblioteka")}
            </h2>
            <div className="flex gap-4 text-sm">
              <Link to="/history" className="tap-link text-accent hover:underline">
                {L("History", "Historia")}
              </Link>
              <Link to="/compare" className="tap-link text-accent hover:underline">
                {L("Compare", "Porównaj")}
              </Link>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {library.slice(1).map((analysis) => (
              <AnalysisCard key={analysis.id} analysis={analysis} onDelete={setConfirmDelete} />
            ))}
          </div>
        </section>
      )}

      <Modal
        open={confirmDelete !== null}
        onClose={() => {
          if (!deleting) setConfirmDelete(null);
        }}
        title={L("Delete analysis", "Usuń analizę")}
        description={
          confirmDelete
            ? L(
                `“${confirmDelete.name}” will be removed from this browser along with its photos and snapshots.`,
                `„${confirmDelete.name}” zostanie usunięta z tej przeglądarki wraz ze zdjęciami i migawkami.`,
              )
            : undefined
        }
        footer={
          <>
            <Button type="button" size="sm" variant="ghost" disabled={deleting} onClick={() => setConfirmDelete(null)}>
              {L("Cancel", "Anuluj")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="danger"
              loading={deleting}
              onClick={() => void handleConfirmDelete()}
            >
              {L("Delete", "Usuń")}
            </Button>
          </>
        }
      >
        <div className="flex items-center gap-2 text-sm text-muted">
          <AlertTriangle className="h-4 w-4 shrink-0 text-warn" aria-hidden />
          {confirmDelete
            ? locale === "pl"
              ? `${confirmDelete.images.length} zdjęć i ${confirmDelete.snapshots.length} migawek zostanie trwale usuniętych.`
              : `${confirmDelete.images.length} photo${confirmDelete.images.length === 1 ? "" : "s"} and ${confirmDelete.snapshots.length} snapshot${confirmDelete.snapshots.length === 1 ? "" : "s"} will be permanently deleted.`
            : L("This cannot be undone.", "Tej operacji nie można cofnąć.")}
        </div>
      </Modal>

      <SnapshotViewerModal
        open={viewedSnapshot !== null}
        snapshot={viewedSnapshot?.snapshot ?? null}
        analysisName={viewedSnapshot?.analysisName}
        analysisId={viewedSnapshot?.analysisId}
        onClose={() => setViewedSnapshot(null)}
      />
    </Page>
  );
}
