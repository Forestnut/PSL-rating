import { Page } from "@/components/layout/Page";
import * as React from "react";
import { Copy, Download, Save, SlidersVertical, Trash2, Upload } from "lucide-react";
import { Link } from "react-router";
import { useProfiles, useAnalysisStore } from "@/store/analysis";
import { toast } from "@/store/ui";
import { cloneProfile } from "@facelab/domain/scoring/profiles";
import {
  AGGREGATION_LABEL,
  METRIC_CATEGORY_LABEL,
  type AggregationMethod,
  type ScoringProfile,
} from "@facelab/domain/scoring/types";
import { ALL_METRICS, METRIC_BY_ID } from "@facelab/domain/metrics/registry";
import { downloadJson } from "@/lib/export";
import { cn, formatRelative } from "@/lib/utils";
import { Button, IconButton } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Indicators";
import { Callout, EmptyState, Panel, PanelHeader } from "@/components/ui/Surfaces";
import { Modal } from "@/components/ui/Overlay";
import { Field, Input, SearchInput, Select, Slider, Switch, Textarea } from "@/components/ui/Controls";

const ProfileEditor = ({ profile, onDone }: { profile: ScoringProfile; onDone: () => void }) => {
  const saveProfile = useAnalysisStore((s) => s.saveProfile);
  const removeProfile = useAnalysisStore((s) => s.removeProfile);
  const library = useAnalysisStore((s) => s.library);
  // A profile is copied into every analysis that selected it, so deleting the profile keeps those
  // scores readable. The confirmation says so instead of letting the removal look destructive.
  const users = library.filter((analysis) => analysis.profile.id === profile.id);
  const [draft, setDraft] = React.useState<ScoringProfile>(() => structuredClone(profile));
  const [metricQuery, setMetricQuery] = React.useState("");
  const [confirmDelete, setConfirmDelete] = React.useState(false);

  React.useEffect(() => setDraft(structuredClone(profile)), [profile]);

  const update = (recipe: (next: ScoringProfile) => void) => {
    const next = structuredClone(draft);
    recipe(next);
    setDraft(next);
  };

  const metricOverrides = Object.entries(draft.metricWeights);
  const metricMatches = metricQuery
    ? ALL_METRICS.filter((metric) => metric.label.toLowerCase().includes(metricQuery.toLowerCase())).slice(0, 6)
    : [];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-md font-medium text-ink">
            {draft.builtIn ? profile.name : draft.name || "Untitled profile"}
          </div>
          <div className="text-xs text-faint">
            v{draft.version} · {draft.builtIn ? "built-in (read-only)" : `edited ${formatRelative(draft.updatedAt)}`} ·{" "}
            {draft.isPslStyle ? "PSL-style assessment model" : "custom assessment model"}
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          {draft.builtIn ? (
            <Button
              size="sm"
              variant="secondary"
              leadingIcon={<Copy className="h-3.5 w-3.5" />}
              onClick={async () => {
                const copy = cloneProfile(draft);
                copy.id = `custom.${Date.now().toString(36)}`;
                copy.name = `${draft.name} (my copy)`;
                copy.builtIn = false;
                copy.createdAt = Date.now();
                copy.updatedAt = Date.now();
                await saveProfile(copy);
                toast.success("Profile duplicated", "Adjust its weights and save.");
                onDone();
              }}
            >
              Duplicate to edit
            </Button>
          ) : (
            <>
              <Button
                size="sm"
                variant="primary"
                leadingIcon={<Save className="h-3.5 w-3.5" />}
                onClick={async () => {
                  await saveProfile({ ...draft, updatedAt: Date.now() });
                  toast.success("Profile saved", "Analyses that use it will need re-selecting to pick up the change.");
                }}
              >
                Save
              </Button>
              <IconButton label="Delete profile" size="sm" onClick={() => setConfirmDelete(true)}>
                <Trash2 className="h-3.5 w-3.5" />
              </IconButton>
            </>
          )}
          <IconButton label="Export profile" size="sm" onClick={() => downloadJson(draft, `${draft.id}.json`)}>
            <Download className="h-3.5 w-3.5" />
          </IconButton>
        </div>
      </div>

      {draft.builtIn && (
        <Callout tone="accent" title="Built-in profiles are reference models">
          They are editable only as copies, so that a stored snapshot can always be re-read against the exact model that
          produced it. Duplicate to change anything.
        </Callout>
      )}

      <fieldset disabled={draft.builtIn} className="space-y-3 disabled:text-muted">
        <Panel>
          <PanelHeader title="Identity & scale" dense />
          <div className="grid grid-cols-1 gap-2 p-3 md:grid-cols-2">
            <Field label="Name">
              <Input value={draft.name} onChange={(event) => update((next) => void (next.name = event.target.value))} />
            </Field>
            <Field label="Description">
              {/* A sentence, so a field that wraps: on one line a phone showed its first forty characters. */}
              <Textarea
                rows={2}
                className="min-h-[3.25rem]"
                value={draft.description}
                onChange={(event) => update((next) => void (next.description = event.target.value))}
              />
            </Field>
            <Field label="Scale label">
              <Input
                value={draft.scale.label}
                onChange={(event) => update((next) => void (next.scale.label = event.target.value))}
              />
            </Field>
            <div className="grid grid-cols-3 gap-2">
              <Field label="min">
                <Input
                  type="number"
                  value={draft.scale.min}
                  onChange={(event) => update((next) => void (next.scale.min = Number(event.target.value)))}
                />
              </Field>
              <Field label="max">
                <Input
                  type="number"
                  value={draft.scale.max}
                  onChange={(event) => update((next) => void (next.scale.max = Number(event.target.value)))}
                />
              </Field>
              <Field label="decimals">
                <Input
                  type="number"
                  value={draft.scale.decimals}
                  min={0}
                  max={2}
                  onChange={(event) => update((next) => void (next.scale.decimals = Number(event.target.value)))}
                />
              </Field>
            </div>
            <Field label="Suffix" hint="e.g. “/ 10”">
              <Input
                value={draft.scale.suffix ?? ""}
                onChange={(event) => update((next) => void (next.scale.suffix = event.target.value))}
              />
            </Field>
            <Field label="Target presentation">
              <Select
                value={draft.targetSex ?? "none"}
                onChange={(event) =>
                  update(
                    (next) =>
                      void (next.targetSex =
                        event.target.value === "none" ? null : (event.target.value as "male" | "female")),
                  )
                }
              >
                <option value="none">none</option>
                <option value="female">female</option>
                <option value="male">male</option>
              </Select>
            </Field>
          </div>
        </Panel>

        <Panel>
          <PanelHeader title="Engine" subtitle="How values become a score, and how missing inputs are handled." dense />
          <div className="grid grid-cols-1 gap-2 p-3 md:grid-cols-2">
            <Field label="Curve">
              <Select
                value={draft.curve.kind}
                onChange={(event) =>
                  update((next) => void (next.curve.kind = event.target.value as ScoringProfile["curve"]["kind"]))
                }
              >
                <option value="smooth">smooth (best at the centre of the range)</option>
                <option value="gaussian">plateau (100 anywhere in the range)</option>
                <option value="linear">linear</option>
                <option value="step">step</option>
              </Select>
            </Field>
            <Field label={`Curve width ×${draft.curve.sigmaScale.toFixed(2)}`}>
              <Slider
                value={draft.curve.sigmaScale}
                min={0.3}
                max={2}
                step={0.05}
                onChange={(value) => update((next) => void (next.curve.sigmaScale = value))}
              />
            </Field>
            <Field label="Aggregation">
              <Select
                value={draft.aggregation}
                onChange={(event) =>
                  update((next) => void (next.aggregation = event.target.value as AggregationMethod))
                }
              >
                {(Object.keys(AGGREGATION_LABEL) as AggregationMethod[]).map((method) => (
                  <option key={method} value={method}>
                    {AGGREGATION_LABEL[method]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Missing data">
              <Select
                value={draft.missingData}
                onChange={(event) =>
                  update((next) => void (next.missingData = event.target.value as "renormalize" | "penalize"))
                }
              >
                <option value="renormalize">renormalise weights</option>
                <option value="penalize">penalise missing</option>
              </Select>
            </Field>
            {draft.missingData === "penalize" && (
              <Field label={`Missing penalty ${draft.missingPenalty}`}>
                <Slider
                  value={draft.missingPenalty}
                  min={0}
                  max={100}
                  step={5}
                  onChange={(value) => update((next) => void (next.missingPenalty = value))}
                />
              </Field>
            )}
            {draft.missingData === "penalize" && (
              <Field label="Photograph never added">
                <Switch
                  checked={draft.penalizeMissingViews !== false}
                  onChange={(checked) => update((next) => void (next.penalizeMissingViews = checked))}
                  label="Penalise inputs of a view with no photograph"
                />
              </Field>
            )}
            <Field label="Reliability weighting">
              <Switch
                checked={draft.reliabilityWeighting}
                onChange={(checked) => update((next) => void (next.reliabilityWeighting = checked))}
                label="Weight low-confidence metrics down"
              />
            </Field>
          </div>
        </Panel>

        <Panel>
          <PanelHeader title="Pillars" subtitle="Category weight and internal aggregation." dense />
          <div className="divide-y divide-line/60">
            {draft.categories.map((category, index) => (
              <div key={category.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                <span className="w-40 shrink-0 text-sm text-ink">
                  {METRIC_CATEGORY_LABEL[category.id as keyof typeof METRIC_CATEGORY_LABEL] ?? category.id}
                </span>
                <div className="w-40">
                  <Slider
                    value={category.weight}
                    min={0}
                    max={3}
                    step={0.05}
                    onChange={(value) => update((next) => void (next.categories[index].weight = value))}
                  />
                </div>
                <span className="numeric w-10 text-xs text-faint">×{category.weight.toFixed(2)}</span>
                <Select
                  aria-label={`How ${METRIC_CATEGORY_LABEL[category.id as keyof typeof METRIC_CATEGORY_LABEL] ?? category.id} is combined`}
                  value={category.aggregation}
                  onChange={(event) =>
                    update(
                      (next) => void (next.categories[index].aggregation = event.target.value as AggregationMethod),
                    )
                  }
                  className="h-7 w-[130px] text-xs"
                >
                  {(Object.keys(AGGREGATION_LABEL) as AggregationMethod[]).map((method) => (
                    <option key={method} value={method}>
                      {AGGREGATION_LABEL[method]}
                    </option>
                  ))}
                </Select>
                <Switch
                  checked={category.enabled}
                  onChange={(checked) => update((next) => void (next.categories[index].enabled = checked))}
                  label="enabled"
                />
              </div>
            ))}
            <div className="px-3 py-2">
              <div className="micro-label mb-1">Layer blend</div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <Field label={`Pillars layer ${draft.layers.pillars.toFixed(2)}`}>
                  <Slider
                    value={draft.layers.pillars}
                    min={0}
                    max={1}
                    step={0.05}
                    onChange={(value) => update((next) => void (next.layers.pillars = value))}
                  />
                </Field>
                <Field label={`Regions layer ${draft.layers.regions.toFixed(2)}`}>
                  <Slider
                    value={draft.layers.regions}
                    min={0}
                    max={1}
                    step={0.05}
                    onChange={(value) => update((next) => void (next.layers.regions = value))}
                  />
                </Field>
              </div>
            </div>
          </div>
        </Panel>

        <Panel>
          <PanelHeader title="Trust weights" subtitle="How much each provenance class counts toward the score." dense />
          <div className="grid grid-cols-1 gap-3 p-3 sm:grid-cols-2 lg:grid-cols-3">
            {(
              [
                ["measured", "Measured geometry"],
                ["manual", "Manual overrides"],
                ["ai", "AI text / assessments"],
                ["derived", "Derived values"],
                ["featureManual", "Human feature ratings"],
                ["featureAi", "Model feature ratings"],
              ] as const
            ).map(([key, label]) => (
              <Field key={key} label={`${label} — ${Math.round((draft.trustWeights[key] ?? 0) * 100)}%`}>
                <Slider
                  value={(draft.trustWeights[key] ?? 0) * 100}
                  min={0}
                  max={100}
                  step={5}
                  onChange={(value) => update((next) => void (next.trustWeights[key] = value / 100))}
                />
              </Field>
            ))}
          </div>
        </Panel>

        <Panel>
          <PanelHeader title="Region layer" subtitle="Region weights inside the second layer." dense />
          <div className="divide-y divide-line/60">
            {draft.regions.map((region, index) => (
              <div key={region.id} className="px-3 py-1.5">
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-sm text-ink">{region.label}</span>
                  <span className="numeric text-xs text-faint">×{region.weight.toFixed(2)}</span>
                  <Switch
                    checked={region.enabled}
                    onChange={(checked) => update((next) => void (next.regions[index].enabled = checked))}
                    label="enabled"
                  />
                </div>
                <Slider
                  value={region.weight}
                  min={0}
                  max={2}
                  step={0.05}
                  onChange={(value) => update((next) => void (next.regions[index].weight = value))}
                />
              </div>
            ))}
          </div>
        </Panel>

        <Panel>
          <PanelHeader
            title="Per-metric weight overrides"
            subtitle="0 removes a metric from scoring entirely; 2 doubles its influence inside its pillar."
            action={
              <SearchInput value={metricQuery} onChange={setMetricQuery} placeholder="Add override…" className="w-40" />
            }
            dense
          />
          <div className="p-3">
            {metricMatches.length > 0 && (
              <div className="mb-2 space-y-0.5">
                {metricMatches.map((metric) => (
                  <button
                    key={metric.id}
                    onClick={() => {
                      update((next) => void (next.metricWeights[metric.id] = 1));
                      setMetricQuery("");
                    }}
                    className="flex w-full items-center gap-2 rounded px-1.5 py-1 text-left text-xs hover:bg-raised/60"
                  >
                    <Badge tone="neutral">+</Badge>
                    <span className="truncate text-muted">{metric.label}</span>
                    <span className="numeric text-2xs text-faint">{metric.id}</span>
                  </button>
                ))}
              </div>
            )}
            {metricOverrides.length === 0 && (
              <p className="text-xs text-faint">No overrides. Search above to pin a metric's weight.</p>
            )}
            <div className="space-y-1">
              {metricOverrides.map(([metricId, weight]) => (
                <div key={metricId} className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-xs text-muted">
                    {METRIC_BY_ID[metricId]?.label ?? metricId}
                  </span>
                  <div className="w-32">
                    <Slider
                      value={weight}
                      min={0}
                      max={2}
                      step={0.05}
                      onChange={(value) => update((next) => void (next.metricWeights[metricId] = value))}
                    />
                  </div>
                  <span className="numeric w-8 text-right text-xs text-ink">×{weight.toFixed(2)}</span>
                  <IconButton
                    label="Remove override"
                    size="xs"
                    onClick={() => update((next) => void delete next.metricWeights[metricId])}
                  >
                    <Trash2 className="h-3 w-3" />
                  </IconButton>
                </div>
              ))}
            </div>
          </div>
        </Panel>
      </fieldset>

      {!draft.builtIn && (
        <Panel>
          <PanelHeader title="Notes for the reader" dense />
          <div className="p-3">
            <Textarea
              value={draft.description}
              onChange={(event) => update((next) => void (next.description = event.target.value))}
              rows={3}
              placeholder="What does this model assume? Which sources informed its bands?"
            />
          </div>
        </Panel>
      )}

      <Modal
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title={`Delete the profile “${draft.name}”?`}
        description="The profile is removed from this browser. Analyses that already use it keep their scores: every analysis stores a copy of the profile it was scored with."
        footer={
          <>
            <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="danger"
              onClick={async () => {
                setConfirmDelete(false);
                try {
                  await removeProfile(draft.id);
                  toast.info(
                    "Profile deleted",
                    users.length ? `${users.length} analyses keep their stored scores.` : undefined,
                  );
                  onDone();
                } catch (error) {
                  toast.error("Could not delete the profile", error instanceof Error ? error.message : undefined);
                }
              }}
            >
              Delete profile
            </Button>
          </>
        }
      >
        <p className="text-sm leading-relaxed text-muted">
          {users.length === 0
            ? "No analysis currently uses it. They fall back to the default profile the next time one is scored."
            : `${users.length} ${users.length === 1 ? "analysis uses" : "analyses use"} it: ${users
                .slice(0, 3)
                .map((analysis) => `“${analysis.name}”`)
                .join(
                  ", ",
                )}${users.length > 3 ? " and others" : ""}. Their snapshots and scores stay exactly as they are; only re-scoring with this profile becomes impossible.`}
        </p>
      </Modal>
    </div>
  );
};

export default function ProfilesPage() {
  const profiles = useProfiles();
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const selected = profiles.find((profile) => profile.id === selectedId) ?? profiles[0];

  const importProfile = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as ScoringProfile;
      if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.categories))
        throw new Error("Not a scoring profile");
      const copy = cloneProfile(parsed);
      copy.id = parsed.id.startsWith("custom.") ? parsed.id : `custom.${Date.now().toString(36)}`;
      copy.builtIn = false;
      copy.updatedAt = Date.now();
      await useAnalysisStore.getState().saveProfile(copy);
      setSelectedId(copy.id);
      toast.success("Profile imported", copy.name);
    } catch (error) {
      toast.error("Import failed", error instanceof Error ? error.message : "Invalid file");
    }
  };

  return (
    <Page>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">Scoring profiles</h1>
          <p className="mt-1 max-w-2xl text-[15px] leading-relaxed text-muted">
            A profile decides how measurements become a score. Profiles are data, not scientific standards.
          </p>
        </div>
        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-line bg-panel/70 px-3.5 py-1.5 text-sm text-muted transition-colors hover:text-ink">
          <Upload className="h-3.5 w-3.5" />
          Import JSON
          <input
            type="file"
            accept="application/json"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void importProfile(file);
              event.target.value = "";
            }}
          />
        </label>
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-[250px_1fr]">
        <div className="space-y-2">
          {profiles.map((profile) => (
            <button
              key={profile.id}
              onClick={() => setSelectedId(profile.id)}
              className={cn(
                "w-full rounded-xl border px-3.5 py-2.5 text-left transition-colors",
                selected?.id === profile.id
                  ? "border-accent/50 bg-panel shadow-sm"
                  : "border-line/60 bg-panel/50 hover:bg-panel/80",
              )}
            >
              <div className="flex items-center gap-1.5">
                <span className="truncate text-sm font-medium text-ink">{profile.name}</span>
                {profile.isPslStyle && <Badge tone="accent">PSL-style</Badge>}
              </div>
              <div className="text-2xs text-faint">
                {profile.builtIn ? "built-in" : "custom"} · v{profile.version} · {profile.scale.min}–{profile.scale.max}
              </div>
            </button>
          ))}
          <p className="px-1 pt-1 text-2xs leading-relaxed text-faint">
            PSL-style profiles in FaceLab are declared assessment models reconstructed from publicly discussed criteria.
            Different communities use different weightings; there is no single authoritative PSL algorithm.
          </p>
        </div>

        {selected ? (
          <div>
            <ProfileEditor profile={selected} onDone={() => setSelectedId(null)} />
          </div>
        ) : (
          <Panel>
            <EmptyState
              icon={<SlidersVertical className="h-4 w-4" />}
              title="No scoring profile available"
              description="Profiles live in this browser. Import one from a JSON file, or restore a backup from Settings — measurements stay readable either way, but nothing can be scored until a profile exists."
              action={
                <Link to="/settings">
                  <Button size="sm" variant="secondary">
                    Open Settings
                  </Button>
                </Link>
              }
            />
          </Panel>
        )}
      </div>
    </Page>
  );
}
