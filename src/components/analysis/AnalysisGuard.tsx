"use client";

import * as React from "react";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { useAnalysisStore } from "@/store/analysis";
import { Skeleton, EmptyState } from "@/components/ui/Surfaces";
import { Button } from "@/components/ui/Button";

/**
 * Loads the analysis addressed by the route and blocks rendering until it is in the store, so no
 * page ever computes metrics against a stale or unrelated active analysis.
 */
export const AnalysisGuard = ({ id, children }: { id: string; children: React.ReactNode }) => {
  const hydrated = useAnalysisStore((s) => s.hydrated);
  const openAnalysis = useAnalysisStore((s) => s.openAnalysis);
  const activeId = useAnalysisStore((s) => s.active?.id ?? null);
  const error = useAnalysisStore((s) => s.error);
  const [attempted, setAttempted] = React.useState(false);

  React.useEffect(() => {
    if (!hydrated) return;
    if (activeId === id) {
      setAttempted(true);
      return;
    }
    let cancelled = false;
    void openAnalysis(id).then(() => {
      if (!cancelled) setAttempted(true);
    });
    return () => {
      cancelled = true;
    };
  }, [hydrated, id, activeId, openAnalysis]);

  if (activeId === id) return <>{children}</>;

  if (!hydrated || (!attempted && !error)) {
    return (
      <div className="mx-auto max-w-[1180px] space-y-4 p-6">
        <Skeleton className="h-7 w-72" />
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <Skeleton className="h-44" />
          <Skeleton className="h-44" />
          <Skeleton className="h-44" />
        </div>
        <Skeleton className="h-64" />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-xl p-6" data-testid="analysis-unavailable">
      <EmptyState
        icon={<AlertTriangle className="h-4 w-4" />}
        title="Analysis not found"
        description={
          error ??
          "This analysis is not in local storage. It may have been deleted, or it belongs to another browser profile."
        }
        action={
          <div className="flex gap-2">
            <Link href="/">
              <Button size="sm" variant="secondary">
                Back to dashboard
              </Button>
            </Link>
            <Link href="/new">
              <Button size="sm" variant="primary">
                Create an analysis
              </Button>
            </Link>
          </div>
        }
      />
    </div>
  );
};
