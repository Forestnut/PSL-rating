/** Browser image pipeline: decode, downscale, analyse, encode. Never uploads anything. */
import { analysePixels, type PixelStats } from "@facelab/domain/analysis/quality";
import { fitEdge, normaliseTurns, orientedSize } from "@/lib/crop";

export interface DecodedImage {
  bitmap: ImageBitmap;
  width: number;
  height: number;
  objectUrl: string;
  fileName?: string;
  mimeType: string;
  sizeBytes: number;
}

const MAX_STORAGE_EDGE = 1800;

export const decodeFile = async (file: File): Promise<DecodedImage> => {
  if (!file.type.startsWith("image/")) throw new Error(`${file.name} is not an image`);
  const bitmap = await createImageBitmap(file);
  return {
    bitmap,
    width: bitmap.width,
    height: bitmap.height,
    objectUrl: URL.createObjectURL(file),
    fileName: file.name,
    mimeType: file.type,
    sizeBytes: file.size,
  };
};

export const decodeBlob = async (blob: Blob): Promise<ImageBitmap> => createImageBitmap(blob);

export const fitDimensions = (width: number, height: number, maxEdge: number) => {
  if (Math.max(width, height) <= maxEdge) return { width, height };
  const scale = maxEdge / Math.max(width, height);
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
};

export const drawToCanvas = (source: CanvasImageSource, width: number, height: number): HTMLCanvasElement => {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context is unavailable");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 0, 0, width, height);
  return canvas;
};

export const canvasToBlob = (canvas: HTMLCanvasElement, type = "image/jpeg", quality = 0.9): Promise<Blob> =>
  new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Failed to encode image"))), type, quality);
  });

/** Downscale for storage. Keeps detail while bounding IndexedDB usage. */
export const prepareStorageBlob = async (
  decoded: DecodedImage,
): Promise<{ blob: Blob; width: number; height: number }> => {
  const { width, height } = fitDimensions(decoded.width, decoded.height, MAX_STORAGE_EDGE);
  if (width === decoded.width && height === decoded.height && decoded.sizeBytes < 1_200_000) {
    const blob = await fetch(decoded.objectUrl).then((r) => r.blob());
    return { blob, width, height };
  }
  const canvas = drawToCanvas(decoded.bitmap, width, height);
  const blob = await canvasToBlob(canvas, "image/jpeg", 0.92);
  return { blob, width, height };
};

/** Longest edge and JPEG quality of what is sent to the cloud (docs/saving-limits.md). */
export const UPLOAD_FULL_EDGE = 1280;
export const UPLOAD_FULL_QUALITY = 0.8;
export const UPLOAD_THUMB_EDGE = 480;
export const UPLOAD_THUMB_QUALITY = 0.7;

export interface UploadBlobs {
  full: Blob;
  thumb: Blob;
  width: number;
  height: number;
}

/**
 * The two files a cloud photograph is stored as: the picture for voting (1280 px, about 120–200 kB)
 * and a small preview for lists and rankings (480 px, about 25 kB). Always re-encoded as JPEG, so
 * metadata such as GPS position is dropped as well.
 */
export const prepareUploadBlobs = async (decoded: DecodedImage): Promise<UploadBlobs> => {
  const full = fitDimensions(decoded.width, decoded.height, UPLOAD_FULL_EDGE);
  const small = fitDimensions(decoded.width, decoded.height, UPLOAD_THUMB_EDGE);
  const fullBlob = await canvasToBlob(
    drawToCanvas(decoded.bitmap, full.width, full.height),
    "image/jpeg",
    UPLOAD_FULL_QUALITY,
  );
  const thumbBlob = await canvasToBlob(
    drawToCanvas(decoded.bitmap, small.width, small.height),
    "image/jpeg",
    UPLOAD_THUMB_QUALITY,
  );
  return { full: fullBlob, thumb: thumbBlob, width: full.width, height: full.height };
};

