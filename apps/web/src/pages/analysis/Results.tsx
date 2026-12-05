import * as React from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { LayoutGroup, motion, useReducedMotion } from "motion/react";
import { FileText, LayoutList, RefreshCw } from "lucide-react";
import { AnalysisGuard } from "@/components/analysis/AnalysisGuard";
import { Page } from "@/components/layout/Page";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Indicators";
import { Glass } from "@/components/ui/Glass";
import { FaceStage } from "@/components/results/FaceStage";
import { ParameterList } from "@/components/results/ParameterList";
import { ScoreCard, type ScoreCardData } from "@/components/results/ScoreCards";
import {
  isStudioTab,
  needsAttention,
  overlayFor,
  resultsForTab,
  STUDIO_TABS,
  type StudioTab,
} from "@/components/results/model";
import { useActiveAnalysis, useAnalysisComputation, useImageUrl } from "@/hooks/useAnalysisData";
import { useAnalysisStore } from "@/store/analysis";
import { toast, useUIStore } from "@/store/ui";
import { cn } from "@/lib/utils";
import type { ViewType } from "@facelab/domain/landmarks/types";

const TabBar = ({
  tab,
  onChange,
  counts,
}: {
  tab: StudioTab;
  onChange: (tab: StudioTab) => void;
  counts: Record<StudioTab, number>;
}) => {
  const reduced = useReducedMotion();
  return (
    <LayoutGroup id="studio-tabs">
      <Glass
        pill
        refract
        className="inline-flex max-w-full gap-1 overflow-x-auto p-1"
        role="tablist"
        aria-label="Measurement groups"
      >
        {STUDIO_TABS.map((t) => {
          const active = t.id === tab;
          return (
            <button
              key={t.id}
              role="tab"
              type="button"
              aria-selected={active}
              title={t.hint}
              onClick={() => onChange(t.id)}
              className={cn(
                "focusring relative z-[1] whitespace-nowrap rounded-full px-4 py-1.5 text-base font-medium transition-colors",
                active ? "text-ink" : "text-muted hover:text-ink",
              )}
            >
              {active && (
                <motion.span
                  layoutId="tab-pill"
                  className="absolute inset-0 -z-[1] rounded-full bg-panel shadow-[0_4px_14px_-6px_rgba(28,40,74,0.4),inset_0_1px_0_rgba(255,255,255,0.95)]"
                  transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 460, damping: 36 }}
                />
              )}
              {t.label}
              <span className="numeric ml-1.5 text-xs text-faint">{counts[t.id]}</span>
            </button>
          );
        })}
      </Glass>
    </LayoutGroup>
  );
};

