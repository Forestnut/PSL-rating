import * as React from "react";
import { Link } from "react-router";
import { Plus, Trash2 } from "lucide-react";
import { useActiveAnalysis, useAnalysisComputation } from "@/hooks/useAnalysisData";
import { useAnalysisStore } from "@/store/analysis";
import { toast } from "@/store/ui";
import { compileFormula } from "@facelab/domain/expression/parser";
import { evaluateFormula } from "@facelab/domain/expression/evaluate";
import { LANDMARK_CATALOG } from "@facelab/domain/landmarks/catalog";
import { EVIDENCE_HINT, EVIDENCE_LABEL, type EvidenceLevel } from "@facelab/domain/metrics/reference";
import { cn, uid } from "@/lib/utils";
import { Button, IconButton } from "@/components/ui/Button";
import { Badge, EvidenceBadge } from "@/components/ui/Indicators";
import { EmptyState, Panel, PanelHeader } from "@/components/ui/Surfaces";
import { Field, Input, Select, Textarea } from "@/components/ui/Controls";
import type { CustomMetricDef } from "@facelab/domain/analysis/types";
import type { ViewType } from "@facelab/domain/landmarks/types";
import { DeleteMetricDialog } from "./DeleteMetricDialog";
import { CustomMetricsHelp } from "./CustomMetricsHelp";

const emptyDraft = (): Omit<CustomMetricDef, "id" | "createdAt" | "updatedAt"> => ({
  name: "",
  description: "",
  formula: "",
  category: "custom",
  group: "My metrics",
  unit: "ratio",
  views: ["front"],
  reference: undefined,
  weight: 1,
});

