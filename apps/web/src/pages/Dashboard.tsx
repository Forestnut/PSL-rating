import { newestScoredSnapshot } from "@facelab/domain/analysis/snapshots";
import { Page } from "@/components/layout/Page";
import * as React from "react";
import { Link } from "react-router";
import { motion } from "motion/react";
import { ArrowUpRight, Camera } from "lucide-react";
import { useAnalysisLibrary, useAnalysisStore } from "@/store/analysis";
import { AnalysisCard } from "@/components/analysis/AnalysisCard";
import { Onboarding } from "@/components/analysis/Onboarding";
import { Button } from "@/components/ui/Button";
import { Glass } from "@/components/ui/Glass";
import { AnimatedNumber } from "@/components/ui/AnimatedNumber";
import { Skeleton } from "@/components/ui/Surfaces";
import { TrendChart, scoreColor } from "@/components/ui/DataViz";
import { METRIC_CATEGORY_LABEL } from "@facelab/domain/scoring/types";
import { useImageUrl } from "@/hooks/useAnalysisData";
import { useSettingsStore } from "@/store/settings";

const pillarLabel = (id: string) =>
  id === "features" ? "Features" : (METRIC_CATEGORY_LABEL[id as keyof typeof METRIC_CATEGORY_LABEL] ?? id);

/** The newest analysis, large: the face, the one number, the pillars, and where to go next. */
const LatestHero = () => {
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
    <Glass refract className="grid grid-cols-1 gap-6 p-4 sm:p-5 md:grid-cols-[220px_1fr]" data-testid="latest-analysis">
      <div className="overflow-hidden rounded-2xl bg-canvas md:h-[280px]">
        {url ? (
          <img src={url} alt="" className="h-52 w-full object-cover object-[50%_25%] md:h-full" />
        ) : (
          <div className="flex h-64 items-center justify-center text-faint md:h-full">
            <Camera className="h-6 w-6" aria-hidden />
          </div>
        )}
      </div>
      <div className="flex min-w-0 flex-col justify-between gap-5">
        <div>
          <div className="text-[13px] text-muted">Latest analysis</div>
          <h2 className="mt-0.5 truncate text-xl font-semibold tracking-tight text-ink" title={latest.name}>
            {latest.name}
          </h2>
          <div className="mt-4 flex items-end gap-3">
            {display === null ? (
              <span className="text-md text-muted">Not scored yet. Open it to place landmarks.</span>
            ) : (
              <>
                <span
                  className="numeric text-[56px] font-semibold leading-none tracking-tight"
                  style={{ color: scoreColor(percent) }}
                >
                  <AnimatedNumber value={display} decimals={scale.decimals} />
                </span>
                <span className="pb-1.5 text-[14px] text-muted">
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
                <div className="flex items-baseline justify-between gap-2 text-[13px]">
                  <span className="truncate text-muted">{pillarLabel(id)}</span>
                  <span className="numeric font-semibold text-ink">{Math.round(value)}</span>
                </div>
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-line/70">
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
              Open results
            </Button>
          </Link>
          <Link to={`/analysis/${latest.id}/editor`}>
            <Button variant="ghost">Edit landmarks</Button>
          </Link>
        </div>
      </div>
    </Glass>
  );
};

export default function DashboardPage() {
  const library = useAnalysisLibrary();
  const hydrated = useAnalysisStore((s) => s.hydrated);
  const loading = useAnalysisStore((s) => s.loading);
  const onboardingDismissed = useSettingsStore((s) => s.settings.onboardingDismissed);

  const updateSettings = useSettingsStore((s) => s.update);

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
        label: "Overall score",
        color: "rgb(var(--measured))",
        points,
      },
    ];
  }, [library]);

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

  // The guided start shows while the library is empty — or after "Show the guided start again" in
  // Settings, which sets `onboardingDismissed` back to false. Dismissing it here is the same setting,
  // so the two controls can never disagree about whether it is shown.
  if (library.length === 0 || !onboardingDismissed) {
    return (
      <Page>
        <Onboarding onDismiss={() => updateSettings((draft) => void (draft.onboardingDismissed = true))} />
      </Page>
    );
  }

  return (
    <Page className="gap-6 pt-8 lg:gap-8 lg:pt-10">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">Your analyses</h1>
          <p className="mt-1 text-[15px] text-muted">
            {stats.analyses} {stats.analyses === 1 ? "analysis" : "analyses"} · {stats.images} photos ·{" "}
            {stats.snapshots} snapshots, stored on this device
          </p>
        </div>
      </div>

      <LatestHero />

      {trend[0].points.length >= 3 && (
        <Glass className="p-4 sm:p-5">
          <h2 className="text-[15px] font-semibold text-ink">Score over time</h2>
          <p className="mb-3 text-[13px] text-muted">Overall score across stored snapshots.</p>
          <TrendChart series={trend} height={150} yMin={0} yMax={10} formatY={(v) => v.toFixed(1)} />
        </Glass>
      )}

      {library.length > 1 && (
        <section aria-labelledby="library-heading">
          <div className="mb-3 flex items-baseline justify-between">
            <h2 id="library-heading" className="text-[17px] font-semibold text-ink">
              Library
            </h2>
            <div className="flex gap-4 text-[14px]">
              <Link to="/history" className="tap-link text-accent hover:underline">
                History
              </Link>
              <Link to="/compare" className="tap-link text-accent hover:underline">
                Compare
              </Link>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {library.slice(1).map((analysis) => (
              <AnalysisCard key={analysis.id} analysis={analysis} />
            ))}
          </div>
        </section>
      )}
    </Page>
  );
}
