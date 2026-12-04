/** Stored photograph blobs: copying them for a duplicate and cleaning up what an undo set aside. */
import { deleteImage, getImage, loadAnalysis, putImage } from "../lib/persistence";
import type { Analysis, AnalysisImage } from "@facelab/domain/analysis/types";
import { uid } from "../lib/utils";

/**
 * Copies the blobs an analysis references and rewrites `blobId`s.
 *
 * Analyses must never share a stored blob: deleting one analysis cascades to its images, so a shared
 * blob would silently destroy another analysis's photograph. Copying costs only a blob read/write,
 * and a blob whose record is already missing is left untouched rather than fabricated.
 */
export const cloneImages = async (analysis: Analysis): Promise<AnalysisImage[]> => {
  const images: AnalysisImage[] = [];
  /** Blobs written here that nothing has pointed at yet, so a failure can take them back. */
  const written: string[] = [];
  try {
    for (const image of analysis.images) {
      const source = await getImage(image.blobId);
      if (!source) {
        images.push(image);
        continue;
      }
      const blobId = uid("img");
      await putImage({ ...source, id: blobId });
      written.push(blobId);
      images.push({ ...image, blobId });
    }
    return images;
  } catch (error) {
    // A copy that could not be completed leaves nothing behind: an unreferenced blob occupies quota
    // and can never be found again from the interface.
    await Promise.all(written.map((blobId) => deleteImage(blobId).catch(() => undefined)));
    throw error;
  }
};

/**
 * Takes back the blobs a copy wrote for itself when the copy cannot be stored: a blob that no record
 * points at can never be reached again from the interface, and it occupies quota for good.
 */
export const discardClones = async (source: Analysis, images: AnalysisImage[]): Promise<void> => {
  const kept = new Set(source.images.map((image) => image.blobId));
  await Promise.all(
    images.filter((image) => !kept.has(image.blobId)).map((image) => deleteImage(image.blobId).catch(() => undefined)),
  );
};

/**
 * Photographs set aside for an undo that this tab is still offering.
 *
 * The record of an undo lives in memory, because it is offered for the change just made and nothing
 * else may depend on it. The photograph it holds, though, is a stored blob, and a page that is
 * reloaded would forget the offer while the blob stayed — occupying quota for good and pointing
 * nowhere. The list below is written to `sessionStorage` (this tab only, no schema change), so the
 * next start can recognise exactly those blobs and take them back. Scoped to the tab because that is
 * how long the offer lasts: a second tab did not make this change and has nothing to undo.
 */
const PENDING_ORPHANS_KEY = "facelab.image-orphans";

const readPendingOrphans = (): { analysisId: string; blobId: string }[] => {
  try {
    const raw = globalThis.sessionStorage?.getItem(PENDING_ORPHANS_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed)
      ? parsed.filter(
          (entry): entry is { analysisId: string; blobId: string } =>
            !!entry && typeof entry.analysisId === "string" && typeof entry.blobId === "string",
        )
      : [];
  } catch {
    return [];
  }
};

const writePendingOrphans = (entries: { analysisId: string; blobId: string }[]): void => {
  try {
    if (entries.length === 0) globalThis.sessionStorage?.removeItem(PENDING_ORPHANS_KEY);
    else globalThis.sessionStorage?.setItem(PENDING_ORPHANS_KEY, JSON.stringify(entries));
  } catch {
    // A browser that refuses session storage only loses the cleanup, not the change.
  }
};

export const rememberOrphan = (analysisId: string, blobId: string | null): void => {
  if (!blobId) return;
  const entries = readPendingOrphans().filter((entry) => entry.blobId !== blobId);
  writePendingOrphans([...entries, { analysisId, blobId }]);
};

export const forgetOrphan = (blobId: string | null): void => {
  if (!blobId) return;
  writePendingOrphans(readPendingOrphans().filter((entry) => entry.blobId !== blobId));
};

/**
 * At start-up: a photograph that was set aside for an undo, in a tab that is gone, and that no
 * stored analysis points at any more, is nothing but occupied quota.
 */
export const discardUntakenUndoBlobs = async (): Promise<void> => {
  const entries = readPendingOrphans();
  if (entries.length === 0) return;
  for (const entry of entries) {
    const analysis = await loadAnalysis(entry.analysisId).catch(() => undefined);
    // A blob a stored analysis still points at is not an orphan, whatever this list believes.
    const referenced = !!analysis?.images.some((image) => image.blobId === entry.blobId);
    if (!referenced) await deleteImage(entry.blobId).catch(() => undefined);
    forgetOrphan(entry.blobId);
  }
};

export const imageRecordExists = async (blobId: string): Promise<boolean> => !!(await getImage(blobId));
