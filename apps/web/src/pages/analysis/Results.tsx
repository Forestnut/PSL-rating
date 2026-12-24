import * as React from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { LayoutGroup, motion } from "motion/react";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { Info, RefreshCw, Share2 } from "lucide-react";
import { AnalysisGuard } from "@/components/analysis/AnalysisGuard";
import { Page } from "@/components/layout/Page";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Indicators";
import { FaceStage } from "@/components/results/FaceStage";
import { detectAngleTextureSide } from "@/components/results/mesh3dWebgl";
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
  studioTabHint,
  studioTabLabel,
  type StudioTab,
} from "@/components/results/model";
import { useActiveAnalysis, useAnalysisComputation, useImageUrl } from "@/hooks/useAnalysisData";
import { useExpertMode } from "@/hooks/useExpertMode";
import { pickLocale, useLocale } from "@/lib/i18n";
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
  const locale = useLocale();
  return (
    <LayoutGroup id="studio-tabs">
      <div
        className="no-scrollbar inline-flex max-w-full gap-1 overflow-x-auto rounded-full border border-line/70 bg-panel p-1 shadow-sm"
        role="tablist"
        aria-label={pickLocale(locale, { en: "Measurement groups", pl: "Grupy pomiarów" })}
      >
        {STUDIO_TABS.map((t) => {
          const active = t.id === tab;
          return (
            <button
              key={t.id}
              role="tab"
              type="button"
              aria-selected={active}
              title={studioTabHint(t.id, locale)}
              onClick={() => onChange(t.id)}
              className={cn(
                "focusring relative z-[1] min-h-[44px] shrink-0 whitespace-nowrap rounded-full px-4 py-2 text-sm font-medium transition-colors sm:min-h-0 sm:py-1.5",
                active ? "text-ink" : "text-muted hover:text-ink",
              )}
            >
              {active && (
                <motion.span
                  layoutId="tab-pill"
                  className="absolute inset-0 -z-[1] rounded-full border border-line/70 bg-raised shadow-sm"
                  transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 460, damping: 36 }}
                />
              )}
              {studioTabLabel(t.id, locale)}
              <span className="numeric ml-1.5 text-xs text-faint">{counts[t.id]}</span>
            </button>
          );
        })}
      </div>
    </LayoutGroup>
  );
};

/** Which sex-typical bands dimorphism is read against: a setting of this analysis, so it lives with its results. */
const ReferencePresentation = () => {
  const locale = useLocale();
  const L = <T,>(en: T, pl: T): T => pickLocale(locale, { en, pl });
  const analysis = useActiveAnalysis();
  const patch = useAnalysisStore((s) => s.patch);
  if (!analysis) return null;
  const trait = analysis.settings.targetSex ?? "neutral";
  const options = [
    { value: "female", label: L("Feminine-typical", "Typowo kobiece") },
    { value: "neutral", label: L("Neutral / pooled", "Neutralne / łączone") },
    { value: "male", label: L("Masculine-typical", "Typowo męskie") },
  ] as const;
  const set = (next: (typeof options)[number]["value"]) =>
    patch((draft) => {
      draft.settings.targetSex = next === "neutral" ? null : next;
      draft.settings.referenceSex = next === "neutral" ? null : next;
    });
  return (
    <div className="space-y-1.5" data-testid="reference-presentation">
      <div className="text-xs font-medium text-ink">{L("Reference presentation", "Model referencyjny")}</div>
      <div
        role="radiogroup"
        aria-label={L("Reference presentation", "Model referencyjny")}
        className="flex flex-wrap gap-1.5"
      >
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={trait === o.value}
            onClick={() => set(o.value)}
            className={cn(
              "focusring min-h-[44px] rounded-full border px-4 py-2 text-xs font-medium transition-colors sm:min-h-0 sm:px-3.5 sm:py-1.5",
              trait === o.value
                ? "border-transparent bg-ink text-canvas"
                : "border-line/70 bg-panel text-muted hover:bg-raised hover:text-ink",
            )}
          >
            {o.label}
          </button>
        ))}
      </div>
      <p className="text-xs leading-snug text-faint">
        {trait === "neutral"
          ? L(
              "Uses the pooled reference band where one exists.",
              "Korzysta z łączonego zakresu referencyjnego tam, gdzie istnieje.",
            )
          : L(
              `Uses reference bands reported for ${trait === "male" ? "men" : "women"} where the literature provides them.`,
              `Korzysta z zakresów opisywanych dla ${trait === "male" ? "mężczyzn" : "kobiet"}, gdy są dostępne w źródłach.`,
            )}{" "}
        {L(
          "Population tendencies with very large overlap: they describe geometry, not identity.",
          "To tendencje populacyjne o dużym przekryciu: opisują geometrię, nie tożsamość.",
        )}
      </p>
    </div>
  );
};

