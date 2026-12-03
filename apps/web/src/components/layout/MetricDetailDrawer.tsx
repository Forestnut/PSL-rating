"use client";

import { Sheet } from "@/components/ui/Overlay";
import { MetricDetail } from "@/components/metric/MetricDetail";
import { useUIStore } from "@/store/ui";
import { METRIC_BY_ID } from "@facelab/domain/metrics/registry";

export const MetricDetailDrawer = () => {
  const metricId = useUIStore((s) => s.metricDetailId);
  const view = useUIStore((s) => s.detailView);
  const close = useUIStore((s) => s.closeMetricDetail);
  const def = metricId ? METRIC_BY_ID[metricId] : undefined;

  return (
    <Sheet
      open={!!metricId}
      onClose={close}
      title={def?.label ?? "Metric"}
      subtitle={def ? `${def.group} · ${def.views.join(" / ")} view` : undefined}
    >
      {metricId && <MetricDetail metricId={metricId} view={view} />}
    </Sheet>
  );
};
