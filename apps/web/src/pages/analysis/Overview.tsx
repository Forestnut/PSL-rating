import { newestScoredSnapshot } from "@facelab/domain/analysis/snapshots";
import { LOW_RELIABILITY_THRESHOLD } from "@facelab/domain/landmarks/correction";
import * as React from "react";
import { Link, useNavigate, useParams } from "react-router";
import { AlertTriangle, Camera, Crosshair, FileText, History, ImagePlus, RefreshCw, Trash2 } from "lucide-react";
import { AnalysisGuard } from "@/components/analysis/AnalysisGuard";
import { AdvancedSection } from "@/components/analysis/AdvancedSection";
import { useActiveAnalysis, useAnalysisComputation, useImageUrl } from "@/hooks/useAnalysisData";
import { useExpertMode } from "@/hooks/useExpertMode";
import { ImageActions } from "@/components/analysis/ImageActions";
import { useAnalysisStore } from "@/store/analysis";
import { CORE_LANDMARKS_BY_VIEW, isCorePlaced } from "@facelab/domain/landmarks/catalog";
import { sharedLabels } from "@facelab/domain/scoring/types";
import { estimateFromRegions, isCalibratedProfile, LONDON_MODEL } from "@facelab/domain/scoring/calibration-models";
import { cn, formatRelative } from "@/lib/utils";
import { Button, IconButton } from "@/components/ui/Button";
import { Glass } from "@/components/ui/Glass";
import { Badge, ConfidenceBar, ScorePill } from "@/components/ui/Indicators";
import { Callout, Divider, Panel, PanelHeader, Stat } from "@/components/ui/Surfaces";
import { CompositionBar, RadarChart, ScoreDial, TrendChart } from "@/components/ui/DataViz";
import { CoverageNote } from "@/components/scoring/CoverageSummary";
import { MetricHighlights } from "@/components/metric/MetricTable";
import { Modal } from "@/components/ui/Overlay";
import { GrowingField } from "@/components/ui/Controls";
import { toast } from "@/store/ui";
import type { ViewType } from "@facelab/domain/landmarks/types";
import { Page } from "@/components/layout/Page";
import { pickLocale, useLocale } from "@/lib/i18n";
import { localizeMetricLabel, localizePillarLabel } from "@/lib/metricLabels";

