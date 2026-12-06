import { Page } from "@/components/layout/Page";
import * as React from "react";
import { Link } from "react-router";
import { AlertTriangle, MessageSquare, Plus, Trash2 } from "lucide-react";
import { useActiveAnalysis, useAnalysisComputation } from "@/hooks/useAnalysisData";
import { useAnalysisStore } from "@/store/analysis";
import { toast } from "@/store/ui";
import { compileFormula } from "@facelab/domain/expression/parser";
import { evaluateFormula } from "@facelab/domain/expression/evaluate";
import { FUNCTIONS } from "@facelab/domain/expression/functions";
import { ALL_METRICS } from "@facelab/domain/metrics/registry";
import { REFERENCE_LINE_PRESETS } from "@facelab/domain/analysis/measurements";
import { LANDMARK_CATALOG } from "@facelab/domain/landmarks/catalog";
import { EVIDENCE_HINT, EVIDENCE_LABEL, type EvidenceLevel } from "@facelab/domain/metrics/reference";
import { deletePrompt, listPrompts, savePrompt, type SavedPrompt } from "@/lib/persistence";
import { Glass } from "@/components/ui/Glass";
import { cn, formatRelative, uid } from "@/lib/utils";
import { Button, IconButton } from "@/components/ui/Button";
import { CopyButton } from "@/components/ui/CopyButton";
import { Badge, EvidenceBadge } from "@/components/ui/Indicators";
import { EmptyState, Panel, PanelHeader, Skeleton } from "@/components/ui/Surfaces";
import { Field, Input, SearchInput, Select, Textarea } from "@/components/ui/Controls";
import { Modal } from "@/components/ui/Overlay";
import type { CustomMetricDef } from "@facelab/domain/analysis/types";
import type { ViewType } from "@facelab/domain/landmarks/types";

type Tab = "custom" | "catalog" | "lines" | "prompts";

const STORTER_TABS: { id: Tab; label: string }[] = [
  { id: "custom", label: "Custom metrics" },
  { id: "catalog", label: "Metric catalogue" },
  { id: "lines", label: "Reference lines" },
  { id: "prompts", label: "Saved prompts" },
];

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