export const CustomMetrics = () => {
  const analysis = useActiveAnalysis();
  const computation = useAnalysisComputation();
  const addCustomMetric = useAnalysisStore((s) => s.addCustomMetric);
  const [draft, setDraft] = React.useState(emptyDraft());
  /** The metric a deletion waits on. Deleting a custom metric cannot be undone, so it asks first. */
  const [deleting, setDeleting] = React.useState<{ id: string; name: string } | null>(null);
  const [views, setViews] = React.useState<ViewType[]>(["front"]);
  const [reference, setReference] = React.useState({
    kind: "band" as "band" | "minimum" | "maximum" | "target",
    min: "",
    max: "",
    target: "",
    evidence: "heuristic" as EvidenceLevel,
    source: "",
  });

  const compiled = React.useMemo(
    () => compileFormula(draft.formula, { landmarks: new Set(LANDMARK_CATALOG.map((landmark) => landmark.id)) }),
    [draft.formula],
  );

  const preview = React.useMemo(() => {
    if (!compiled.ok || !analysis || !computation) return null;
    const view = views[0] ?? "front";
    const resolver = computation.resolvers[view];
    if (!resolver) return null;
    const value = evaluateFormula(compiled.formula, (id) => resolver.get(id));
    return { view, value };
  }, [compiled, analysis, computation, views]);

  const save = () => {
    if (!analysis) {
      toast.warn("No active analysis", "Open an analysis first so the metric can be attached and previewed.");
      return;
    }
    if (!compiled.ok) {
      toast.error("Formula does not compile", compiled.error.message);
      return;
    }
    if (!draft.name.trim()) {
      toast.warn("Name required", "Give the metric a descriptive name.");
      return;
    }
    const numeric = (value: string) => (value.trim() === "" ? undefined : Number(value));
    const ref =
      reference.kind === "target"
        ? {
            kind: "target" as const,
            target: numeric(reference.target),
            evidence: reference.evidence,
            source: reference.source || undefined,
          }
        : reference.kind === "minimum"
          ? {
              kind: "minimum" as const,
              min: numeric(reference.min),
              evidence: reference.evidence,
              source: reference.source || undefined,
            }
          : reference.kind === "maximum"
            ? {
                kind: "maximum" as const,
                max: numeric(reference.max),
                evidence: reference.evidence,
                source: reference.source || undefined,
              }
            : {
                kind: "band" as const,
                min: numeric(reference.min),
                max: numeric(reference.max),
                evidence: reference.evidence,
                source: reference.source || undefined,
              };

    addCustomMetric({
      ...draft,
      id: `custom.${uid("m").slice(-8)}`,
      name: draft.name.trim(),
      views,
      reference: ref.min === undefined && ref.max === undefined && ref.target === undefined ? undefined : ref,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    setDraft(emptyDraft());
    toast.success(
      "Custom metric added",
      "It now appears in the metric tables and can be scored by profiles that include it.",
    );
  };

  return (
    <>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-[1fr_380px]">
        <div className="space-y-3">
          <Panel>
            <PanelHeader
              title="New custom metric"
              subtitle="A safe expression language — not JavaScript. Landmarks are referenced by id; functions are fixed and statically type-checked."
            />
            <div className="grid grid-cols-1 gap-2 p-3 md:grid-cols-2">
              <Field label="Name">
                <Input
                  value={draft.name}
                  onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                  placeholder="e.g. My cheekbone ratio"
                />
              </Field>
              <Field label="Group">
                <Input
                  value={draft.group}
                  onChange={(event) => setDraft({ ...draft, group: event.target.value })}
                  placeholder="My metrics"
                />
              </Field>
              <div className="md:col-span-2">
                <Field
                  label="Formula"
                  hint="Example: dist(zygion.l, zygion.r) / dist(trichion, menton). Use the reference below for available landmarks and functions."
                >
                  <Textarea
                    value={draft.formula}
                    onChange={(event) => setDraft({ ...draft, formula: event.target.value })}
                    rows={3}
                    spellCheck={false}
                    className="font-mono text-sm"
                    placeholder="dist(zygion.l, zygion.r) / dist(trichion, menton)"
                  />
                </Field>
                <div className="mt-1.5 space-y-1">
                  {compiled.ok ? (
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <Badge tone="good">compiles</Badge>
                      <span className="text-faint">{compiled.formula.landmarkIds.length} landmarks</span>
                      <span className="text-faint">· {compiled.formula.functions.length} functions</span>
                      {preview && (
                        <span className="text-muted">
                          · on {preview.view}:{" "}
                          {preview.value === null ? "no value (missing landmark)" : preview.value.toFixed(4)}
                        </span>
                      )}
                    </div>
                  ) : (
                    <div className="rounded border border-bad/30 bg-bad/[0.06] px-2 py-1 text-xs text-bad">
                      {compiled.error.message}
                      {compiled.error.hint && <span className="mt-0.5 block text-bad/80">{compiled.error.hint}</span>}
                    </div>
                  )}
                  {compiled.ok && compiled.formula.landmarkIds.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {compiled.formula.landmarkIds.map((id) => {
                        const placed = analysis?.landmarkSets[views[0] ?? "front"]?.points[id];
                        return (
                          <span
                            key={id}
                            className={cn(
                              "numeric rounded border px-1 py-0.5 text-2xs",
                              placed ? "border-measured/40 text-measured" : "border-warn/40 text-warn",
                            )}
                          >
                            {id}
                          </span>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
              <Field label="Unit">
                <Select
                  value={draft.unit}
                  onChange={(event) => setDraft({ ...draft, unit: event.target.value as CustomMetricDef["unit"] })}
                >
                  <option value="ratio">ratio</option>
                  <option value="percent">percent</option>
                  <option value="deg">degrees</option>
                  <option value="index">index</option>
                </Select>
              </Field>
              <Field label="Weight in scoring" hint="0 keeps it informational.">
                <Input
                  type="number"
                  value={draft.weight}
                  min={0}
                  max={5}
                  step={0.1}
                  onChange={(event) => setDraft({ ...draft, weight: Number(event.target.value) })}
                />
              </Field>
              <div className="md:col-span-2">
                <Field label="Views">
                  <div className="flex gap-1.5">
                    {(["front", "threeQuarter", "side"] as ViewType[]).map((view) => (
                      <button
                        key={view}
                        onClick={() =>
                          setViews((current) =>
                            current.includes(view) ? current.filter((v) => v !== view) : [...current, view],
                          )
                        }
                        className={cn(
                          "rounded border px-2 py-1 text-xs",
                          views.includes(view) ? "border-accent/40 bg-accent/10 text-accent" : "border-line text-muted",
                        )}
                      >
                        {view === "threeQuarter" ? "three-quarter" : view}
                      </button>
                    ))}
                  </div>
                </Field>
              </div>
              <div className="md:col-span-2">
                <Field label="Description" hint="Shown in the metric detail panel.">
                  <Textarea
                    value={draft.description}
                    onChange={(event) => setDraft({ ...draft, description: event.target.value })}
                    rows={2}
                  />
                </Field>
              </div>
            </div>
            <div className="border-t border-line p-3">
              <div className="micro-label mb-1.5">Reference band (optional)</div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                <Select
                  aria-label="Reference kind"
                  value={reference.kind}
                  onChange={(event) =>
                    setReference({ ...reference, kind: event.target.value as typeof reference.kind })
                  }
                >
                  <option value="band">band</option>
                  <option value="minimum">minimum</option>
                  <option value="maximum">maximum</option>
                  <option value="target">target</option>
                </Select>
                <Input
                  aria-label="Reference minimum"
                  placeholder="min"
                  value={reference.min}
                  onChange={(event) => setReference({ ...reference, min: event.target.value })}
                />
                <Input
                  aria-label="Reference maximum or target"
                  placeholder="max / target"
                  value={reference.kind === "target" ? reference.target : reference.max}
                  onChange={(event) =>
                    setReference({ ...reference, [reference.kind === "target" ? "target" : "max"]: event.target.value })
                  }
                />
                <Select
                  aria-label="Strength of evidence"
                  value={reference.evidence}
                  onChange={(event) => setReference({ ...reference, evidence: event.target.value as EvidenceLevel })}
                >
                  {(Object.keys(EVIDENCE_LABEL) as EvidenceLevel[]).map((level) => (
                    <option key={level} value={level}>
                      {EVIDENCE_LABEL[level]} evidence
                    </option>
                  ))}
                </Select>
              </div>
              <p className="mt-1 text-2xs text-faint">
                {EVIDENCE_HINT[reference.evidence]} Leave the reference empty to keep the metric informational (no
                score).
              </p>
            </div>
            <div className="flex justify-end border-t border-line p-2.5">
              <Button
                size="sm"
                variant="primary"
                onClick={save}
                leadingIcon={<Plus className="h-3.5 w-3.5" />}
                disabled={!compiled.ok}
              >
                Add metric
              </Button>
            </div>
          </Panel>

          <Panel>
            <PanelHeader
              title="Your custom metrics"
              subtitle={`${analysis ? `Evaluated on ${analysis.name}.` : "Open an analysis to preview values."} Shown for reference and not scored: no profile gives a custom metric weight, so it cannot change a score.`}
              dense
            />
            <div className="divide-y divide-line/60">
              {(analysis?.customMetrics ?? []).length === 0 && (
                <EmptyState
                  icon={<Plus className="h-4 w-4" />}
                  title={analysis ? "No custom metrics in this analysis" : "No analysis is open"}
                  description={
                    analysis
                      ? "Write one with the form beside this panel: a name, a formula over landmark ids, and an optional reference band. It stays with this analysis and cannot change a score."
                      : "Custom metrics belong to the analysis they were created in. Open one to see and add them."
                  }
                  action={
                    analysis ? undefined : (
                      <Link to="/">
                        <Button size="sm" variant="secondary">
                          Go to the library
                        </Button>
                      </Link>
                    )
                  }
                  className="py-8"
                />
              )}
              {(analysis?.customMetrics ?? []).map((metric) => {
                const result = computation?.customResults.find((item) => item.metricId === metric.id);
                return (
                  <div key={metric.id} className="flex items-start gap-2 px-3 py-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-sm text-ink">{metric.name}</span>
                        <Badge tone="manual">custom</Badge>
                        <Badge
                          tone="neutral"
                          title="No profile gives a custom metric weight, so it cannot change a score."
                        >
                          not scored
                        </Badge>
                        {metric.reference && <EvidenceBadge level={metric.reference.evidence} />}
                      </div>
                      <code className="mt-0.5 block truncate text-2xs text-faint">{metric.formula}</code>
                      <div className="mt-0.5 flex items-center gap-2 text-2xs">
                        <span
                          className={cn("numeric", result?.value === null || !result ? "text-warn" : "text-measured")}
                        >
                          {result ? result.formatted : "not evaluated"}
                        </span>
                        {result?.error && <span className="text-warn">{result.error}</span>}
                        <span className="text-faint">{metric.views.join(", ")}</span>
                      </div>
                    </div>
                    <IconButton
                      label="Delete custom metric"
                      size="xs"
                      onClick={() => setDeleting({ id: metric.id, name: metric.name })}
                    >
                      <Trash2 className="h-3 w-3" />
                    </IconButton>
                  </div>
                );
              })}
            </div>
          </Panel>
        </div>

        <CustomMetricsHelp />
      </div>

      <DeleteMetricDialog deleting={deleting} onClose={() => setDeleting(null)} />
    </>
  );
};