export const PartialScoreBanner = ({ id, hasSidePhoto }: { id: string; hasSidePhoto: boolean }) => {
  const locale = useLocale();
  const L = <T,>(en: T, pl: T): T => pickLocale(locale, { en, pl });
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warn/40 bg-warn/[0.08] px-4 py-2.5 text-sm text-muted"
      data-testid="partial-banner"
    >
      {hasSidePhoto ? (
        <>
          <span>
            {L(
              "Mark landmarks on your side photo to unlock full profile scores.",
              "Ustaw punkty na zdjęciu bocznym, aby odblokować pełną ocenę profilu.",
            )}
          </span>
          <Link to={`/analysis/${id}/editor?view=side&guide=1`}>
            <Button size="sm" variant="secondary" className="min-h-[44px] sm:min-h-0">
              {L("Mark side photo", "Zaznacz profil")}
            </Button>
          </Link>
        </>
      ) : (
        <>
          <span>
            {L(
              "Add the side photo to improve accuracy: part of the score is missing without it.",
              "Dodaj zdjęcie boczne, aby zwiększyć dokładność: bez niego brakuje części wyniku.",
            )}
          </span>
          <Link to={`/analysis/${id}/editor?view=side`}>
            <Button size="sm" variant="secondary" className="min-h-[44px] sm:min-h-0">
              {L("Add side photo", "Dodaj zdjęcie boczne")}
            </Button>
          </Link>
        </>
      )}
    </div>
  );
};