const ResultsContent = ({ id }: { id: string }) => {
  const analysis = useActiveAnalysis();
  const computation = useAnalysisComputation();
  const fetchSnapshot = useAnalysisStore((s) => s.fetchSnapshot);
  const openMetricDetail = useUIStore((s) => s.openMetricDetail);
  const [params, setParams] = useSearchParams();

  const requested = params.get("tab");
  const tab: StudioTab = isStudioTab(requested) ? requested : "front";

  const byTab = React.useMemo(() => {
    const out = {} as Record<StudioTab, ReturnType<typeof resultsForTab>>;
    if (!computation) return out;
    for (const t of STUDIO_TABS) out[t.id] = resultsForTab(computation, t.id);
    return out;
  }, [computation]);

  const results = byTab[tab] ?? [];
  const requestedMetric = params.get("m");
  // A metric of this tab that is asked for; otherwise the first one that has a value, so the screen
  // opens on the top of the list and not somewhere down it.
  const selected =
    results.find((r) => r.metricId === requestedMetric) ?? results.find((r) => r.value !== null) ?? results[0] ?? null;

  const view: ViewType = selected ? (selected.sourceView ?? selected.view) : tab === "side" ? "side" : "front";
  const image = analysis?.images.find((i) => i.role === view);
  const imageUrl = useImageUrl(image?.blobId);
  const overlay = React.useMemo(
    () => (selected ? overlayFor(selected.metricId, computation?.resolvers[view]) : null),
    [selected, computation, view],
  );

  if (!analysis || !computation) return null;
  const { scores } = computation;

  const setTab = (next: StudioTab) => setParams({ tab: next }, { replace: true });
  const select = (metricId: string) => setParams({ tab, m: metricId }, { replace: true });

  const pillar = (pillarId: string) => scores.pillars.find((p) => p.id === pillarId)?.score ?? null;
  const countsFor = (t: StudioTab) => byTab[t]?.length ?? 0;
  const flaggedFor = (t: StudioTab) => (byTab[t] ?? []).filter(needsAttention).length;
  const caption = (t: StudioTab) =>
    flaggedFor(t) === 0
      ? `${countsFor(t)} measurements, all in range`
      : `${flaggedFor(t)} of ${countsFor(t)} need attention`;

  const scale = analysis.profile.scale;
  const overall: ScoreCardData = {
    id: "overall",
    label: "Overall",
    value: scores.display,
    decimals: scale.decimals,
    percent: scores.display === null ? null : ((scores.display - scale.min) / (scale.max - scale.min)) * 100,
    caption: `${scale.label}${scores.partial ? " · partial, see summary" : ""}${scores.tier ? ` · ${scores.tier}` : ""}`,
    empty: "Place landmarks to get a score.",
  };
  const cards: ScoreCardData[] = [
    {
      id: "front",
      label: "Front",
      value: pillar("harmony.front.balance"),
      caption: caption("front"),
      empty: "Add a front photo.",
    },
    {
      id: "side",
      label: "Profile",
      value: pillar("harmony.side"),
      caption: caption("side"),
      empty: "Add a profile photo to unlock this.",
    },
  ];

  return (
    <Page>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <div className="mb-1 flex flex-wrap items-center gap-1.5">
            <Badge tone={analysis.status === "ready" ? "good" : "warn"}>{analysis.status}</Badge>
            <Badge tone="neutral">{analysis.profile.name}</Badge>
          </div>
          <h1 className="break-words text-2xl font-semibold tracking-tight text-ink">{analysis.name}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link to={`/analysis/${id}/summary`}>
            <Button size="sm" variant="secondary" leadingIcon={<LayoutList className="h-3.5 w-3.5" />}>
              Summary
            </Button>
          </Link>
          <Button
            size="sm"
            variant="secondary"
            leadingIcon={<RefreshCw className="h-3.5 w-3.5" />}
            onClick={() => {
              fetchSnapshot();
              toast.success("Snapshot stored", "Scores are now frozen with this scoring profile.");
            }}
          >
            Snapshot
          </Button>
          <Link to={`/analysis/${id}/report`}>
            <Button size="sm" variant="primary" leadingIcon={<FileText className="h-3.5 w-3.5" />}>
              Report
            </Button>
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-3" data-testid="score-cards">
        <ScoreCard card={overall} primary />
        {cards.map((card, i) => (
          <ScoreCard
            key={card.id}
            card={card}
            active={tab === (i === 0 ? "front" : "side")}
            onSelect={() => setTab(i === 0 ? "front" : "side")}
          />
        ))}
      </div>

      <TabBar
        tab={tab}
        onChange={setTab}
        counts={{
          front: countsFor("front"),
          side: countsFor("side"),
          angularity: countsFor("angularity"),
          dimorphism: countsFor("dimorphism"),
          symmetry: countsFor("symmetry"),
        }}
      />

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <div className="sticky top-14 z-20 lg:top-20">
          <FaceStage
            analysisId={id}
            view={view}
            image={image ? { width: image.width, height: image.height, rotation: image.transform.rotation } : null}
            imageUrl={imageUrl}
            landmarkSet={analysis.landmarkSets[view]}
            overlay={overlay}
            caption={overlay?.caption ?? selected?.label}
            title={analysis.name}
          />
        </div>
        <ParameterList
          results={results}
          selectedId={selected?.metricId ?? null}
          onSelect={select}
          onOpenDetail={(metricId) => openMetricDetail(metricId, view)}
          editorHref={(r) => `/analysis/${id}/editor?view=${r.sourceView ?? r.view}`}
          emptyMessage={
            tab === "side"
              ? "Profile measurements appear once a side photograph has its landmarks placed."
              : "Nothing to show here yet. Place landmarks in the editor to get measurements."
          }
        />
      </div>
    </Page>
  );
};

export default function ResultsPage() {
  const params = useParams() as { id: string };
  return (
    <AnalysisGuard id={params.id}>
      <ResultsContent id={params.id} />
    </AnalysisGuard>
  );
}
