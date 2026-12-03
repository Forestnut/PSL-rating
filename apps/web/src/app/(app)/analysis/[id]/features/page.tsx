"use client";

import * as React from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { AlertTriangle, Sparkles } from "lucide-react";
import { AnalysisGuard } from "@/components/analysis/AnalysisGuard";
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
} from "@facelab/domain/features/catalog";
import { getImage } from "@/lib/persistence";
import { decodeBlob, encodeForVision } from "@/lib/image";
import { assessFeatures, AIError } from "@/ai/client";
import { Button } from "@/components/ui/Button";
import { Badge, ProvenanceBadge } from "@/components/ui/Indicators";
import { Callout, Panel, PanelHeader } from "@/components/ui/Surfaces";
import { cn, formatRelative } from "@/lib/utils";
import { Page } from "@/components/layout/Page";

const FeaturesContent = ({ id }: { id: string }) => {
  const analysis = useActiveAnalysis();
  const computation = useAnalysisComputation();
  const setFeatureRating = useAnalysisStore((s) => s.setFeatureRating);
  const clearFeatureRating = useAnalysisStore((s) => s.clearFeatureRating);
  const settings = useSettingsStore((s) => s.settings);
  const ai = useAI();

  const [category, setCategory] = React.useState<string>("skin");
  const [assessing, setAssessing] = React.useState(false);
  const [assessingId, setAssessingId] = React.useState<string | null>(null);
  const [aiNote, setAiNote] = React.useState<string | null>(null);

  const compositeImage =
    analysis?.images.find((i) => i.role === "front") ?? analysis?.images.find((i) => i.role === "threeQuarter");
  const imageUrl = useImageUrl(compositeImage?.blobId);

  if (!analysis || !computation) return null;

  const ratings = new Map(analysis.featureRatings.map((r) => [r.featureId, r]));
  const rated = analysis.featureRatings;
  const manual = rated.filter((r) => r.source === "manual");
  const aiRated = rated.filter((r) => r.source === "ai");
  const divergences = analysis.featureRatings
    .filter((rating) => !!rating.supersedes)
    .map((rating) => ({ def: FEATURES.find((f) => f.id === rating.featureId), current: rating }))
    .filter(
      (entry): entry is { def: (typeof FEATURES)[number]; current: (typeof analysis.featureRatings)[number] } =>
        !!entry.def,
    );

  const categoryDefs = featuresByCategory(category as (typeof FEATURE_CATEGORIES)[number]);
  const categoryRated = categoryDefs.filter((def) => ratings.has(def.id)).length;

  const overallManual = manual.length ? manual.reduce((acc, r) => acc + r.value, 0) / manual.length : null;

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
      toast.error("No vision model configured", "Choose a provider and model in Settings → AI.");
      return;
    }
    if (!binding.local && !settings.ai.consentExternalImages) {
      toast.warn(
        "External image processing is off",
        "This provider is remote. Enable “Allow sending images to remote providers” in Settings → AI, or use a local provider.",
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
        description="Qualities that landmarks cannot measure: skin, under-eye area, eyes and brows, lips, teeth, hair. Ratings are subjective by construction, so every entry records whether a human or a model produced it."
        actions={
          <>
            <Button
              size="sm"
              variant="secondary"
              leadingIcon={<Sparkles className="h-3.5 w-3.5" />}
              loading={assessing}
              onClick={() =>
                void runAssessment(
                  categoryDefs.map((d) => d.id),
                  FEATURE_CATEGORY_LABEL[category as keyof typeof FEATURE_CATEGORY_LABEL],
                )
              }
            >
              Assess this category
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
        <Panel className="p-2.5">
          <div className="micro-label">Rated features</div>
          <div className="numeric mt-0.5 text-2xl text-ink">
            {rated.length}
            <span className="text-sm text-faint">/{FEATURES.length}</span>
          </div>
        </Panel>
        <Panel className="p-2.5">
          <div className="micro-label">By you</div>
          <div className="numeric mt-0.5 flex items-center gap-1.5 text-2xl text-ink">
            {manual.length}
            <ProvenanceBadge provenance="manual" withHint={false} />
          </div>
        </Panel>
        <Panel className="p-2.5">
          <div className="micro-label">By a model</div>
          <div className="numeric mt-0.5 flex items-center gap-1.5 text-2xl text-ink">
            {aiRated.length}
            <ProvenanceBadge provenance="ai" withHint={false} />
          </div>
        </Panel>
        <Panel className="p-2.5">
          <div className="micro-label">Your mean</div>
          <div className="numeric mt-0.5 text-2xl text-ink">
            {overallManual === null ? "—" : overallManual.toFixed(0)}
          </div>
        </Panel>
      </div>

      {!ai.bindingFor("vision") && (
        <Callout tone="accent" title="No vision model configured" icon={<AlertTriangle className="h-4 w-4" />}>
          Manual rating works without any model. For AI assessment configure a provider in{" "}
          <Link href="/settings#ai" className="text-accent hover:underline">
            Settings → AI
          </Link>{" "}
          and pick a vision-capable model.
        </Callout>
      )}

      {aiNote && (
        <Callout tone="accent" title="Model note on the image">
          {aiNote}
        </Callout>
      )}

      <div className="flex flex-wrap gap-1 pb-1 sm:flex-nowrap sm:overflow-x-auto" data-testid="feature-categories">
        {FEATURE_CATEGORIES.map((cat) => {
          const defs = featuresByCategory(cat);
          const done = defs.filter((def) => ratings.has(def.id)).length;
          return (
            <button
              key={cat}
              onClick={() => setCategory(cat)}
              className={cn(
                "flex shrink-0 items-center gap-1.5 rounded-md border px-2 py-1 text-sm transition-colors",
                category === cat
                  ? "border-accent/40 bg-accent/10 text-accent"
                  : "border-line text-muted hover:text-ink",
              )}
            >
              {FEATURE_CATEGORY_LABEL[cat]}
              <span className="numeric text-2xs text-faint">
                {done}/{defs.length}
              </span>
            </button>
          );
        })}
      </div>

      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-md font-medium text-ink">
            {FEATURE_CATEGORY_LABEL[category as keyof typeof FEATURE_CATEGORY_LABEL]}
          </h2>
          <p className="text-xs text-faint">
            {categoryRated}/{categoryDefs.length} rated · ratings update the features pillar immediately
          </p>
        </div>
        <Button
          size="xs"
          variant="ghost"
          onClick={() =>
            void runAssessment(
              categoryDefs.map((d) => d.id),
              FEATURE_CATEGORY_LABEL[category as keyof typeof FEATURE_CATEGORY_LABEL],
            )
          }
          leadingIcon={<Sparkles className="h-3 w-3" />}
        >
          AI assess {categoryDefs.length}
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
        {categoryDefs.map((def) => (
          <FeatureCard
            key={def.id}
            def={def}
            rating={ratings.get(def.id)}
            imageUrl={imageUrl}
            onRate={(value) => rateManually(def.id, value)}
            onClear={() => clearFeatureRating(def.id)}
            onNote={(note) => {
              const existing = ratings.get(def.id);
              if (!existing) return;
              setFeatureRating({ ...existing, note });
            }}
            onAssess={() => void runAssessment([def.id], def.label, def.id)}
            assessing={assessingId === def.id}
          />
        ))}
      </div>

      {divergences.length > 0 && (
        <Panel>
          <PanelHeader
            title="Where a human overrode the model"
            subtitle="A manual rating that superseded a model rating keeps both provenance tags visible."
            dense
          />
          <div className="divide-y divide-line/60">
            {divergences.map(({ def, current }) => (
              <div key={def.id} className="flex items-center justify-between gap-2 px-3 py-1.5">
                <span className="truncate text-sm text-ink">{def.label}</span>
                <span className="flex items-center gap-2 text-xs text-faint">
                  <ProvenanceBadge provenance="manual" withHint={false} />
                  <span className="numeric">{Math.round(current.value)}</span>
                  <span>supersedes {current.supersedes}</span>
                  <span>{formatRelative(current.at)}</span>
                </span>
              </div>
            ))}
          </div>
        </Panel>
      )}

      <Panel>
        <PanelHeader title="All rated features" subtitle="Everything currently stored for this analysis." dense />
        <div className="grid grid-cols-1 gap-x-6 gap-y-1 p-3 sm:grid-cols-2">
          {rated.length === 0 && <p className="text-sm text-faint">Nothing rated yet.</p>}
          {rated
            .slice()
            .sort((a, b) => a.featureId.localeCompare(b.featureId))
            .map((rating) => (
              <div
                key={rating.featureId}
                className="flex items-center justify-between border-b border-line/50 py-1 text-sm"
              >
                <span className="truncate text-muted">
                  {FEATURES.find((f) => f.id === rating.featureId)?.label ?? rating.featureId}
                </span>
                <span className="flex items-center gap-1.5">
                  <Badge tone={rating.source === "ai" ? "ai" : "manual"}>{rating.source}</Badge>
                  <span className="numeric text-ink">{Math.round(rating.value)}</span>
                </span>
              </div>
            ))}
        </div>
      </Panel>

      <div className="text-xs leading-relaxed text-faint">
        Feature ratings are observational and partly subjective; two trained observers frequently disagree by 10–20
        points on skin or under-eye ratings. They are excluded from geometric measurements and only affect the features
        pillar of the score.
      </div>
    </Page>
  );
};

export default function FeaturesPage() {
  const params = useParams<{ id: string }>();
  return (
    <AnalysisGuard id={params.id}>
      <FeaturesContent id={params.id} />
    </AnalysisGuard>
  );
}