const ResultsContent = ({ id }: { id: string }) => {
  const expertMode = useExpertMode();
  const locale = useLocale();
  const L = <T,>(en: T, pl: T): T => pickLocale(locale, { en, pl });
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
  const frontMeshAngles = analysis?.landmarkSets.front?.mesh3dAngles;
  const threeQuarterImage = analysis?.images.find((i) => i.role === "threeQuarter");
  const threeQuarterMesh = analysis?.landmarkSets.threeQuarter?.mesh3d;
  const leftAuxUrl = useImageUrl(frontMeshAngles?.left?.blobId);
  const rightAuxUrl = useImageUrl(frontMeshAngles?.right?.blobId);
  const threeQuarterImageUrl = useImageUrl(threeQuarterImage?.blobId);
  const auxiliaryTextures = React.useMemo(() => {
    let left =
      leftAuxUrl && frontMeshAngles?.left?.uvs && frontMeshAngles.left.uvs.length >= 468
        ? { imageUrl: leftAuxUrl, uvs: frontMeshAngles.left.uvs }
        : null;
    let right =
      rightAuxUrl && frontMeshAngles?.right?.uvs && frontMeshAngles.right.uvs.length >= 468
        ? { imageUrl: rightAuxUrl, uvs: frontMeshAngles.right.uvs }
        : null;
    // Fallback for gallery uploads or video scans with a single 3/4 photo: detect cheek side automatically.
    if (threeQuarterImageUrl && threeQuarterMesh && threeQuarterMesh.length >= 468 && (!left || !right)) {
      const detectedSide = detectAngleTextureSide(threeQuarterMesh);
      const uvs = threeQuarterMesh.slice(0, 468).map(([u, v]) => [u, v] as [number, number]);
      if (detectedSide === "left" && !left) left = { imageUrl: threeQuarterImageUrl, uvs };
      else if (detectedSide === "right" && !right) right = { imageUrl: threeQuarterImageUrl, uvs };
    }
    if (!left && !right) return undefined;
    return { left, right };
  }, [leftAuxUrl, rightAuxUrl, frontMeshAngles, threeQuarterImageUrl, threeQuarterMesh]);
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
      ? L(`${countsFor(t)} measurements, all in range`, `${countsFor(t)} pomiarów w normie`)
      : L(`${flaggedFor(t)} of ${countsFor(t)} need attention`, `${flaggedFor(t)} z ${countsFor(t)} do uwagi`);

  const scale = analysis.profile.scale;
  const statusLabel =
    analysis.status === "ready"
      ? L("ready", "gotowe")
      : analysis.status === "draft"
        ? L("draft", "szkic")
        : analysis.status;
  const overall: ScoreCardData = {
    id: "overall",
    label: L("Overall", "Ogólny"),
    value: scores.display,
    decimals: scale.decimals,
    percent: scores.display === null ? null : ((scores.display - scale.min) / (scale.max - scale.min)) * 100,
    caption: `${scale.label}${scores.partial ? L(" · partial", " · częściowy") : ""}${scores.tier ? ` · ${scores.tier}` : ""}`,
    empty: L("Place landmarks to get a score.", "Ustaw punkty, aby zobaczyć wynik."),
  };
  const cards: ScoreCardData[] = [
    {
      id: "front",
      label: L("Front", "Przód"),
      value: pillar("harmony.front.balance"),
      caption: caption("front"),
      empty: L("Add a front photo.", "Dodaj zdjęcie z przodu."),
    },
    {
      id: "side",
      label: L("Profile", "Profil"),
      value: pillar("harmony.side"),
      caption: caption("side"),
      empty: L("Add a profile photo to unlock this.", "Dodaj zdjęcie boczne."),
    },
  ];

  const hasSidePhoto = analysis.images.some((i) => i.role === "side");

  return (
    <Page className="min-w-0 space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
            <Badge tone={analysis.status === "ready" ? "good" : "warn"}>{statusLabel}</Badge>
            {expertMode && <Badge tone="neutral">{analysis.profile.name}</Badge>}
            <details className="group relative" data-testid="score-meaning">
              <summary className="focusring inline-flex min-h-[36px] cursor-pointer list-none items-center gap-1 rounded-full border border-line/70 bg-panel px-3 py-1 text-xs font-medium text-muted transition-colors hover:bg-raised hover:text-ink sm:min-h-0 sm:px-2.5 sm:py-0.5">
                <Info className="h-3 w-3 text-accent" aria-hidden />
                <span>{L("About this score", "Jak to czytać?")}</span>
              </summary>
              <div className="absolute left-0 top-9 z-30 w-[min(22rem,calc(100vw-2rem))] rounded-xl border border-line/70 bg-panel p-3 text-xs leading-relaxed text-muted shadow-pop sm:top-7">
                <span className="font-semibold text-ink">{L("What this means: ", "Co oznacza ten wynik: ")}</span>
                {scores.display === null
                  ? L(
                      "Place landmarks and your score appears here.",
                      "Ustaw punkty na zdjęciu, aby zobaczyć swój wynik.",
                    )
                  : L(
                      `the main number is an experimental estimate of how your face geometry compares with reference proportions${scores.tier ? ` (${scores.tier})` : ""}. It is an aesthetic estimate, not a medical or personal verdict, and it has some margin of error.`,
                      `główna liczba to eksperymentalne porównanie geometrii twarzy z proporcjami referencyjnymi${scores.tier ? ` (${scores.tier})` : ""}. Jest to ocena estetyczna, nie medyczna ani osobista, i ma margines błędu.`,
                    )}
              </div>
            </details>
          </div>
          <h1 className="break-words text-2xl font-semibold tracking-tight text-ink">{analysis.name}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            className="min-h-[44px] sm:min-h-0"
            leadingIcon={<RefreshCw className="h-3.5 w-3.5" />}
            onClick={() => {
              fetchSnapshot();
              toast.success(
                L("Snapshot stored", "Zapisano migawkę"),
                L("Scores are now frozen with this scoring profile.", "Wynik został zapisany z bieżącym profilem."),
              );
            }}
          >
            {L("Snapshot", "Migawka")}
          </Button>
          <Link
            to={`/messages?share=${encodeURIComponent(analysis.id)}`}
            data-testid="results-share-group"
            className="focusring inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-accent/30 bg-accent/10 px-3.5 text-sm font-medium text-accent transition-colors hover:bg-accent/15 sm:min-h-0 sm:h-8 sm:px-3 sm:text-xs"
          >
            <Share2 className="h-3.5 w-3.5" aria-hidden />
            {L("Share in group", "Udostępnij w grupie")}
          </Link>
          <Link to={`/analysis/${id}/card`}>
            <Button
              size="sm"
              variant="primary"
              className="min-h-[44px] sm:min-h-0"
              leadingIcon={<Share2 className="h-3.5 w-3.5" />}
            >
              {L("Share card", "Karta wyniku")}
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

      {scores.partial && <PartialScoreBanner id={id} hasSidePhoto={hasSidePhoto} />}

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

      <div className="grid min-w-0 grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <div className="min-w-0 lg:sticky lg:top-32 lg:z-20">
          <FaceStage
            analysisId={analysis.id}
            view={view}
            image={image ? { width: image.width, height: image.height, rotation: image.transform.rotation } : null}
            imageUrl={imageUrl}
            landmarkSet={analysis.landmarkSets[view]}
            auxiliaryTextures={view === "front" ? auxiliaryTextures : undefined}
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
              ? L(
                  "Profile measurements appear once a side photograph has its landmarks placed.",
                  "Pomiary profilu pojawią się po dodaniu i zaznaczeniu zdjęcia bocznego.",
                )
              : L(
                  "Nothing to show here yet. Place landmarks in the editor to get measurements.",
                  "Brak pomiarów. Ustaw punkty w edytorze, aby zobaczyć wyniki.",
                )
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