const CustomMetrics = () => {
  const analysis = useActiveAnalysis();
  const computation = useAnalysisComputation();
  const addCustomMetric = useAnalysisStore((s) => s.addCustomMetric);
  const removeCustomMetric = useAnalysisStore((s) => s.removeCustomMetric);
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

        <div className="space-y-3">
          <Panel>
            <PanelHeader
              title="Language reference"
              subtitle="Every function is fixed; nothing is evaluated as JavaScript."
              dense
            />
            <div className="max-h-[320px] overflow-y-auto p-2.5">
              {FUNCTIONS.map((fn) => (
                <div key={fn.name} className="border-b border-line/50 py-1 last:border-0">
                  <div className="flex items-center gap-1.5">
                    <code className="text-xs text-accent">
                      {fn.name}({fn.args.join(", ")})
                    </code>
                    <span className="text-2xs text-faint">→ {fn.returns}</span>
                  </div>
                  <p className="text-2xs leading-snug text-faint">{fn.description}</p>
                  <code className="text-2xs text-faint">{fn.example}</code>
                </div>
              ))}
            </div>
          </Panel>
          <Panel>
            <PanelHeader title="Landmark ids" subtitle={`${LANDMARK_CATALOG.length} canonical points`} dense />
            <div className="max-h-[280px] overflow-y-auto p-2.5">
              <div className="flex flex-wrap gap-1">
                {LANDMARK_CATALOG.map((landmark) => (
                  <CopyButton
                    key={landmark.id}
                    value={landmark.id}
                    label={`Copy ${landmark.id}`}
                    title={landmark.description}
                    className="numeric rounded border border-line px-1 py-0.5 text-2xs text-muted transition-colors hover:border-accent/40 hover:text-ink"
                  >
                    {landmark.id}
                  </CopyButton>
                ))}
              </div>
            </div>
          </Panel>
        </div>
      </div>

      <Modal
        open={!!deleting}
        onClose={() => setDeleting(null)}
        title={deleting ? `Delete “${deleting.name}”?` : "Delete metric?"}
        description="The formula and its reference band go with it. Values already stored stay in their analyses, but the metric can no longer be recomputed or edited."
        footer={
          <>
            <Button size="sm" variant="ghost" onClick={() => setDeleting(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="danger"
              onClick={() => {
                if (!deleting) return;
                removeCustomMetric(deleting.id);
                toast.info("Custom metric deleted", deleting.name);
                setDeleting(null);
              }}
            >
              Delete metric
            </Button>
          </>
        }
      >
        <p className="text-sm leading-relaxed text-muted">
          This removes the metric from the analysis it belongs to. Nothing else in the library is touched.
        </p>
      </Modal>
    </>
  );
};

const Catalogue = () => {
  const [query, setQuery] = React.useState("");
  const [category, setCategory] = React.useState("all");
  const [open, setOpen] = React.useState<string | null>(null);

  const categories = React.useMemo(() => [...new Set(ALL_METRICS.map((metric) => metric.category))], []);
  const filtered = ALL_METRICS.filter((metric) => {
    if (category !== "all" && metric.category !== category) return false;
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return metric.label.toLowerCase().includes(q) || metric.id.includes(q) || metric.group.toLowerCase().includes(q);
  });

  return (
    <Panel>
      <PanelHeader
        title="Metric catalogue"
        subtitle={`${ALL_METRICS.length} declared metrics. Every metric states its formula, source landmarks and evidence level — nothing is hidden in the UI.`}
        action={
          <div className="flex gap-1.5">
            <SearchInput value={query} onChange={setQuery} placeholder="Search metrics" className="w-40" />
            <Select
              aria-label="Category"
              value={category}
              onChange={(event) => setCategory(event.target.value)}
              className="h-7 w-[150px] text-sm"
            >
              <option value="all">All categories</option>
              {categories.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </Select>
          </div>
        }
      />
      <div className="divide-y divide-line/60">
        {filtered.map((metric) => (
          <div key={metric.id} className="px-3 py-1.5">
            <button
              onClick={() => setOpen(open === metric.id ? null : metric.id)}
              className="flex w-full items-center gap-2 text-left"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm text-ink">{metric.label}</span>
                <span className="numeric block text-2xs text-faint">
                  {metric.id} · {metric.group} · {metric.views.join("/")}
                </span>
              </span>
              <span
                className={cn("text-2xs uppercase tracking-wide", metric.weight > 0 ? "text-measured" : "text-faint")}
              >
                w {metric.weight}
              </span>
              <EvidenceBadge level={metric.evidence} title={metric.source} />
            </button>
            {open === metric.id && (
              <div className="mt-1 space-y-1 rounded border border-line/60 bg-canvas/30 p-2 text-xs">
                <p className="leading-relaxed text-muted">{metric.description}</p>
                <div className="flex items-center gap-1.5">
                  <span className="text-faint">formula</span>
                  <code className="text-accent">{metric.formula}</code>
                  <CopyButton value={metric.formula} label="Copy formula" iconOnly />
                </div>
                <div className="flex flex-wrap gap-1">
                  {metric.sources.map((source) => (
                    <span key={source} className="numeric rounded border border-line px-1 text-2xs text-faint">
                      {source}
                    </span>
                  ))}
                </div>
                {metric.reference && (
                  <div className="text-faint">
                    reference: {metric.reference.kind} {metric.reference.min ?? ""}
                    {metric.reference.max !== undefined ? `–${metric.reference.max}` : ""}
                    {metric.reference.note ? ` · ${metric.reference.note}` : ""}
                  </div>
                )}
                {metric.interpretation.typical && (
                  <div className="text-faint">typical: {metric.interpretation.typical}</div>
                )}
              </div>
            )}
          </div>
        ))}
        {filtered.length === 0 && <div className="px-3 py-6 text-center text-sm text-faint">No matching metric.</div>}
      </div>
    </Panel>
  );
};

const ReferenceLines = () => (
  <Panel>
    <PanelHeader
      title="Reference line presets"
      subtitle="Canonical construction lines. Add them from the editor's Measure panel; they recompute with the landmarks."
    />
    <div className="divide-y divide-line/60">
      {REFERENCE_LINE_PRESETS.map((preset) => (
        <div key={preset.id} className="flex items-start gap-2 px-3 py-2">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="text-sm text-ink">{preset.name}</span>
              <Badge tone="neutral">{preset.view}</Badge>
              <Badge tone="neutral">{preset.kind}</Badge>
            </div>
            <p className="text-xs leading-snug text-faint">{preset.description}</p>
            <div className="mt-0.5 flex flex-wrap gap-1">
              {preset.landmarkIds.map((id) => (
                <span key={id} className="numeric rounded border border-line px-1 text-2xs text-faint">
                  {id}
                </span>
              ))}
            </div>
          </div>
        </div>
      ))}
    </div>
  </Panel>
);

const Prompts = () => {
  /** The prompt a deletion waits on: a saved question cannot be recovered. */
  const [deletingPrompt, setDeletingPrompt] = React.useState<{ id: string; title: string } | null>(null);
  const [prompts, setPrompts] = React.useState<SavedPrompt[]>([]);
  const [title, setTitle] = React.useState("");
  const [body, setBody] = React.useState("");
  const [loaded, setLoaded] = React.useState(false);

  const refresh = React.useCallback(async () => {
    const next = await listPrompts();
    setPrompts(next.sort((a, b) => b.createdAt - a.createdAt));
    setLoaded(true);
  }, []);

  React.useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-[1fr_360px]">
        <Panel>
          <PanelHeader
            title="Saved prompts"
            subtitle="Reusable questions for FaceGPT. Stored locally alongside your analyses."
            dense
          />
          <div className="divide-y divide-line/60">
            {!loaded && (
              <div className="space-y-2 px-3 py-3">
                <Skeleton className="h-4 w-2/3" />
                <Skeleton className="h-3 w-1/2" />
              </div>
            )}
            {loaded && prompts.length === 0 && (
              <EmptyState
                icon={<MessageSquare className="h-4 w-4" />}
                title="No saved prompts yet"
                description="Save the questions you ask FaceGPT repeatedly. They are stored in this browser beside your analyses and are never sent anywhere until you use one."
                className="py-8"
              />
            )}
            {prompts.map((prompt) => (
              <div key={prompt.id} className="flex items-start gap-2 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <div className="text-sm text-ink">{prompt.title}</div>
                  <p className="mt-0.5 whitespace-pre-wrap text-xs leading-snug text-faint">{prompt.body}</p>
                  <div className="mt-0.5 text-2xs text-faint">{formatRelative(prompt.createdAt)}</div>
                </div>
                <IconButton
                  label="Delete prompt"
                  size="xs"
                  onClick={() => setDeletingPrompt({ id: prompt.id, title: prompt.title })}
                >
                  <Trash2 className="h-3 w-3" />
                </IconButton>
              </div>
            ))}
          </div>
        </Panel>
        <Panel>
          <PanelHeader title="New prompt" dense />
          <div className="space-y-2 p-3">
            <Field label="Title">
              <Input
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="Where is my weakest proportion?"
              />
            </Field>
            <Field label="Prompt text">
              <Textarea
                value={body}
                onChange={(event) => setBody(event.target.value)}
                rows={4}
                placeholder="Explain which measured proportion is furthest from its band and what would change it."
              />
            </Field>
            <Button
              size="sm"
              variant="primary"
              onClick={async () => {
                if (!title.trim() || !body.trim()) {
                  toast.warn("Incomplete prompt", "A title and body are both required.");
                  return;
                }
                await savePrompt({
                  id: uid("p"),
                  title: title.trim(),
                  body: body.trim(),
                  createdAt: Date.now(),
                  tags: [],
                });
                setTitle("");
                setBody("");
                await refresh();
                toast.success("Prompt saved");
              }}
            >
              Save prompt
            </Button>
          </div>
        </Panel>
      </div>

      <Modal
        open={!!deletingPrompt}
        onClose={() => setDeletingPrompt(null)}
        title={deletingPrompt ? `Delete “${deletingPrompt.title}”?` : "Delete prompt?"}
        description="Saved prompts are reusable questions for FaceGPT. This one is removed from this browser."
        footer={
          <>
            <Button size="sm" variant="ghost" onClick={() => setDeletingPrompt(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="danger"
              onClick={async () => {
                if (!deletingPrompt) return;
                const removed = deletingPrompt;
                setDeletingPrompt(null);
                try {
                  await deletePrompt(removed.id);
                  await refresh();
                  toast.info("Prompt deleted", removed.title);
                } catch (error) {
                  toast.error("Could not delete the prompt", error instanceof Error ? error.message : undefined);
                }
              }}
            >
              Delete prompt
            </Button>
          </>
        }
      >
        <p className="text-sm leading-relaxed text-muted">Conversations already written with it are not changed.</p>
      </Modal>
    </>
  );
};

export default function LibraryPage() {
  const [tab, setTab] = React.useState<Tab>("custom");
  return (
    <Page>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Metric library</h1>
        <p className="mt-1 max-w-2xl text-[15px] leading-relaxed text-muted">
          Everything FaceLab measures, plus metrics you write yourself.
        </p>
      </div>

      <Glass
        pill
        className="flex w-fit max-w-full gap-1 overflow-x-auto p-1"
        role="tablist"
        aria-label="Library sections"
      >
        {STORTER_TABS.map((item) => (
          <button
            key={item.id}
            role="tab"
            aria-selected={tab === item.id}
            onClick={() => setTab(item.id)}
            className={cn(
              "shrink-0 rounded-full px-3.5 py-1.5 text-sm transition-colors",
              tab === item.id ? "bg-ink text-canvas shadow-sm" : "text-muted hover:text-ink",
            )}
          >
            {item.label}
          </button>
        ))}
      </Glass>

      {tab === "custom" && <CustomMetrics />}
      {tab === "catalog" && <Catalogue />}
      {tab === "lines" && <ReferenceLines />}
      {tab === "prompts" && <Prompts />}

      <div className="flex items-start gap-2 text-xs leading-relaxed text-faint">
        <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
        <span>
          Formulas never run arbitrary code. Division by zero gives “no value”, and a metric whose landmarks are missing
          is reported as missing, never guessed. See{" "}
          <Link to="/profiles" className="text-accent hover:underline">
            scoring profiles
          </Link>{" "}
          to weight these metrics.
        </span>
      </div>
    </Page>
  );
}
