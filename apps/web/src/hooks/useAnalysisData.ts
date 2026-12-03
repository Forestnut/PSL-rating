"use client";

import { useEffect, useMemo, useState } from "react";
import { computeAnalysis, type AnalysisComputation } from "@facelab/domain/analysis/compute";
import { useAnalysisStore } from "@/store/analysis";
import { getImageUrl } from "@/lib/imageCache";
import type { Analysis } from "@facelab/domain/analysis/types";
import type { MetricResult } from "@facelab/domain/metrics/types";

export const useAnalysisComputation = (): AnalysisComputation | null => {
  const active = useAnalysisStore((s) => s.active);
  return useMemo(() => (active ? computeAnalysis(active) : null), [active]);
};

export const useActiveAnalysis = (): Analysis | null => useAnalysisStore((s) => s.active);

export const useImageUrl = (blobId: string | undefined): string | null => {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    if (!blobId) {
      setUrl(null);
      return;
    }
    void getImageUrl(blobId).then((next) => {
      if (!cancelled) setUrl(next);
    });
    return () => {
      cancelled = true;
    };
  }, [blobId]);
  return url;
};

export const findResult = (results: readonly MetricResult[], metricId: string): MetricResult | undefined =>
  results.find((r) => r.metricId === metricId);

export const byCategory = (results: readonly MetricResult[], category: MetricResult["category"]) =>
  results.filter((r) => r.category === category);
