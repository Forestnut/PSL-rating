/** Pure helpers for photographs stored in the cloud: file names, usage and clean-up choices. */

/** Free Supabase plan: 1 GB of files. FaceLab keeps each person well below it with a photo limit. */
export const PHOTO_LIMIT = 60;
export const COMPARISON_LIMIT = 5000;

/** `<uid>/<id>.jpg` → `<uid>/<id>.thumb.jpg`. Photographs added before thumbnails existed have none. */
export const thumbPathOf = (storagePath: string): string => storagePath.replace(/\.[a-z0-9]+$/i, ".thumb.jpg");

/** Every file that belongs to one photograph (the picture and its preview). */
export const filesOfPhoto = (storagePath: string): string[] => [storagePath, thumbPathOf(storagePath)];

export interface PhotoUsage {
  count: number;
  limit: number;
  bytes: number;
}

export const formatBytes = (bytes: number): string =>
  bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} kB`;

export const describeUsage = ({ count, limit, bytes }: PhotoUsage): string =>
  `You use ${count} of ${limit} photographs · about ${bytes > 0 ? formatBytes(bytes) : "0 MB"}`;

/** Photographs older than `days` days at time `now` (ISO timestamps from the database). */
export const olderThan = <T extends { created_at: string }>(rows: T[], days: number, now: number): T[] => {
  const cutoff = now - days * 24 * 60 * 60 * 1000;
  return rows.filter((row) => Date.parse(row.created_at) < cutoff);
};
