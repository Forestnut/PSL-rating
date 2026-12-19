import * as React from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { LayoutGroup, motion } from "motion/react";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { RefreshCw, Share2 } from "lucide-react";
import { AnalysisGuard } from "@/components/analysis/AnalysisGuard";
import { Page } from "@/components/layout/Page";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Indicators";
import { Glass } from "@/components/ui/Glass";
import { FaceStage } from "@/components/results/FaceStage";
import { ParameterList } from "@/components/results/ParameterList";
import { ScoreCard, ScoreStrip, type ScoreCardData } from "@/components/results/ScoreCards";
import { VisualCuesCard } from "@/components/results/VisualCuesCard";
import {
  isStudioTab,
  needsAttention,
  overlayFor,
  overviewFor,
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
                "focusring relative z-[1] whitespace-nowrap rounded-full px-4 py-1.5 text-[14px] font-medium transition-colors",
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
              <span className="numeric ml-1.5 text-[12px] text-faint">{counts[t.id]}</span>
            </button>
          );
        })}
      </Glass>
    </LayoutGroup>
  );
};

/** Which sex-typical bands dimorphism is read against: a setting of this analysis, so it lives with its results. */
const ReferencePresentation = () => {
  const analysis = useActiveAnalysis();
  const patch = useAnalysisStore((s) => s.patch);
  if (!analysis) return null;
  const trait = analysis.settings.targetSex ?? "neutral";
  const options = [
    { value: "female", label: "Feminine-typical" },
    { value: "neutral", label: "Neutral / pooled" },
    { value: "male", label: "Masculine-typical" },
  ] as const;
  const set = (next: (typeof options)[number]["value"]) =>
    patch((draft) => {
      draft.settings.targetSex = next === "neutral" ? null : next;
      draft.settings.referenceSex = next === "neutral" ? null : next;
    });
  return (
    <div className="space-y-1.5" data-testid="reference-presentation">
      <div className="text-[13px] font-medium text-ink">Reference presentation</div>
      <div role="radiogroup" aria-label="Reference presentation" className="flex flex-wrap gap-1.5">
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={trait === o.value}
            onClick={() => set(o.value)}
            className={cn(
              "focusring rounded-full border px-3.5 py-1.5 text-[13px] font-medium transition-colors",
              trait === o.value
                ? "border-transparent bg-ink text-canvas"
                : "border-line/80 bg-panel/40 text-muted hover:bg-panel/80 hover:text-ink",
            )}
          >
            {o.label}
          </button>
        ))}
      </div>
      <p className="text-[12px] leading-snug text-faint">
        {trait === "neutral"
          ? "Uses the pooled reference band where one exists."
          : `Uses reference bands reported for ${trait === "male" ? "men" : "women"} where the literature provides them.`}{" "}
        Population tendencies with very large overlap: they describe geometry, not identity.
      </p>
    </div>
  );
};

export const PartialScoreBanner = ({ id, hasSidePhoto }: { id: string; hasSidePhoto: boolean }) => (
  <div
    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warn/40 bg-warn/[0.08] px-4 py-2.5 text-sm text-muted"
    data-testid="partial-banner"
  >
    {hasSidePhoto ? (
      <>
        <span>Mark landmarks on your side photo to unlock full profile scores.</span>
        <Link to={`/analysis/${id}/editor?view=side&guide=1`}>
          <Button size="sm" variant="secondary">
            Mark side photo
          </Button>
        </Link>
      </>
    ) : (
      <>
        <span>Add the side photo to improve accuracy: part of the score is missing without it.</span>
        <Link to={`/analysis/${id}/editor?view=side`}>
          <Button size="sm" variant="secondary">
            Add side photo
          </Button>
        </Link>
      </>
    )}
  </div>
);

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
  // A metric of this tab that is asked for; otherwise the one at the top of the list, which opens
  // sorted by what needs attention (see ParameterList), so the face shows the first thing to look at.
  const selected =
    results.find((r) => r.metricId === requestedMetric) ??
    [...results].filter((r) => r.value !== null).sort((a, b) => (a.score ?? 101) - (b.score ?? 101))[0] ??
    results[0] ??
    null;

  const view: ViewType = selected ? (selected.sourceView ?? selected.view) : tab === "side" ? "side" : "front";
  const image = analysis?.images.find((i) => i.role === view);
  const imageUrl = useImageUrl(image?.blobId);
  const frontImage = analysis?.images.find((i) => i.role === "front");
  const frontImageUrl = useImageUrl(frontImage?.blobId);
  const overlay = React.useMemo(
    () => (selected ? overlayFor(selected.metricId, computation?.resolvers[view]) : null),
    [selected, computation, view],
  );

  const overview = React.useMemo(() => overviewFor(tab, computation?.resolvers[view]), [tab, computation, view]);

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

  const hasSidePhoto = analysis.images.some((i) => i.role === "side");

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
          <Link to={`/analysis/${id}/card`}>
            <Button size="sm" variant="secondary" leadingIcon={<Share2 className="h-3.5 w-3.5" />}>
              Share card
            </Button>
          </Link>
        </div>
      </div>

      <ScoreStrip>
        <ScoreCard card={overall} />
        {cards.map((card, i) => (
          <ScoreCard
            key={card.id}
            card={card}
            active={tab === (i === 0 ? "front" : "side")}
            onSelect={() => setTab(i === 0 ? "front" : "side")}
          />
        ))}
      </ScoreStrip>

      <div className="space-y-2" data-testid="score-meaning">
        <p className="max-w-3xl text-sm leading-relaxed text-muted">
          <span className="font-medium text-ink">What this means: </span>
          {scores.display === null
            ? "Place landmarks and your score appears here."
            : `the main number is an experimental estimate of how your face geometry compares with reference proportions${scores.tier ? ` (${scores.tier})` : ""}. It is an aesthetic estimate, not a medical or personal verdict, and it has some margin of error.`}
        </p>
        {scores.partial && <PartialScoreBanner id={id} hasSidePhoto={hasSidePhoto} />}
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
        <div className="lg:sticky lg:top-24 lg:z-20">
          <FaceStage
            view={view}
            image={image ? { width: image.width, height: image.height, rotation: image.transform.rotation } : null}
            imageUrl={imageUrl}
            landmarkSet={analysis.landmarkSets[view]}
            overlay={overlay}
            overview={overview}
            caption={overlay?.caption}
            selected={selected}
            title={analysis.name}
          />
        </div>
        <ParameterList
          results={results}
          header={tab === "dimorphism" ? <ReferencePresentation /> : undefined}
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

      <VisualCuesCard
        imageUrl={frontImageUrl}
        landmarkSet={analysis.landmarkSets.front}
        targetSex={analysis.settings.targetSex}
      />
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
