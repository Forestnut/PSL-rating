import { Link } from "react-router";
import { useSettingsStore } from "@/store/settings";
import { useProfiles } from "@/store/analysis";
import { Panel, PanelHeader } from "@/components/ui/Surfaces";
import { Field, Select, Switch } from "@/components/ui/Controls";

export function DefaultsSettings() {
  const { settings, update } = useSettingsStore();
  const profiles = useProfiles();
  return (
    <div className="space-y-3">
      <Panel>
        <PanelHeader
          title="For every new analysis"
          subtitle="Used when you add a photo. You can still change them per analysis."
          dense
        />
        <div className="grid grid-cols-1 gap-3 p-3 sm:grid-cols-2">
          <Field label="Compare my face with">
            <Select
              value={settings.analysis.referenceSex ?? "none"}
              onChange={(event) =>
                update((draft) => {
                  const value = event.target.value === "none" ? null : (event.target.value as "male" | "female");
                  draft.analysis.referenceSex = value;
                  draft.analysis.targetSex = value;
                })
              }
            >
              <option value="none">everyone (not specified)</option>
              <option value="female">women</option>
              <option value="male">men</option>
            </Select>
          </Field>
          <Field label="Find face points automatically">
            <Switch
              checked={settings.analysis.autoDetectOnUpload}
              onChange={(checked) => update((draft) => void (draft.analysis.autoDetectOnUpload = checked))}
              label="Detect the points on your photo right after you add it"
            />
          </Field>
          <Field label="Save versions automatically">
            <Switch
              checked={settings.analysis.autoSnapshotOnSave}
              onChange={(checked) => update((draft) => void (draft.analysis.autoSnapshotOnSave = checked))}
              label="Keep a restorable version when you save (at most one every 10 minutes)"
            />
          </Field>
          <Field label="Default profile">
            <Select
              value={settings.analysis.defaultProfileId}
              onChange={(event) => update((draft) => void (draft.analysis.defaultProfileId = event.target.value))}
            >
              {profiles.length === 0 && <option value={settings.analysis.defaultProfileId}>Built-in default</option>}
              {profiles.map((profile) => (
                <option key={profile.id} value={profile.id}>
                  {profile.name} ({profile.scale.min}–{profile.scale.max})
                </option>
              ))}
              {profiles.length > 0 && !profiles.some((p) => p.id === settings.analysis.defaultProfileId) && (
                <option value={settings.analysis.defaultProfileId}>
                  Missing profile — {settings.analysis.defaultProfileId}
                </option>
              )}
            </Select>
            <p className="mt-1 text-2xs text-faint">
              Manage profiles in{" "}
              <Link to="/profiles" className="text-accent hover:underline">
                Scoring profiles
              </Link>
              .
            </p>
          </Field>
        </div>
      </Panel>
    </div>
  );
}