const ImageCard = ({ view }: { view: ViewType }) => {
  const locale = useLocale();
  const L = <T,>(en: T, pl: T): T => pickLocale(locale, { en, pl });
  const analysis = useActiveAnalysis();
  const image = analysis?.images.find((i) => i.role === view);
  const url = useImageUrl(image?.blobId);
  const set = analysis?.landmarkSets[view];
  const core = CORE_LANDMARKS_BY_VIEW[view];
  const placed = set ? core.filter((id) => isCorePlaced(view, set.points, id)).length : 0;
  const coverage = core.length ? placed / core.length : 0;
  const viewName =
    view === "threeQuarter"
      ? L("Three-quarter", "Półprofil")
      : view === "side"
        ? L("Side", "Profil")
        : L("Front", "Przód");

  if (!image) {
    return (
      <div className="flex min-h-[120px] flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-line bg-panel/60 p-3.5 text-center sm:min-h-[210px] sm:p-4">
        <ImagePlus className="h-5 w-5 text-faint" />
        <div className="text-sm font-medium text-muted">
          {L(`No ${view === "threeQuarter" ? "three-quarter" : view} view`, `Brak zdjęcia: ${viewName}`)}
        </div>
        <p className="max-w-[200px] text-xs leading-snug text-faint">
          {view === "side"
            ? L(
                "A true profile unlocks convexity, gonial angle, E-line and submental metrics.",
                "Profil boczny odblokowuje pomiar kąta żuchwy, wypukłości i linii E.",
              )
            : L("Add this view to broaden metric coverage.", "Dodaj ten kąt, aby uzupełnić pomiary.")}
        </p>
        <ImageActions view={view} />
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-line bg-panel">
      <div className="relative">
        {url ? (
          <img
            src={url}
            alt=""
            className="h-[180px] w-full object-cover sm:h-[200px]"
            style={{ objectPosition: "center 35%" }}
          />
        ) : (
          <div className="flex h-[180px] items-center justify-center text-faint sm:h-[200px]">
            <Camera className="h-5 w-5" />
          </div>
        )}
        <div className="absolute left-2 top-2 flex flex-wrap gap-1">
          <Badge tone="neutral" className="border-white/20 bg-black/75 text-white backdrop-blur">
            {viewName}
          </Badge>
          {image.quality && (
            <Badge
              tone={image.quality.overall >= 70 ? "good" : image.quality.overall >= 45 ? "warn" : "bad"}
              className="bg-black/75 backdrop-blur"
            >
              {L("quality", "jakość")} {image.quality.overall}
            </Badge>
          )}
        </div>
      </div>
      <div className="space-y-2 p-2.5">
        <div className="flex items-center justify-between text-xs">
          <span className="text-faint">{L("Core landmarks", "Punkty bazowe")}</span>
          <span className="numeric text-muted">
            {placed}/{core.length}
          </span>
        </div>
        <ConfidenceBar value={coverage} />
        <div className="flex flex-wrap gap-1">
          <Link to={`/analysis/${analysis!.id}/editor?view=${view}`} className="flex-1">
            <Button size="xs" variant="secondary" className="w-full" leadingIcon={<Crosshair className="h-3 w-3" />}>
              {L("Landmarks", "Punkty")}
            </Button>
          </Link>
          <ImageActions view={view} />
        </div>
      </div>
    </div>
  );
};

const OverviewContent = ({ id }: { id: string }) => {
  const locale = useLocale();
  const L = <T,>(en: T, pl: T): T => pickLocale(locale, { en, pl });
  const navigate = useNavigate();
  const expertMode = useExpertMode();
  const analysis = useActiveAnalysis();
  const computation = useAnalysisComputation();
  const fetchSnapshot = useAnalysisStore((s) => s.fetchSnapshot);
  const removeAnalysis = useAnalysisStore((s) => s.removeAnalysis);
  const rename = useAnalysisStore((s) => s.rename);
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const [name, setName] = React.useState(analysis?.name ?? "");

  React.useEffect(() => {
    setName(analysis?.name ?? "");
  }, [analysis?.name]);

  if (!analysis || !computation) return null;

  const { scores, scoringResults } = computation;
  const ambiguousMissingLabels = sharedLabels(scores.missing);
  const scoredCount = scoringResults.filter((r) => r.score !== null).length;
  const lowConfidence = scoringResults.filter(
    (r) => r.value !== null && r.reliability < LOW_RELIABILITY_THRESHOLD,
  ).length;
  const needsSide = !analysis.images.some((i) => i.role === "side");
  const sideMetrics =
    (scores.gaps ?? []).find((gap) => gap.state === "no-view" && gap.views?.join() === "side")?.count ?? 0;
  const snapshot = newestScoredSnapshot(analysis);
  const stale =
    !!snapshot &&
    (analysis.updatedAt > snapshot.createdAt + 2000 ||
      snapshot.profile.id !== analysis.profile.id ||
      snapshot.profile.version !== analysis.profile.version);

  const estimate =
    isCalibratedProfile(analysis.profile) &&
    Object.keys(analysis.regionOverrides).length === 0 &&
    Object.keys(analysis.pillarOverrides).length === 0
      ? estimateFromRegions(scores.regions, analysis.settings.targetSex)
      : null;
  const pillarItems = scores.pillars.map((p) => ({
    id: p.id,
    label: localizePillarLabel(p.id, p.label, locale),
    value: p.score,
  }));
  const provenanceParts = Object.entries(scores.provenanceMix).map(([key, value]) => ({
    id: key,
    label: key,
    value: (value ?? 0) * 100,
    color:
      key === "measured"
        ? "rgb(var(--measured))"
        : key === "manual"
          ? "rgb(var(--manual))"
          : key === "ai"
            ? "rgb(var(--ai))"
            : "rgb(var(--faint))",
  }));

  const changeName = () => {
    if (name.trim() && name.trim() !== analysis.name) {
      rename(name.trim());
      toast.success(L("Renamed", "Zmieniono nazwę"));
    }
  };

  const takeSnapshot = () => {
    fetchSnapshot();
    toast.success(
      L("Snapshot stored", "Zapisano migawkę"),
      L("Scores are now frozen with this scoring profile.", "Wynik został zapisany z bieżącym profilem."),
    );
  };

  return (
    <Page className="min-w-0 space-y-5">
      <h1 className="sr-only">{L("Summary", "Podsumowanie")}</h1>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-[min(100%,16rem)] flex-1">
          <div className="mb-1 flex flex-wrap items-center gap-1.5">
            <Badge tone={analysis.status === "ready" ? "good" : "warn"}>
              {analysis.status === "ready" ? L("ready", "gotowe") : analysis.status}
            </Badge>
            {expertMode && <Badge tone="neutral">{analysis.profile.name}</Badge>}
            {analysis.settings.targetSex && (
              <Badge tone="neutral">
                {analysis.settings.targetSex} {L("reference", "ref.")}
              </Badge>
            )}
            <span className="text-xs text-faint">
              {L("updated", "zaktualizowano")} {formatRelative(analysis.updatedAt)}
            </span>
          </div>
          <GrowingField
            value={name}
            onChange={(event) => setName(event.target.value.replace(/[\r\n]+/g, " "))}
            onBlur={changeName}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              event.currentTarget.blur();
            }}
            className="-ml-1 w-full max-w-md rounded border border-transparent bg-transparent px-1 py-0.5 text-xl font-medium leading-snug tracking-tight text-ink outline-none hover:border-line focus:border-accent/50"
            aria-label={L("Analysis name", "Nazwa analizy")}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            leadingIcon={<RefreshCw className="h-3.5 w-3.5" />}
            onClick={takeSnapshot}
          >
            {L("Take snapshot", "Zapisz migawkę")}
          </Button>
          <Link to={`/analysis/${id}/report`}>
            <Button size="sm" variant="outline" leadingIcon={<FileText className="h-3.5 w-3.5" />}>
              {L("Report", "Raport")}
            </Button>
          </Link>
          <IconButton
            label={L("Delete analysis", "Usuń analizę")}
            size="sm"
            variant="ghost"
            onClick={() => setDeleteOpen(true)}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </IconButton>
        </div>
      </div>

      {analysis.images.length === 0 && (
        <Callout tone="warn" title={L("No images yet", "Brak zdjęć")} icon={<AlertTriangle className="h-4 w-4" />}>
          {L("Add a front view to start measuring.", "Dodaj zdjęcie z przodu, aby rozpocząć pomiary.")}{" "}
          <Link to="/new" className="text-accent hover:underline">
            {L("Create an analysis with images", "Utwórz analizę ze zdjęciami")}
          </Link>
          .
        </Callout>
      )}

      {stale && (
        <Callout
          tone="warn"
          title={L("Snapshot is behind your edits", "Migawka nie zawiera ostatnich zmian")}
          icon={<History className="h-4 w-4" />}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              {L(
                "Landmarks, ratings or the scoring profile changed after the last snapshot.",
                "Punkty, oceny lub profil zmieniły się od ostatniej migawki.",
              )}
            </span>
            <Button size="xs" variant="secondary" onClick={takeSnapshot}>
              {L("Update snapshot", "Zaktualizuj migawkę")}
            </Button>
          </div>
        </Callout>
      )}

      {needsSide && analysis.images.length > 0 && (
        <Callout
          tone="accent"
          title={L("Profile metrics are waiting for a side view", "Pomiary profilu czekają na zdjęcie boczne")}
          icon={<Camera className="h-4 w-4" />}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span data-testid="side-view-waiting" data-count={sideMetrics}>
                {sideMetrics > 0
                  ? L(
                      `${sideMetrics} side-view metrics cannot be evaluated.`,
                      `${sideMetrics} pomiarów bocznych czeka na zdjęcie.`,
                    )
                  : L("Side-view metrics cannot be evaluated.", "Pomiary boczne nie mogą być ocenione.")}
              </span>{" "}
              {L(
                "Gonial angle, facial convexity, E-line and submental analysis require a true profile.",
                "Kąt żuchwy, wypukłość twarzy i linia E wymagają prawdziwego profilu.",
              )}
            </div>
            <Button
              size="xs"
              variant="secondary"
              data-testid="add-side-photo"
              onClick={() => document.querySelector<HTMLInputElement>('[data-testid="image-input-side"]')?.click()}
            >
              {L("Add a profile photograph", "Dodaj zdjęcie profilu")}
            </Button>
          </div>
        </Callout>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.45fr_1fr]">
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <ImageCard view="front" />
            <ImageCard view="side" />
            <ImageCard view="threeQuarter" />
          </div>

          <Panel>
            <PanelHeader
              title={L("Key measurements", "Najważniejsze pomiary")}
              subtitle={L(
                "Strongest results and the values furthest from their reference range.",
                "Najmocniejsze cechy oraz wartości najbardziej oddalone od normy.",
              )}
              action={
                <Link to={`/analysis/${id}/harmony`} className="tap-link text-sm text-accent hover:underline">
                  {L("All metrics", "Wszystkie metryki")}
                </Link>
              }
            />
            <div className="p-3">
              <MetricHighlights results={scoringResults} />
            </div>
          </Panel>

          <Panel>
            <PanelHeader
              title={L("Coverage & provenance", "Pokrycie i źródło danych")}
              subtitle={L(
                "How much of the model has data, and where it came from.",
                "Ile danych zawiera model i z czego pochodzą.",
              )}
            />
            <div className="space-y-4 p-3 sm:p-4">
              <div
                className={cn(
                  "grid gap-3",
                  scores.photoCoverage !== undefined ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1",
                )}
              >
                <div className="space-y-1.5">
                  <div
                    className="flex items-center justify-between text-sm"
                    title={L(
                      "How much of the scoring model was evaluated at all.",
                      "Jaka część całego modelu oceny została obliczona.",
                    )}
                  >
                    <span className="text-muted">{L("Model coverage", "Pokrycie modelu")}</span>
                    <span className="numeric font-medium text-ink">{Math.round(scores.coverage * 100)}%</span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-line">
                    <div className="h-full rounded-full bg-measured" style={{ width: `${scores.coverage * 100}%` }} />
                  </div>
                </div>

                {scores.photoCoverage !== undefined && (
                  <div className="space-y-1.5">
                    <div
                      className="flex items-center justify-between text-sm"
                      title={L(
                        "How much of what the supplied photographs allow is done.",
                        "Ile z możliwych pomiarów na dodanych zdjęciach zostało wykonanych.",
                      )}
                    >
                      <span className="text-muted">{L("Photo coverage", "Pokrycie zdjęć")}</span>
                      <span className="numeric font-medium text-ink">{Math.round(scores.photoCoverage * 100)}%</span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-line">
                      <div
                        className="h-full rounded-full bg-measured/70"
                        style={{ width: `${scores.photoCoverage * 100}%` }}
                      />
                    </div>
                  </div>
                )}
              </div>

              {provenanceParts.length > 0 ? (
                <div className="space-y-2">
                  <CompositionBar parts={provenanceParts} height={6} />
                  <div className="flex flex-wrap gap-3 text-xs text-faint">
                    {provenanceParts.map((part) => (
                      <span key={part.id} className="inline-flex items-center gap-1.5">
                        <span className="h-1.5 w-3 rounded-full" style={{ background: part.color }} />
                        <span>
                          {part.label} <span className="numeric text-muted">{Math.round(part.value)}%</span>
                        </span>
                      </span>
                    ))}
                  </div>
                </div>
              ) : (
                <p className="text-sm text-faint">
                  {L("No contributions yet — place landmarks to begin.", "Brak danych — ustaw punkty, aby rozpocząć.")}
                </p>
              )}

              {expertMode && (
                <AdvancedSection
                  title={L("Telemetry & missing inputs", "Szczegóły techniczne i braki")}
                  hint={L(
                    `${scoredCount} scored · ${lowConfidence} low conf. · ${scores.missing.length} missing`,
                    `${scoredCount} ocenionych · ${lowConfidence} niska pewność · ${scores.missing.length} braków`,
                  )}
                  className="border-line/60 bg-canvas/40"
                >
                  <div className="grid grid-cols-2 gap-3">
                    <Stat
                      label={L("Scored metrics", "Ocenione metryki")}
                      value={`${scoredCount}`}
                      hint={L(`${scoringResults.length} evaluated`, `${scoringResults.length} obliczonych`)}
                    />
                    <Stat
                      label={L("Low confidence", "Niska pewność")}
                      value={`${lowConfidence}`}
                      hint={
                        lowConfidence > 0
                          ? L("Check landmark placement", "Sprawdź pozycję punktów")
                          : L("All values well-supported", "Wszystkie wartości stabilne")
                      }
                    />
                  </div>

                  {scores.explanation.at(-1) && (
                    <p className="text-xs leading-relaxed text-muted">{scores.explanation.at(-1)}</p>
                  )}

                  {(scores.gaps ?? []).length > 0 && (
                    <div className="space-y-1">
                      <div className="micro-label">{L("What completes the model", "Co uzupełni model")}</div>
                      <ul
                        className="list-disc space-y-0.5 pl-4 text-xs leading-snug text-muted"
                        data-testid="coverage-actions"
                      >
                        {(scores.gaps ?? []).map((gap) => (
                          <li key={`${gap.state}:${(gap.views ?? []).join("+")}`}>{gap.action}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {scores.missing.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="micro-label">
                        {L(`${scores.missing.length} inputs missing`, `Brakuje ${scores.missing.length} danych`)}
                      </div>
                      <ul className="space-y-1">
                        {scores.missing.slice(0, 10).map((item) => {
                          const itemLabel = localizeMetricLabel(item.id, item.label, locale);
                          return (
                            <li
                              key={`${item.kind ?? "input"}:${item.id}`}
                              className="flex flex-col gap-x-2 text-xs text-faint sm:flex-row sm:items-center sm:justify-between"
                              data-missing-row
                            >
                              <span className="sm:truncate" title={`${itemLabel} (${item.id})`}>
                                {itemLabel}
                                {ambiguousMissingLabels.has(item.label) && <span className="numeric"> {item.id}</span>}
                              </span>
                              <span
                                className="sm:max-w-[60%] sm:shrink-0 sm:truncate"
                                title={item.reason}
                                data-part="reason"
                              >
                                {item.reason}
                              </span>
                            </li>
                          );
                        })}
                        {scores.missing.length > 10 && (
                          <li className="text-xs text-faint">
                            {L(`+${scores.missing.length - 10} more — `, `+${scores.missing.length - 10} więcej — `)}
                            <Link to={`/analysis/${id}/scoring`} className="text-accent hover:underline">
                              {L("full list in Scoring", "pełna lista w Ocenie")}
                            </Link>
                          </li>
                        )}
                      </ul>
                    </div>
                  )}
                </AdvancedSection>
              )}
            </div>
          </Panel>
        </div>

        <div className="order-first space-y-4 lg:order-none">
          <Glass refract className="space-y-3.5 p-4 sm:p-5">
            <div className="flex flex-col items-center">
              <ScoreDial
                score={scores.raw}
                display={scores.display === null ? "—" : String(scores.display)}
                label={analysis.profile.scale.label}
                tier={scores.tier}
                coverage={scores.coverage}
                partial={scores.partial}
                basis={scores.basis}
                size={148}
              />
              <CoverageNote report={scores} className="mt-1 max-w-[260px] text-center text-xs" />
              <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5">
                {expertMode && (
                  <Link to={`/analysis/${id}/scoring`} className="tap-link text-sm text-accent hover:underline">
                    {analysis.profile.name}
                  </Link>
                )}
                {snapshot && (
                  <Badge tone="neutral">
                    {L(
                      `snapshot ${formatRelative(snapshot.createdAt)}`,
                      `migawka ${formatRelative(snapshot.createdAt)}`,
                    )}
                  </Badge>
                )}
              </div>
            </div>

            {estimate && (
              <div
                className="rounded-xl border border-line/70 bg-canvas/50 p-3 text-center"
                data-testid="calibrated-estimate"
              >
                <div className="text-xs uppercase tracking-wide text-faint">
                  {L("Estimated rating by people", "Szacowana ocena odbioru")}
                </div>
                <div className="numeric mt-1 text-2xl font-medium text-ink">
                  {estimate.rating.toFixed(1)} <span className="text-sm text-faint">/ 7</span>
                </div>
                <div className="numeric text-xs text-muted">
                  {L(
                    `likely ${estimate.low.toFixed(1)}–${estimate.high.toFixed(1)} · about the ${Math.round(estimate.percentile)}th percentile for your sex`,
                    `zakres ${estimate.low.toFixed(1)}–${estimate.high.toFixed(1)} · ok. ${Math.round(estimate.percentile)}. percentyl dla płci`,
                  )}
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-faint">
                  {expertMode
                    ? L(
                        `Rough guide, not a verdict. Fitted on ${LONDON_MODEL.n} photographs (r≈${LONDON_MODEL.cvR.toFixed(2)} on unseen faces), so the range is wide.`,
                        `Orientacyjny szacunek, nie wyrok. Model dopasowany na ${LONDON_MODEL.n} zdjęciach (r≈${LONDON_MODEL.cvR.toFixed(2)}), więc przedział jest szeroki.`,
                      )
                    : L("Rough guide, not a verdict.", "Orientacyjny szacunek, nie wyrok.")}
                </p>
              </div>
            )}

            <Divider />

            <div className="space-y-2.5">
              {scores.pillars.map((pillar) => (
                <div key={pillar.id}>
                  <div className="flex items-center justify-between gap-2 text-sm">
                    <span className="min-w-0 truncate text-muted">
                      {localizePillarLabel(pillar.id, pillar.label, locale)}
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5">
                      {pillar.manualOverride && <Badge tone="manual">{L("manual", "ręczne")}</Badge>}
                      <span className="numeric font-medium text-ink">
                        {pillar.score === null ? "—" : pillar.score.toFixed(0)}
                      </span>
                    </span>
                  </div>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-line">
                    <div
                      className={cn(
                        "h-full rounded-full",
                        (pillar.score ?? 0) >= 90
                          ? "bg-good"
                          : (pillar.score ?? 0) >= 70
                            ? "bg-measured"
                            : (pillar.score ?? 0) >= 45
                              ? "bg-warn"
                              : "bg-bad",
                      )}
                      style={{ width: `${pillar.score ?? 0}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </Glass>

          {pillarItems.some((p) => p.value !== null) && (
            <Panel className="flex flex-col items-center p-3">
              <div className="micro-label mb-1 self-start">{L("Pillar profile", "Profil filarów")}</div>
              <RadarChart items={pillarItems} size={248} />
            </Panel>
          )}

          <Panel>
            <PanelHeader title={L("Next steps", "Kolejne kroki")} dense />
            <div className="space-y-1 p-2.5">
              {[
                {
                  done: scoringResults.filter((r) => r.value !== null).length > 20,
                  label: L("Complete the landmark set", "Uzupełnij punkty na twarzy"),
                  href: `/analysis/${id}/editor`,
                },
                {
                  done: !needsSide,
                  label: L("Add a true profile view", "Dodaj zdjęcie profilu"),
                  href: `/analysis/${id}/editor?view=side`,
                },
                {
                  done: analysis.featureRatings.length >= 10,
                  label: L("Rate visible features", "Oceń widoczne cechy"),
                  href: `/analysis/${id}/features`,
                },
                {
                  done: !!snapshot,
                  label: L("Take a snapshot", "Zapisz migawkę wyniku"),
                  href: `/analysis/${id}/scoring`,
                },
              ].map((step) => (
                <Link
                  key={step.href}
                  to={step.href}
                  className="tap-row flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-muted transition-colors hover:bg-raised/60 hover:text-ink"
                >
                  <span
                    className={cn(
                      "flex h-4 w-4 shrink-0 items-center justify-center rounded-full border text-3xs",
                      step.done ? "border-good/50 bg-good/20 text-good" : "border-line text-faint",
                    )}
                  >
                    {step.done ? "✓" : ""}
                  </span>
                  <span className="min-w-0 truncate">{step.label}</span>
                </Link>
              ))}
            </div>
          </Panel>

          <Panel>
            <PanelHeader
              title={L("Snapshots & trend", "Migawki i trend")}
              subtitle={
                analysis.snapshots.length > 0
                  ? L(
                      `${analysis.snapshots.length} stored in this analysis`,
                      `${analysis.snapshots.length} zapisanych w tej analizie`,
                    )
                  : L("Frozen checkpoints for compare & progress", "Punkty kontrolne do porównań i śledzenia postępów")
              }
              dense
            />
            <div className="space-y-3 p-3">
              {analysis.snapshots.length >= 2 && (
                <TrendChart
                  series={[
                    {
                      id: "overall",
                      label: L("Overall", "Wynik ogólny"),
                      color: "rgb(var(--measured))",
                      points: [...analysis.snapshots]
                        .sort((a, b) => a.createdAt - b.createdAt)
                        .map((s) => ({ t: s.createdAt, value: s.summary.overall })),
                    },
                  ]}
                  height={132}
                  formatY={(v) => v.toFixed(0)}
                />
              )}
              {analysis.snapshots.length === 0 ? (
                <p className="text-sm leading-snug text-faint">
                  {L(
                    "Snapshots freeze metric values and the scoring profile. They power history, compare and trend charts.",
                    "Migawki zapisują aktualne pomiary i profil oceny. Zasilają historię, porównania oraz wykresy trendów.",
                  )}
                </p>
              ) : (
                <div className="space-y-1.5">
                  {analysis.snapshots.slice(0, 5).map((s) => (
                    <div
                      key={s.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-line/60 px-2.5 py-1.5 text-xs"
                    >
                      <span className="min-w-0 truncate text-muted">{formatRelative(s.createdAt)}</span>
                      <span className="flex shrink-0 items-center gap-2">
                        <span className="numeric text-faint">
                          {L(
                            `cov ${Math.round(s.summary.coverage * 100)}%`,
                            `pokr. ${Math.round(s.summary.coverage * 100)}%`,
                          )}
                        </span>
                        <ScorePill score={s.summary.overall} />
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </Panel>
        </div>
      </div>

      <Modal
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title={L("Delete this analysis?", "Usunąć tę analizę?")}
        description={L(
          "The analysis, its snapshots and its stored images will be removed from this browser. This cannot be undone.",
          "Analiza, jej migawki i zapisane zdjęcia zostaną usunięte z tej przeglądarki. Tej operacji nie można cofnąć.",
        )}
        footer={
          <>
            <Button size="sm" variant="ghost" onClick={() => setDeleteOpen(false)}>
              {L("Cancel", "Anuluj")}
            </Button>
            <Button
              size="sm"
              variant="danger"
              onClick={async () => {
                await removeAnalysis(id);
                toast.success(L("Analysis deleted", "Analiza usunięta"));
                navigate("/");
              }}
            >
              {L("Delete permanently", "Usuń trwale")}
            </Button>
          </>
        }
      >
        <div className="flex items-center gap-2 text-base text-muted">
          <AlertTriangle className="h-4 w-4 text-warn" />
          {L(
            `${analysis.images.length} image${analysis.images.length === 1 ? "" : "s"} and ${analysis.snapshots.length} snapshot${analysis.snapshots.length === 1 ? "" : "s"} will be deleted.`,
            `Zostanie usuniętych: ${analysis.images.length} zdjęć i ${analysis.snapshots.length} migawek.`,
          )}
        </div>
      </Modal>
    </Page>
  );
};

export default function AnalysisOverviewPage() {
  const params = useParams() as { id: string };
  return (
    <AnalysisGuard id={params.id}>
      <OverviewContent id={params.id} />
    </AnalysisGuard>
  );
}
