"use client";

/**
 * Photographs of an analysis that already exists.
 *
 * Adding a missing view used to mean creating a second analysis, so the two could never be measured
 * together. The actions for one view live on its card: add, replace, remove — in place, without
 * creating anything new.
 *
 * What a change takes with it is the point. Landmarks and the measurements built on them describe one
 * photograph's face; a new photograph is a different face, so they cannot be carried over. The dialog
 * counts what will go before it goes, and the undo afterwards puts it back from storage rather than
 * rebuilding it from a record that no longer matches.
 */
import React from "react";
import { AlertTriangle, Camera, ImagePlus, Loader2, Trash2, Undo2 } from "lucide-react";
import { Button, IconButton } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Surfaces";
import { Modal } from "@/components/ui/Overlay";
import { useAnalysisStore, type ImageChangeResult } from "@/store/analysis";
import { useActiveAnalysis } from "@/hooks/useAnalysisData";
import { toast } from "@/store/ui";
import { decodeFile, pixelStats, prepareStorageBlob } from "@/lib/image";
import { primeImageUrl, getImageUrl } from "@/lib/imageCache";
import { composeQuality } from "@facelab/domain/analysis/quality";
import { imageChangeImpact, impactSummary, viewLabel } from "@/lib/imageChange";
import { putImage, deleteImage } from "@/lib/persistence";
import { uid } from "@/lib/utils";
import type { ViewType } from "@facelab/domain/landmarks/types";
import type { AnalysisImage } from "@facelab/domain/analysis/types";

const label = viewLabel;

/** Reads a file the way the new-analysis screen does, and stores it under a fresh blob id. */
const storeFile = async (
  file: File,
  view: ViewType,
): Promise<{ image: AnalysisImage; quality: ReturnType<typeof composeQuality> }> => {
  const decoded = await decodeFile(file);
  const stats = pixelStats(decoded.bitmap);
  const quality = composeQuality({ stats, set: null, imageWidth: decoded.width, imageHeight: decoded.height });
  const stored = await prepareStorageBlob(decoded);
  const blobId = uid("img");
  await putImage({
    id: blobId,
    blob: stored.blob,
    mimeType: stored.blob.type || "image/jpeg",
    width: stored.width,
    height: stored.height,
    createdAt: Date.now(),
    fileName: decoded.fileName,
    originalBytes: decoded.sizeBytes,
  });
  // The upload's own object URL is already on screen; keeping it avoids a re-read of the blob.
  primeImageUrl(blobId, decoded.objectUrl);
  const image: AnalysisImage = {
    id: uid("im"),
    blobId,
    role: view,
    width: stored.width,
    height: stored.height,
    fileName: decoded.fileName,
    mimeType: stored.blob.type || "image/jpeg",
    sizeBytes: stored.blob.size,
    addedAt: Date.now(),
    transform: { rotation: 0 },
    quality,
  };
  return { image, quality };
};

type Pending =
  { analysisId: string; view: ViewType; file: File } | { analysisId: string; view: ViewType; remove: true };

const consequence = (counts: { landmarks: number; measurements: number; interpretations: number }): string =>
  impactSummary({ landmarks: counts.landmarks, dropped: counts.measurements, interpretations: counts.interpretations });