/** Pixel statistics on a small copy. */
export const pixelStats = (bitmap: ImageBitmap, maxEdge = 256): PixelStats => {
  const { width, height } = fitDimensions(bitmap.width, bitmap.height, maxEdge);
  const canvas = drawToCanvas(bitmap, width, height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context is unavailable");
  const data = ctx.getImageData(0, 0, width, height).data;
  return analysePixels(data, width, height);
};

export interface EncodedImage {
  /** Base64 payload without the data-URL prefix, ready for vision APIs. */
  data: string;
  mimeType: string;
  width: number;
  height: number;
}

/**
 * Encode an image for a vision model, bounded so a request stays within typical token budgets.
 * The caller must have explicit consent before using this.
 */
export const encodeForVision = async (bitmap: ImageBitmap, maxEdge = 1024, quality = 0.8): Promise<EncodedImage> => {
  const { width, height } = fitDimensions(bitmap.width, bitmap.height, maxEdge);
  const canvas = drawToCanvas(bitmap, width, height);
  const blob = await canvasToBlob(canvas, "image/jpeg", quality);
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
  return { data: dataUrl.slice(dataUrl.indexOf(",") + 1), mimeType: "image/jpeg", width, height };
};

/**
 * Crop a normalised region (0–1) out of an image, used to give vision models a tight view of a
 * feature area instead of the whole photograph.
 */
export const cropRegion = async (
  bitmap: ImageBitmap,
  region: { x: number; y: number; width: number; height: number },
  maxEdge = 768,
): Promise<EncodedImage> => {
  const sx = Math.max(0, Math.round(region.x * bitmap.width));
  const sy = Math.max(0, Math.round(region.y * bitmap.height));
  const sw = Math.max(1, Math.round(region.width * bitmap.width));
  const sh = Math.max(1, Math.round(region.height * bitmap.height));
  const { width, height } = fitDimensions(sw, sh, maxEdge);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context is unavailable");
  ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, width, height);
  const blob = await canvasToBlob(canvas, "image/jpeg", 0.85);
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
  return { data: dataUrl.slice(dataUrl.indexOf(",") + 1), mimeType: "image/jpeg", width, height };
};

/** Normalised bounding box of placed landmarks, padded, for region crops. */
export const landmarkBounds = (
  points: { x: number; y: number }[],
  imageWidth: number,
  imageHeight: number,
  padding = 0.08,
): { x: number; y: number; width: number; height: number } | null => {
  if (points.length < 2) return null;
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const minX = Math.min(...xs) / imageWidth;
  const maxX = Math.max(...xs) / imageWidth;
  const minY = Math.min(...ys) / imageHeight;
  const maxY = Math.max(...ys) / imageHeight;
  return {
    x: Math.max(0, minX - padding),
    y: Math.max(0, minY - padding),
    width: Math.min(1, maxX + padding) - Math.max(0, minX - padding),
    height: Math.min(1, maxY + padding) - Math.max(0, minY - padding),
  };
};

/** Turns an encoded blob (for example a crop) back into a staged photograph. */
export const decodeBlobImage = async (blob: Blob, fileName?: string): Promise<DecodedImage> => {
  const bitmap = await createImageBitmap(blob);
  return {
    bitmap,
    width: bitmap.width,
    height: bitmap.height,
    objectUrl: URL.createObjectURL(blob),
    fileName,
    mimeType: blob.type || "image/jpeg",
    sizeBytes: blob.size,
  };
};

export interface PhotoEdit {
  /** Clockwise 90° turns. */
  quarterTurns: number;
  /** Straightening in degrees, applied after the quarter turns. */
  angleDeg: number;
  /** Crop in pixels of the turned photograph; null keeps all of it. */
  crop: { x: number; y: number; width: number; height: number } | null;
}

/**
 * Draws the photograph with its turns, straightening and crop. The crop is expected to lie inside the
 * rotated image (`inscribedBounds`), so no empty corner is visible. `maxEdge` bounds the output.
 */
export const renderEdited = (bitmap: ImageBitmap, edit: PhotoEdit, maxEdge = MAX_STORAGE_EDGE): HTMLCanvasElement => {
  const turns = normaliseTurns(edit.quarterTurns);
  const oriented = orientedSize(bitmap.width, bitmap.height, turns);
  const crop = edit.crop ?? { x: 0, y: 0, width: oriented.width, height: oriented.height };
  const { width, height, scale } = fitEdge(crop.width, crop.height, maxEdge);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context is unavailable");
  ctx.imageSmoothingQuality = "high";
  ctx.scale(scale, scale);
  ctx.translate(-crop.x, -crop.y);
  ctx.translate(oriented.width / 2, oriented.height / 2);
  ctx.rotate((edit.angleDeg * Math.PI) / 180);
  ctx.rotate((turns * Math.PI) / 2);
  ctx.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);
  return canvas;
};
