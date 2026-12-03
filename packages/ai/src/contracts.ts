/**
 * Request shapes shared by the browser (apps/web) and the API (apps/api).
 */

/** One metric as sent to `/api/ai/interpret`. */
export interface MetricPromptPayload {
  metricId: string;
  label: string;
  group?: string;
  view?: string;
  value: number | null;
  formatted: string;
  unit: string;
  score: number | null;
  reliability: number;
  evidence?: string;
  reference?: {
    kind: string;
    min?: number;
    max?: number;
    target?: number;
    evidence?: string;
    source?: string;
    note?: string;
  };
  deviation?: { signed: number; relative: number; direction: string };
  provenance?: string;
  sources?: string[];
  interpretation?: { low?: string; typical?: string; high?: string };
  profileName?: string;
  scaleLabel?: string;
  targetPresentation?: string | null;
}
