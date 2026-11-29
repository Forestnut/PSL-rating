"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowUpRight, Camera, Database, Gauge, Layers, Radar, Share2 } from "lucide-react";
import { useAnalysisLibrary, useAnalysisStore } from "@/store/analysis";
import { AnalysisCard, AnalysisThumb } from "@/components/analysis/AnalysisCard";
import { Onboarding } from "@/components/analysis/Onboarding";
import { Button } from "@/components/ui/Button";
import { Badge, ScorePill } from "@/components/ui/Indicators";
import { EmptyState, Panel, PanelHeader, SectionHeader, Skeleton } from "@/components/ui/Surfaces";
import { MiniBars, RadarChart, ScoreDial, Sparkline, TrendChart } from "@/components/ui/DataViz";
import { METRIC_CATEGORY_LABEL } from "@/domain/scoring/types";
import { describeCoverage, hasModelCoverage } from "@/domain/scoring/describe";
import { formatRelative } from "@/lib/utils";
import { useImageUrl } from "@/hooks/useAnalysisData";
import { useSettingsStore } from "@/store/settings";

const pillarLabel = (id: string) =>
  id === "features" ? "Features" : METRIC_CATEGORY_LABEL[id as keyof typeof METRIC_CATEGORY_LABEL] ?? id;

