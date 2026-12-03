/**
 * Object-URL cache for stored images.
 *
 * Photos are read from IndexedDB as Blobs and exposed only through short-lived object URLs.
 * Caching prevents a new URL (and a blob re-read) on every render while keeping the browser's
 * URL registry bounded.
 */
import { getImage } from "./persistence";

const urls = new Map<string, string>();
const pending = new Map<string, Promise<string | null>>();

export const getImageUrl = async (blobId: string): Promise<string | null> => {
  const cached = urls.get(blobId);
  if (cached) return cached;
  const inflight = pending.get(blobId);
  if (inflight) return inflight;
  const promise = (async () => {
    try {
      const record = await getImage(blobId);
      if (!record) return null;
      const url = URL.createObjectURL(record.blob);
      urls.set(blobId, url);
      return url;
    } catch {
      return null;
    } finally {
      pending.delete(blobId);
    }
  })();
  pending.set(blobId, promise);
  return promise;
};

/** Register a URL created elsewhere (e.g. immediately after upload, before persistence completes). */
export const primeImageUrl = (blobId: string, url: string) => {
  const existing = urls.get(blobId);
  if (existing && existing !== url) URL.revokeObjectURL(existing);
  urls.set(blobId, url);
};

export const releaseImageUrl = (blobId: string) => {
  const url = urls.get(blobId);
  if (url) {
    URL.revokeObjectURL(url);
    urls.delete(blobId);
  }
};

export const releaseAll = () => {
  for (const url of urls.values()) URL.revokeObjectURL(url);
  urls.clear();
};