export const ImageActions = ({ view }: { view: ViewType }) => {
  const analysis = useActiveAnalysis();
  const setImage = useAnalysisStore((s) => s.setImage);
  const removeImage = useAnalysisStore((s) => s.removeImage);
  const undoImageChange = useAnalysisStore((s) => s.undoImageChange);
  const lastChange = useAnalysisStore((s) => s.lastImageChange);
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const [pending, setPending] = React.useState<Pending | null>(null);
  const [busy, setBusy] = React.useState(false);

  if (!analysis) return null;
  const image = analysis.images.find((candidate) => candidate.role === view);
  const undoRecord =
    lastChange && lastChange.analysisId === analysis.id && lastChange.view === view ? lastChange : null;

  const run = async (change: Pending) => {
    setPending(null);
    setBusy(true);
    let createdBlobId: string | null = null;
    try {
      let result: ImageChangeResult;
      if ("remove" in change) {
        result = await removeImage(change.view, { analysisId: change.analysisId });
      } else {
        const { image: stored, quality } = await storeFile(change.file, change.view);
        createdBlobId = stored.blobId;
        result = await setImage({ view: change.view, image: stored, quality, analysisId: change.analysisId });
      }
      if (!result.report) {
        if (createdBlobId) await deleteImage(createdBlobId).catch(() => undefined);
        toast.error("Nothing was changed", result.message ?? undefined);
      } else if (result.ok) {
        toast.success(
          result.report.replacedImage
            ? `${label(change.view)} photograph changed`
            : `${label(change.view)} photograph added`,
          result.report.removedLandmarkPoints > 0
            ? "Landmarks written on the earlier photograph were cleared. Use Undo to bring them back."
            : undefined,
        );
      } else if (result.reason === "conflict") {
        toast.warn(
          "Changed here, not stored yet",
          "Another tab changed this analysis. Settle the notice at the top; nothing here was lost.",
        );
      } else {
        toast.error(
          "Could not save the change",
          result.message ?? "Storage refused the write. The change is in this tab and will be retried.",
        );
      }
    } catch (error) {
      if (createdBlobId) await deleteImage(createdBlobId).catch(() => undefined);
      toast.error(
        "Could not read that file",
        error instanceof Error ? error.message : "The image could not be decoded.",
      );
    } finally {
      setBusy(false);
    }
  };

  const undo = async () => {
    const targetAnalysisId = analysis.id;
    setBusy(true);
    try {
      const result = await undoImageChange(targetAnalysisId);
      if (!result.report) toast.error("Nothing to undo", result.message ?? undefined);
      else if (result.ok) toast.success("Undone", "The photograph and everything measured on it are back.");
      else if (result.reason === "conflict")
        toast.warn("Restored here, not stored yet", "Another tab changed this analysis.");
      else toast.error("Could not save the undo", result.message ?? undefined);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        className="hidden"
        aria-label={`Choose a ${label(view)} photograph`}
        data-testid={`image-input-${view}`}
        onChange={(event) => {
          const file = event.target.files?.[0];
          // A file input that keeps its value cannot be used to pick the same file twice.
          event.target.value = "";
          if (!file) return;
          if (!file.type.startsWith("image/")) {
            toast.warn("That is not an image", "JPEG, PNG, WebP, and anything else this browser decodes.");
            return;
          }
          setPending({ analysisId: analysis.id, view, file });
        }}
      />

      {image ? (
        <div className="flex gap-1">
          <Button
            size="xs"
            variant="ghost"
            disabled={busy}
            onClick={() => inputRef.current?.click()}
            leadingIcon={busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Camera className="h-3 w-3" />}
          >
            Replace
          </Button>
          <IconButton
            label={`Remove the ${label(view)}`}
            size="xs"
            disabled={busy}
            onClick={() => setPending({ analysisId: analysis.id, view, remove: true })}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </IconButton>
        </div>
      ) : (
        <Button
          size="xs"
          variant="secondary"
          disabled={busy}
          onClick={() => inputRef.current?.click()}
          leadingIcon={busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <ImagePlus className="h-3 w-3" />}
        >
          Add photo
        </Button>
      )}

      {undoRecord && (
        <Callout tone="accent" icon={<Undo2 className="h-4 w-4" />} className="mt-1 py-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              {undoRecord.label}. The earlier photograph is still in this browser, so the undo restores it with its
              landmarks and measurements.
            </span>
            <Button
              size="xs"
              variant="secondary"
              disabled={busy}
              onClick={undo}
              leadingIcon={<Undo2 className="h-3 w-3" />}
            >
              Undo
            </Button>
          </div>
        </Callout>
      )}

      <ConfirmChange
        pending={pending}
        existingFileName={image?.fileName}
        existingBlobId={image?.blobId}
        onCancel={() => setPending(null)}
        onConfirm={run}
      />
    </>
  );
};

/**
 * The dialog that says what will be lost, read from the analysis as it is when the dialog opens.
 *
 * A replacement or a removal deletes measurements, and deleting a measurement is never something a
 * person should discover afterwards.
 */
const ConfirmChange = ({
  pending,
  existingFileName,
  existingBlobId,
  onCancel,
  onConfirm,
}: {
  pending: Pending | null;
  existingFileName?: string;
  existingBlobId?: string;
  onCancel: () => void;
  onConfirm: (change: Pending) => void;
}) => {
  const analysis = useActiveAnalysis();
  const [counts, setCounts] = React.useState<{
    landmarks: number;
    measurements: number;
    interpretations: number;
  } | null>(null);
  const [thumbnail, setThumbnail] = React.useState<string | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    setCounts(null);
    setThumbnail(null);
    if (!pending || !analysis) return;
    // The same rule the store will act on — not a second opinion about what belongs to the view.
    const impact = imageChangeImpact(analysis, pending.view);
    setCounts({
      landmarks: impact.landmarks,
      measurements: impact.droppedMeasurements.length,
      interpretations: impact.interpretations,
    });
    if (existingBlobId) {
      void getImageUrl(existingBlobId).then((url) => {
        if (!cancelled) setThumbnail(url);
      });
    }
    return () => {
      cancelled = true;
    };
  }, [pending, analysis, existingBlobId]);

  if (!pending) return null;
  const removing = "remove" in pending;
  const lost = counts ? consequence(counts) : "";

  return (
    <Modal
      open
      onClose={onCancel}
      size="sm"
      title={
        removing
          ? `Remove the ${label(pending.view)}?`
          : existingBlobId
            ? `Replace the ${label(pending.view)}?`
            : `Add a ${label(pending.view)}?`
      }
      description={
        removing
          ? "The analysis stays. Everything measured on this photograph goes with it."
          : existingBlobId
            ? `“${"file" in pending ? pending.file.name : "The new photograph"}” takes its place. Everything measured on the earlier one goes with it.`
            : "Nothing is measured on this view yet, so nothing is lost. New photographs start without landmarks: run detection or place them in the editor."
      }
      footer={
        <>
          <Button size="sm" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            size="sm"
            variant={removing ? "danger" : "primary"}
            disabled={!counts}
            onClick={() => onConfirm(pending)}
            data-testid="confirm-image-change"
          >
            {removing ? "Remove photograph" : existingBlobId ? "Replace photograph" : "Add photograph"}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {thumbnail && (
          <div className="flex items-center gap-3 rounded-lg border border-line bg-raised/40 p-2">
            <img src={thumbnail} alt="" className="h-12 w-12 rounded object-cover" />
            <span className="text-xs text-muted">{existingFileName ?? "Current photograph"}</span>
          </div>
        )}
        {lost ? (
          <div className="flex gap-2 rounded-lg border border-warn/40 bg-warn/10 p-3">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" />
            <div className="space-y-1 text-sm leading-relaxed text-ink">
              <p>{lost} will be deleted, because it was measured on the earlier photograph.</p>
              <p className="text-muted">
                A landmark left on a different face would silently move every metric that uses it, so none are carried
                over. The undo offered afterwards restores them from storage.
              </p>
            </div>
          </div>
        ) : counts ? (
          <p className="text-sm leading-relaxed text-muted">Nothing is measured on this view, so nothing is lost.</p>
        ) : (
          <p className="flex items-center gap-2 text-sm text-faint">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Checking what this affects…
          </p>
        )}
      </div>
    </Modal>
  );
};