const LatestAnalysisPanel = () => {
  const library = useAnalysisLibrary();
  const latest = library[0];
  const image = latest?.images.find((i) => i.role === "front") ?? latest?.images[0];
  const url = useImageUrl(image?.blobId);
  if (!latest) return null;
  const snapshot = latest.snapshot;
  const pillars = snapshot?.summary.pillars ?? {};

  return (
    <Panel className="overflow-hidden">
      <PanelHeader
        title="Latest analysis"
        subtitle={latest.name}
        action={
          <Link href={`/analysis/${latest.id}`}>
            <Button size="sm" variant="secondary" trailingIcon={<ArrowUpRight className="h-3 w-3" />}>
              Open
            </Button>
          </Link>
        }
      />
      <div className="grid grid-cols-1 gap-0 md:grid-cols-[190px_1fr]">
        <div className="relative border-b border-line p-3 md:border-b-0 md:border-r">
          {url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={url} alt="" className="h-[210px] w-full rounded-md border border-line object-cover" />
          ) : (
            <div className="flex h-[210px] items-center justify-center rounded-md border border-dashed border-line text-faint">
              <Camera className="h-5 w-5" />
            </div>
          )}
          <div className="mt-2 flex flex-wrap gap-1">
            {latest.images.map((img) => (
              <Badge key={img.id} tone="neutral">
                {img.role}
              </Badge>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-[auto_1fr]">
          <div className="flex flex-col items-center gap-2">
            <ScoreDial
              score={snapshot?.summary.overall ?? null}
              display={snapshot ? snapshot.scores.displayLabel.split(" ")[0] : "—"}
              label={latest.profile.scale.label}
              tier={snapshot?.scores.tier}
              coverage={snapshot?.summary.coverage}
              partial={snapshot ? describeCoverage(snapshot.scores).partial : undefined}
              size={128}
            />
            <Link href={`/analysis/${latest.id}/scoring`} className="tap-link text-[10px] text-accent hover:underline">
              {latest.profile.name}
            </Link>
          </div>
          <div className="min-w-0 space-y-3">
            {Object.keys(pillars).length > 0 ? (
              <MiniBars
                items={Object.entries(pillars)
                  .filter(([, v]) => v !== null)
                  .map(([id, value]) => ({ id, label: pillarLabel(id), value: value ?? null }))}
              />
            ) : (
              <div className="rounded border border-dashed border-line px-3 py-4 text-center text-[11px] text-faint">
                No snapshot yet. Open the analysis and take one to record scores and start tracking.
              </div>
            )}
            <div className="flex flex-wrap gap-1.5">
              <Link href={`/analysis/${latest.id}/editor`}>
                <Button size="sm" variant="secondary">
                  Landmarks
                </Button>
              </Link>
              <Link href={`/analysis/${latest.id}/harmony`}>
                <Button size="sm" variant="outline">
                  Harmony
                </Button>
              </Link>
              <Link href={`/analysis/${latest.id}/report`}>
                <Button size="sm" variant="ghost">
                  Report
                </Button>
              </Link>
            </div>
          </div>
        </div>
      </div>
    </Panel>
  );
};

export default function DashboardPage() {
  const library = useAnalysisLibrary();
  const hydrated = useAnalysisStore((s) => s.hydrated);
  const loading = useAnalysisStore((s) => s.loading);
  const onboardingDismissed = useSettingsStore((s) => s.settings.onboardingDismissed);

  const updateSettings = useSettingsStore((s) => s.update);

  const stats = React.useMemo(() => {
    const images = library.reduce((acc, a) => acc + a.images.length, 0);
    const snapshots = library.reduce((acc, a) => acc + a.snapshots.length, 0);
    // Only figures counted the same way are averaged: before engine 0.5.2 coverage left out the
    // inputs a pillar could not evaluate, and read higher.
    const withCoverage = library.filter((a) => a.snapshot?.summary.coverage);
    const covered = withCoverage.filter((a) => hasModelCoverage(a.snapshot?.scores));
    const coverage = covered.length
      ? covered.reduce((acc, a) => acc + (a.snapshot?.summary.coverage ?? 0), 0) / covered.length
      : null;
    return { analyses: library.length, images, snapshots, coverage, coverageLeftOut: withCoverage.length - covered.length };
  }, [library]);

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
      <div className="mx-auto max-w-[1180px] space-y-4 p-6">
        <Skeleton className="h-8 w-64" />
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <Skeleton className="h-32" />
          <Skeleton className="h-32" />
          <Skeleton className="h-32" />
        </div>
        <Skeleton className="h-64" />
      </div>
    );
  }

  // The guided start shows while the library is empty — or after "Show the guided start again" in
  // Settings, which sets `onboardingDismissed` back to false. Dismissing it here is the same setting,
  // so the two controls can never disagree about whether it is shown.
  if (library.length === 0 || !onboardingDismissed) {
    return (
      <div className="mx-auto max-w-[1240px] p-4 lg:p-6">
        <Onboarding onDismiss={() => updateSettings((draft) => void (draft.onboardingDismissed = true))} />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1180px] space-y-5 p-4 lg:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="micro-label mb-1">Workspace</div>
          <h1 className="text-xl font-medium tracking-tight text-ink">Analysis library</h1>
          <p className="mt-0.5 text-[12.5px] text-muted">
            {stats.analyses} analyses · {stats.images} images · {stats.snapshots} snapshots stored locally
          </p>
        </div>
        <Link href="/new">
          <Button variant="primary" leadingIcon={<Camera className="h-4 w-4" />}>
            New analysis
          </Button>
        </Link>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: "Analyses", value: String(stats.analyses), icon: Database, hint: "Stored in this browser" },
          { label: "Images", value: String(stats.images), icon: Layers, hint: "Front, three-quarter and side" },
          { label: "Snapshots", value: String(stats.snapshots), icon: Gauge, hint: "Immutable score records" },
          {
            label: "Mean coverage",
            value: stats.coverage === null ? "—" : `${Math.round(stats.coverage * 100)}%`,
            icon: Radar,
            hint:
              stats.coverageLeftOut > 0
                ? `Share of the scoring model evaluated · ${stats.coverageLeftOut} older snapshot${stats.coverageLeftOut === 1 ? "" : "s"} left out (counted differently)`
                : "Share of the scoring model evaluated",
          },
        ].map((stat) => (
          <Panel key={stat.label} className="flex items-start justify-between p-3.5">
            <div>
              <div className="micro-label">{stat.label}</div>
              <div className="numeric mt-1 text-xl font-medium text-ink">{stat.value}</div>
              <div className="mt-0.5 text-[10px] text-faint">{stat.hint}</div>
            </div>
            <stat.icon className="h-4 w-4 text-faint" strokeWidth={1.5} />
          </Panel>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.35fr_1fr]">
        <LatestAnalysisPanel />
        <Panel>
          <PanelHeader title="Score history" subtitle="Overall score across stored snapshots" />
          <div className="p-3">
            {trend[0].points.length >= 2 ? (
              <TrendChart series={trend} height={170} yMin={0} yMax={10} formatY={(v) => v.toFixed(1)} />
            ) : (
              <EmptyState
                icon={<Gauge className="h-4 w-4" />}
                title="No trend yet"
                description="Snapshots from two analyses (or two points in time) are needed before a trend is meaningful."
                className="py-8"
              />
            )}
            <p className="mt-2 text-[10px] leading-relaxed text-faint">
              Snapshots keep the scoring profile they were produced with, so scores from different profiles are only
              comparable if you compare the same profile.
            </p>
          </div>
        </Panel>
      </div>

      <SectionHeader
        eyebrow="Library"
        title="All analyses"
        description="Each card reads the newest stored snapshot — never a live recomputation, so historical scores stay stable."
        action={
          <Link href="/history" className="text-[11px] text-accent hover:underline tap-link">
            Open history
          </Link>
        }
      />
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        {library.map((analysis) => (
          <AnalysisCard key={analysis.id} analysis={analysis} />
        ))}
      </div>

      <Panel className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="flex items-center gap-2.5">
          <Gauge className="h-4 w-4 text-accent" />
          <div>
            <div className="text-[12.5px] text-ink">Compare two analyses</div>
            <div className="text-[11px] text-faint">
              Overlay images, diff measurements and see which metrics actually moved.
            </div>
          </div>
        </div>
        <div className="flex gap-2">
          <Link href="/compare">
            <Button size="sm" variant="secondary" leadingIcon={<Share2 className="h-3.5 w-3.5" />}>
              Open compare
            </Button>
          </Link>
          <Link href="/library">
            <Button size="sm" variant="ghost">
              Metric catalogue
            </Button>
          </Link>
        </div>
      </Panel>
    </div>
  );
}
