import * as React from "react";
import { Link, useParams } from "react-router";
import { ArrowRight, CheckCircle2, Sparkles } from "lucide-react";
import { AnalysisGuard } from "@/components/analysis/AnalysisGuard";
import { AdvancedSection } from "@/components/analysis/AdvancedSection";
import { SectionHeader } from "@/components/analysis/SectionHeader";
import { FeatureCard } from "@/components/features/FeatureCard";
import { useActiveAnalysis, useAnalysisComputation, useImageUrl } from "@/hooks/useAnalysisData";
import { useAI } from "@/hooks/useAI";
import { useAnalysisStore } from "@/store/analysis";
import { useSettingsStore } from "@/store/settings";
import { toast } from "@/store/ui";
import {
  FEATURES,
  FEATURE_CATEGORIES,
  FEATURE_CATEGORY_LABEL,
  featuresByCategory,
  type FeatureCategory,
  type FeatureDef,
} from "@facelab/domain/features/catalog";
import { getImage } from "@/lib/persistence";
import { decodeBlob, encodeForVision } from "@/lib/image";
import { assessFeatures, AIError } from "@/ai/client";
import { Button } from "@/components/ui/Button";
import { Badge, ProvenanceBadge } from "@/components/ui/Indicators";
import { Glass } from "@/components/ui/Glass";
import { Callout, Panel, PanelHeader } from "@/components/ui/Surfaces";
import { cn, formatRelative } from "@/lib/utils";
import { Page } from "@/components/layout/Page";

const SCORE_BANDS = [
  { id: "attention", label: "Needs attention", range: "0–44", preset: 30, dotClass: "bg-warn" },
  { id: "solid", label: "Solid", range: "45–74", preset: 60, dotClass: "bg-accent" },
  { id: "standout", label: "Standout", range: "75–100", preset: 85, dotClass: "bg-good" },
] as const;

const bandForValue = (value: number | undefined): (typeof SCORE_BANDS)[number] | null => {
  if (value === undefined) return null;
  if (value < 45) return SCORE_BANDS[0];
  if (value < 75) return SCORE_BANDS[1];
  return SCORE_BANDS[2];
};

const bandTone = (bandId: (typeof SCORE_BANDS)[number]["id"] | undefined): "warn" | "accent" | "good" | "neutral" => {
  if (bandId === "attention") return "warn";
  if (bandId === "solid") return "accent";
  if (bandId === "standout") return "good";
  return "neutral";
};

