import * as React from "react";
import { Link, useParams } from "react-router";
import { ArrowUpRight, Check, Copy, Download, ShieldCheck } from "lucide-react";
import { AdvancedSection } from "@/components/analysis/AdvancedSection";
import { AnalysisGuard } from "@/components/analysis/AnalysisGuard";
import { Page } from "@/components/layout/Page";
import { InteractiveResultCard } from "@/components/share/InteractiveResultCard";
import { Button } from "@/components/ui/Button";
import { Field, Input, SegmentedControl, Switch, type SegmentOption } from "@/components/ui/Controls";
import { Glass } from "@/components/ui/Glass";
import { Callout } from "@/components/ui/Surfaces";
import { useActiveAnalysis, useAnalysisComputation } from "@/hooks/useAnalysisData";
import { copyText } from "@/lib/clipboard";
import { downloadBlob, downloadText } from "@/lib/export";
import { faceCutoutClipPath, renderFaceCutoutDataUrl } from "@/lib/faceCutout";
import { getImageUrl } from "@/lib/imageCache";
import { shareCardPng, shareCardSvg } from "@/lib/shareCard";
import { buildShareUrl, scoreReportToSharePayload, type ShareCardTheme } from "@/lib/shareLink";
import { toast } from "@/store/ui";

const THEME_OPTIONS: readonly SegmentOption<ShareCardTheme>[] = [
  { value: "glass", label: "Glass" },
  { value: "obsidian", label: "Obsidian" },
  { value: "cobalt", label: "Cobalt" },
  { value: "emerald", label: "Emerald" },
];

const slug = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "facelab";

const ShareCardContent = () => {
  const analysis = useActiveAnalysis();
  const computation = useAnalysisComputation();
  const [theme, setTheme] = React.useState<ShareCardTheme>("glass");
  const [withName, setWithName] = React.useState(false);
  const [showLocalPhoto, setShowLocalPhoto] = React.useState(false);
  const [isolateFace, setIsolateFace] = React.useState(false);
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [copied, setCopied] = React.useState(false);
  const [manualCopyUrl, setManualCopyUrl] = React.useState<string | null>(null);
  const [localPhotoUrl, setLocalPhotoUrl] = React.useState<string | null>(null);
  const [cutoutDataUrl, setCutoutDataUrl] = React.useState<string | null>(null);

  const previewImage = React.useMemo(() => {
    if (!analysis || analysis.images.length === 0) return null;
    return analysis.images.find((img) => img.role === "front") ?? analysis.images[0] ?? null;
  }, [analysis]);

  const previewLandmarkSet = React.useMemo(() => {
    if (!analysis || !previewImage) return null;
    return analysis.landmarkSets[previewImage.role] ?? analysis.landmarkSets.front ?? null;
  }, [analysis, previewImage]);

  const cutoutClipPath = React.useMemo(() => {
    if (!previewImage || !previewLandmarkSet) return null;
    return faceCutoutClipPath(previewLandmarkSet, {
      width: previewImage.width,
      height: previewImage.height,
      rotationDeg: previewImage.transform.rotation,
    });
  }, [previewImage, previewLandmarkSet]);

  React.useEffect(() => {
    let cancelled = false;
    if (!showLocalPhoto || !previewImage?.blobId) {
      setLocalPhotoUrl(null);
      return;
    }
    void getImageUrl(previewImage.blobId).then((url) => {
      if (!cancelled) setLocalPhotoUrl(url);
    });
    return () => {
      cancelled = true;
    };
  }, [showLocalPhoto, previewImage?.blobId]);

  React.useEffect(() => {
    let cancelled = false;
    if (!showLocalPhoto || !isolateFace || !localPhotoUrl || !previewLandmarkSet || !previewImage) {
      setCutoutDataUrl(null);
      return;
    }
    void renderFaceCutoutDataUrl(localPhotoUrl, previewLandmarkSet, {
      width: previewImage.width,
      height: previewImage.height,
      size: 192,
      featherPx: 3,
    }).then((url) => {
      if (!cancelled) setCutoutDataUrl(url);
    });
    return () => {
      cancelled = true;
    };
  }, [showLocalPhoto, isolateFace, localPhotoUrl, previewLandmarkSet, previewImage]);

  const payload = React.useMemo(() => {
    if (!computation || !analysis) return null;
    const trimmedNote = note.trim();
    return scoreReportToSharePayload(computation.scores, {
      theme,
      name: withName ? analysis.name : undefined,
      note: trimmedNote ? trimmedNote : undefined,
      createdAt: analysis.updatedAt ?? computation.scores.generatedAt,
    });
  }, [computation, analysis, theme, withName, note]);

  const sharePath = React.useMemo(() => (payload ? buildShareUrl(payload, "") : "/share"), [payload]);
  const shareFullUrl = React.useMemo(() => {
    if (!payload) return "";
    const origin = typeof window !== "undefined" && window.location?.origin ? window.location.origin : "";
    return buildShareUrl(payload, origin);
  }, [payload]);

  React.useEffect(() => {
    setCopied(false);
    setManualCopyUrl(null);
  }, [shareFullUrl]);

  const svg = React.useMemo(
    () => (computation ? shareCardSvg(computation.scores, withName && analysis ? { name: analysis.name } : {}) : ""),
    [computation, analysis, withName],
  );
  const staticPreview = React.useMemo(() => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`, [svg]);

  if (!analysis || !computation || !payload) return null;
  const base = `facelab-${withName ? slug(analysis.name) : "score"}`;

  const copyInteractiveLink = async () => {
    const result = await copyText(shareFullUrl);
    if (result.ok) {
      setCopied(true);
      setManualCopyUrl(null);
      toast.success("Interactive link copied", "Zero photos included — only numbers and labels.");
      return;
    }
    setManualCopyUrl(shareFullUrl);
    toast.warn("Clipboard access blocked", result.error ?? "Select and copy the link manually below.");
  };

  const png = async () => {
    setBusy(true);
    try {
      downloadBlob(await shareCardPng(svg, 2), `${base}.png`);
    } catch (error) {
      toast.error("Could not make the PNG", error instanceof Error ? error.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page width="form">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Share card</h1>
        <p className="mt-1 max-w-[62ch] text-[15px] leading-relaxed text-muted">
          Customize an interactive 3D result card or download a static image. Exported files and interactive links hold
          numbers and labels only — your photographs stay strictly on this device.
        </p>
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,360px)_minmax(0,1fr)]">
        <Glass refract className="min-w-0 space-y-5 p-4 sm:p-5">
          <div className="space-y-1.5">
            <div className="micro-label">Card theme</div>
            <SegmentedControl value={theme} options={THEME_OPTIONS} onChange={setTheme} fullWidth wrap />
          </div>

          <Switch
            checked={withName}
            onChange={setWithName}
            label="Include analysis name"
            description="Off by default so the card stays anonymous."
          />

          <Switch
            checked={showLocalPhoto}
            onChange={setShowLocalPhoto}
            disabled={!previewImage}
            label="Show local photo thumbnail on interactive preview"
            description={
              previewImage
                ? "Device-only visual preview. PNG, SVG, and interactive links remain 100% photo-free."
                : "Add a photo to this analysis to preview a local thumbnail."
            }
          />

          {showLocalPhoto && cutoutClipPath && (
            <Switch
              checked={isolateFace}
              onChange={setIsolateFace}
              label="Isolate face background"
              description="Cuts out the background locally around your face oval for the preview only."
            />
          )}

          <Field
            label="Optional caption / note"
            hint={`${note.length}/80 characters · encoded in interactive links only.`}
          >
            <Input
              value={note}
              maxLength={80}
              onChange={(event) => setNote(event.target.value.slice(0, 80))}
              placeholder="8 weeks consistency progress"
            />
          </Field>

          <div className="space-y-2 border-t border-line pt-4">
            <div className="micro-label">Interactive share link</div>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="primary"
                leadingIcon={copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                onClick={() => void copyInteractiveLink()}
              >
                {copied ? "Copied interactive link" : "Copy interactive link"}
              </Button>
              <Link to={sharePath}>
                <Button variant="secondary" trailingIcon={<ArrowUpRight className="h-4 w-4" />}>
                  Preview link
                </Button>
              </Link>
            </div>
            {manualCopyUrl && (
              <div className="space-y-1.5 pt-1" data-testid="share-manual-copy">
                <Field label="Manual copy link" hint="Select and copy this link manually.">
                  <Input readOnly value={manualCopyUrl} onFocus={(event) => event.currentTarget.select()} />
                </Field>
              </div>
            )}
          </div>

          <div className="space-y-2 border-t border-line pt-4">
            <div className="micro-label">Static file export</div>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                leadingIcon={<Download className="h-4 w-4" />}
                onClick={() => void png()}
                disabled={busy}
              >
                Download PNG
              </Button>
              <Button variant="secondary" onClick={() => downloadText(svg, `${base}.svg`, "image/svg+xml")}>
                SVG
              </Button>
            </div>
          </div>

          <Callout tone="neutral" icon={<ShieldCheck className="h-4 w-4" />}>
            Zero photos leave your browser. Interactive links encode only scores and labels in the URL fragment, and
            static PNG/SVG files contain vector numbers only.
          </Callout>
        </Glass>

        <div className="min-w-0 space-y-4">
          <Glass className="flex flex-col items-center justify-center p-5 sm:p-8" data-testid="share-card-preview">
            <InteractiveResultCard
              payload={payload}
              photoUrl={showLocalPhoto ? (isolateFace && cutoutDataUrl ? cutoutDataUrl : localPhotoUrl) : null}
              cutoutClipPath={showLocalPhoto && isolateFace && !cutoutDataUrl ? cutoutClipPath : null}
            />
          </Glass>

          <AdvancedSection
            title="Static PNG/SVG export preview"
            hint="Exact raster & vector layout without any photo"
            testId="static-share-card-preview"
          >
            <div className="mx-auto max-w-[360px] overflow-hidden rounded-xl border border-line">
              <img src={staticPreview} alt="Preview of the static share card" className="block w-full" />
            </div>
          </AdvancedSection>
        </div>
      </div>
    </Page>
  );
};

export default function ShareCardPage() {
  const params = useParams() as { id: string };
  return (
    <AnalysisGuard id={params.id}>
      <ShareCardContent />
    </AnalysisGuard>
  );
}