const FeaturesContent = ({ id }: { id: string }) => {
  const analysis = useActiveAnalysis();
  const computation = useAnalysisComputation();
  const setFeatureRating = useAnalysisStore((s) => s.setFeatureRating);
  const clearFeatureRating = useAnalysisStore((s) => s.clearFeatureRating);
  const settings = useSettingsStore((s) => s.settings);
  const ai = useAI();

  const [category, setCategory] = React.useState<FeatureCategory>("skin");
  const [focusedId, setFocusedId] = React.useState<string | null>(null);
  const [assessing, setAssessing] = React.useState(false);
  const [assessingId, setAssessingId] = React.useState<string | null>(null);
  const [aiNote, setAiNote] = React.useState<string | null>(null);
  const cardRefs = React.useRef<Record<string, HTMLDivElement | null>>({});

  const compositeImage =
    analysis?.images.find((i) => i.role === "front") ?? analysis?.images.find((i) => i.role === "threeQuarter");
  const imageUrl = useImageUrl(compositeImage?.blobId);

  React.useEffect(() => {
    if (!focusedId) return;
    cardRefs.current[focusedId]?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [focusedId, category]);

  if (!analysis || !computation) return null;

  const ratings = new Map(analysis.featureRatings.map((r) => [r.featureId, r]));
  const rated = analysis.featureRatings;
  const manual = rated.filter((r) => r.source === "manual");
  const aiRated = rated.filter((r) => r.source === "ai");
  const divergences = analysis.featureRatings
    .filter((rating) => !!rating.supersedes)
    .map((rating) => ({ def: FEATURES.find((f) => f.id === rating.featureId), current: rating }))
    .filter((entry): entry is { def: FeatureDef; current: (typeof analysis.featureRatings)[number] } => !!entry.def);

  const categoryDefs = featuresByCategory(category);
  const categoryRatedList = categoryDefs
    .map((def) => ratings.get(def.id))
    .filter((r): r is NonNullable<typeof r> => !!r);
  const categoryMean = categoryRatedList.length
    ? categoryRatedList.reduce((acc, r) => acc + r.value, 0) / categoryRatedList.length
    : null;

  const overallManual = manual.length ? manual.reduce((acc, r) => acc + r.value, 0) / manual.length : null;
  const completionPct = Math.round((rated.length / FEATURES.length) * 100);
  const nextUnrated =
    categoryDefs.find((def) => !ratings.has(def.id)) ?? FEATURES.find((def) => !ratings.has(def.id)) ?? null;
  const visionBinding = ai.bindingFor("vision");

  const jumpToFeature = (def: FeatureDef) => {
    setCategory(def.category);
    setFocusedId(def.id);
  };

  const rateManually = (featureId: string, value: number) => {
    const existing = ratings.get(featureId);
    setFeatureRating({
      featureId,
      value,
      source: "manual",
      at: Date.now(),
      note: existing?.note,
      supersedes: existing?.source === "ai" ? "ai" : existing?.supersedes,
      // A manual edit after a model rating keeps the model provenance visible.
      model: existing?.source === "ai" ? existing.model : undefined,
      provider: existing?.source === "ai" ? existing.provider : undefined,
    });
  };

  const runAssessment = async (featureIds: string[], label: string, singleId?: string) => {
    if (!compositeImage) {
      toast.warn("No photograph", "Feature assessment needs an image. Import a front photograph first.");
      return;
    }
    const binding = ai.bindingFor("vision");
    if (!binding) {
      toast.error("No vision model configured", "Choose a provider and model in Settings → Advanced → AI providers.");
      return;
    }
    if (!binding.local && !settings.ai.consentExternalImages) {
      toast.warn(
        "External image processing is off",
        "This provider is remote. Enable “Allow sending images to remote providers” in Settings → Advanced → AI providers, or use a local provider.",
      );
      return;
    }
    setAssessing(true);
    setAssessingId(singleId ?? null);
    try {
      const record = await getImage(compositeImage.blobId);
      if (!record) throw new Error("The stored image could not be read.");
      const bitmap = await decodeBlob(record.blob);
      const encoded = await encodeForVision(bitmap, 1024, 0.82);
      bitmap.close?.();
      const response = await assessFeatures({
        providerId: binding.providerId,
        model: binding.model,
        view: compositeImage.role === "threeQuarter" ? "three-quarter" : compositeImage.role,
        featureIds,
        image: { mimeType: encoded.mimeType, base64: encoded.data },
        consentExternalImages: settings.ai.consentExternalImages,
      });
      for (const rating of response.ratings) {
        const existing = ratings.get(rating.featureId);
        setFeatureRating({
          featureId: rating.featureId,
          value: rating.value,
          source: "ai",
          confidence: rating.confidence,
          note: rating.rationale,
          model: response.model,
          provider: response.providerId,
          at: Date.now(),
          supersedes: existing?.source === "manual" ? "manual" : undefined,
        });
      }
      setAiNote(response.imageNotes ?? null);
      if (response.ratings.length === 0) {
        toast.warn("No ratings returned", "The model declined to rate the requested features for this image.");
      } else {
        toast.success(
          `${label}: ${response.ratings.length} rating${response.ratings.length === 1 ? "" : "s"}`,
          `${binding.label} · ${response.model} · ${(response.durationMs / 1000).toFixed(1)} s`,
        );
      }
    } catch (error) {
      const message =
        error instanceof AIError
          ? `${error.message}${error.detail ? ` — ${error.detail}` : ""}`
          : error instanceof Error
            ? error.message
            : "Unknown error";
      toast.error("Assessment failed", message);
    } finally {
      setAssessing(false);
      setAssessingId(null);
    }
  };

  return (
    <Page>
      <SectionHeader
        id={id}
        title="Features"
        description="Skin, eyes, lips, hair and soft-tissue qualities landmarks cannot measure. Rate by hand anytime; AI vision is strictly optional."
        actions={
          <Button
            size="sm"
            variant="outline"
            leadingIcon={<Sparkles className="h-3.5 w-3.5" />}
            loading={assessing && assessingId === null}
            onClick={() =>
              void runAssessment(
                categoryDefs.map((d) => d.id),
                FEATURE_CATEGORY_LABEL[category],
              )
            }
          >
            AI assess category
          </Button>
        }
      />

      <Glass refract className="space-y-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="micro-label">Studio completion</div>
            <div className="flex flex-wrap items-baseline gap-2.5">
              <span className="numeric text-3xl font-semibold tracking-tight text-ink">
                {rated.length}
                <span className="text-lg font-normal text-muted"> / {FEATURES.length}</span>
              </span>
              <Badge tone={completionPct === 100 ? "good" : "accent"}>{completionPct}% complete</Badge>
              <Badge
                tone={
                  overallManual === null
                    ? "neutral"
                    : overallManual >= 75
                      ? "good"
                      : overallManual >= 45
                        ? "accent"
                        : "warn"
                }
              >
                {overallManual === null ? "Manual avg —" : `Manual avg ${overallManual.toFixed(0)}/100`}
              </Badge>
              {aiRated.length > 0 && <Badge tone="ai">{aiRated.length} AI</Badge>}
            </div>
            <p className="text-sm text-muted" data-testid="features-status">
              {rated.length} of {FEATURES.length} rated · {manual.length} by you · {aiRated.length} by a model ·{" "}
              {overallManual === null ? "no mean yet" : `your mean ${overallManual.toFixed(0)}`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {nextUnrated ? (
              <Button
                size="sm"
                variant="primary"
                trailingIcon={<ArrowRight className="h-3.5 w-3.5" />}
                onClick={() => jumpToFeature(nextUnrated)}
              >
                Next unrated feature
              </Button>
            ) : (
              <Badge tone="good">
                <CheckCircle2 className="h-3.5 w-3.5" />
                All {FEATURES.length} rated
              </Badge>
            )}
          </div>
        </div>

        <div
          className="h-2 w-full overflow-hidden rounded-full bg-line"
          role="progressbar"
          aria-label="Feature rating completion"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={completionPct}
        >
          <div
            className={cn(
              "h-full rounded-full transition-[width] duration-300",
              completionPct === 100 ? "bg-good" : "bg-accent",
            )}
            style={{ width: `${completionPct}%` }}
          />
        </div>

        <div
          className="no-scrollbar flex w-full min-w-0 flex-nowrap gap-1.5 overflow-x-auto pb-0.5"
          data-testid="feature-categories"
          role="tablist"
          aria-label="Feature categories"
        >
          {FEATURE_CATEGORIES.map((cat) => {
            const defs = featuresByCategory(cat);
            const done = defs.filter((def) => ratings.has(def.id)).length;
            const active = category === cat;
            const complete = done === defs.length;
            return (
              <button
                key={cat}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setCategory(cat);
                  setFocusedId(null);
                }}
                className={cn(
                  "focusring flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1.5 text-sm font-medium transition-colors",
                  active
                    ? "border-transparent bg-ink text-canvas"
                    : "border-line/80 bg-panel/50 text-muted hover:bg-panel/80 hover:text-ink",
                )}
              >
                <span>{FEATURE_CATEGORY_LABEL[cat]}</span>
                <span className={cn("numeric text-xs", active ? "text-canvas" : complete ? "text-good" : "text-faint")}>
                  {done}/{defs.length}
                </span>
              </button>
            );
          })}
        </div>
      </Glass>

      {!visionBinding && (
        <Callout tone="neutral" title="Manual rating is ready — AI vision is optional">
          You can rate every feature directly below with zero setup. If you ever want optional model pre-fills (for
          example using local Ollama at no cost), configure a vision model in{" "}
          <Link to="/settings#ai" className="text-accent hover:underline">
            Settings → Advanced → AI providers
          </Link>
          .
        </Callout>
      )}

      {aiNote && (
        <Callout tone="accent" title="Model note on the image">
          {aiNote}
        </Callout>
      )}

      <section className="space-y-3" aria-labelledby="feature-category-heading">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="feature-category-heading" className="text-lg font-semibold tracking-tight text-ink">
                {FEATURE_CATEGORY_LABEL[category]}
              </h2>
              <Badge tone={categoryRatedList.length === categoryDefs.length ? "good" : "neutral"}>
                {categoryRatedList.length}/{categoryDefs.length} rated
              </Badge>
              {categoryMean !== null && (
                <Badge tone={bandTone(bandForValue(categoryMean)?.id)}>Avg {Math.round(categoryMean)}/100</Badge>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
              {SCORE_BANDS.map((band) => (
                <span key={band.id} className="inline-flex items-center gap-1.5">
                  <span className={cn("h-2 w-2 rounded-full", band.dotClass)} aria-hidden />
                  <span className="font-medium text-ink">{band.label}</span>
                  <span className="numeric text-faint">{band.range}</span>
                </span>
              ))}
            </div>
          </div>

          <Button
            size="xs"
            variant="ghost"
            disabled={assessing}
            onClick={() =>
              void runAssessment(
                categoryDefs.map((d) => d.id),
                FEATURE_CATEGORY_LABEL[category],
              )
            }
            leadingIcon={<Sparkles className="h-3 w-3" />}
          >
            Optional: AI assess {categoryDefs.length}
          </Button>
        </div>

        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {categoryDefs.map((def) => {
            const rating = ratings.get(def.id);
            const band = bandForValue(rating?.value);
            return (
              <div
                key={def.id}
                ref={(node) => {
                  cardRefs.current[def.id] = node;
                }}
                data-feature-id={def.id}
                className={cn(
                  "min-w-0 space-y-2.5 rounded-2xl border p-3 transition-colors",
                  rating ? "border-line bg-panel/60" : "border-line/70 bg-panel/40",
                  focusedId === def.id && "ring-2 ring-accent/50",
                )}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div
                    className="flex flex-wrap items-center gap-1.5"
                    role="group"
                    aria-label={`Quick rating for ${def.label}`}
                  >
                    {SCORE_BANDS.map((tier) => {
                      const active = band?.id === tier.id;
                      return (
                        <button
                          key={tier.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => {
                            setFocusedId(def.id);
                            rateManually(def.id, tier.preset);
                          }}
                          className={cn(
                            "focusring inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
                            active
                              ? "border-transparent bg-ink text-canvas"
                              : "border-line/80 bg-canvas/60 text-muted hover:bg-raised/70 hover:text-ink",
                          )}
                        >
                          <span className={cn("h-1.5 w-1.5 rounded-full", tier.dotClass)} aria-hidden />
                          {tier.label}
                        </button>
                      );
                    })}
                  </div>
                  <Badge tone={bandTone(band?.id)}>{band ? band.label : "Unrated"}</Badge>
                </div>

                <FeatureCard
                  def={def}
                  rating={rating}
                  imageUrl={imageUrl}
                  onRate={(value) => {
                    setFocusedId(def.id);
                    rateManually(def.id, value);
                  }}
                  onClear={() => clearFeatureRating(def.id)}
                  onNote={(note) => {
                    const existing = ratings.get(def.id);
                    if (!existing) return;
                    setFeatureRating({ ...existing, note });
                  }}
                  onAssess={() => void runAssessment([def.id], def.label, def.id)}
                  assessing={assessingId === def.id}
                />
              </div>
            );
          })}
        </div>
      </section>

      {divergences.length > 0 && (
        <Panel>
          <PanelHeader
            title="Where a human overrode the model"
            subtitle="A manual rating that superseded a model rating keeps both provenance tags visible."
            dense
          />
          <div className="divide-y divide-line/60">
            {divergences.map(({ def, current }) => (
              <div key={def.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <span className="min-w-0 truncate text-sm text-ink">{def.label}</span>
                <span className="flex flex-wrap items-center gap-2 text-xs text-faint">
                  <ProvenanceBadge provenance="manual" withHint={false} />
                  <span className="numeric text-ink">{Math.round(current.value)}</span>
                  <span>supersedes {current.supersedes}</span>
                  <span>{formatRelative(current.at)}</span>
                </span>
              </div>
            ))}
          </div>
        </Panel>
      )}

      <AdvancedSection
        title="All rated features"
        hint={`${rated.length} stored · ${manual.length} manual · ${aiRated.length} AI`}
      >
        {rated.length === 0 ? (
          <p className="text-sm text-faint">Nothing rated yet. Pick a tier or drag any slider above to begin.</p>
        ) : (
          <div className="grid grid-cols-1 gap-x-6 gap-y-1 sm:grid-cols-2">
            {rated
              .slice()
              .sort((a, b) => a.featureId.localeCompare(b.featureId))
              .map((rating) => {
                const def = FEATURES.find((f) => f.id === rating.featureId);
                return (
                  <button
                    key={rating.featureId}
                    type="button"
                    onClick={() => def && jumpToFeature(def)}
                    className="focusring flex items-center justify-between gap-2 border-b border-line/50 py-1.5 text-left text-sm hover:text-ink"
                  >
                    <span className="min-w-0 truncate text-muted">{def?.label ?? rating.featureId}</span>
                    <span className="flex shrink-0 items-center gap-1.5">
                      <Badge tone={rating.source === "ai" ? "ai" : "manual"}>{rating.source}</Badge>
                      <span className="numeric text-ink">{Math.round(rating.value)}</span>
                    </span>
                  </button>
                );
              })}
          </div>
        )}
      </AdvancedSection>

      <p className="text-xs leading-relaxed text-faint">
        Feature ratings are observational and partly subjective; two trained observers frequently disagree by 10–20
        points on skin or under-eye ratings. They are excluded from geometric measurements and only affect the features
        pillar of the score.
      </p>
    </Page>
  );
};

export default function FeaturesPage() {
  const params = useParams() as { id: string };
  return (
    <AnalysisGuard id={params.id}>
      <FeaturesContent id={params.id} />
    </AnalysisGuard>
  );
}
