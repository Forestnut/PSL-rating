import { useExpertMode } from "@/hooks/useExpertMode";
import { useSettingsStore } from "@/store/settings";
import { Panel, PanelHeader } from "@/components/ui/Surfaces";
import { Field, Input, Select, Switch, Textarea } from "@/components/ui/Controls";

export function DetectionSettings() {
  const { settings, update } = useSettingsStore();
  const expertMode = useExpertMode();
  return (
    <Panel>
      <PanelHeader title="Face point detection" subtitle="Runs in your browser, nothing is uploaded." dense />
      <div className="grid grid-cols-1 gap-3 p-3">
        <Field
          label="Model URLs"
          hint="Tried in order. Leave empty to use the bundled path and the official CDN fallback."
        >
          <Textarea
            rows={3}
            value={settings.detection.modelUrls.join("\n")}
            onChange={(event) =>
              update((draft) => {
                draft.detection.modelUrls = event.target.value
                  .split("\n")
                  .map((line) => line.trim())
                  .filter(Boolean);
              })
            }
            placeholder="/models/face_landmarker.task"
            className="font-mono text-xs"
          />
        </Field>
        <Field
          label="Delegate"
          hint="The CPU computes the same landmarks on every device, which is what makes two measurements comparable. The GPU computes in the graphics driver: results differ by a few pixels from the CPU's and between devices, and it falls back to the CPU when it fails. The delegate that produced a detection is recorded with it and shown in the editor's Quality tab."
        >
          <Select
            value={settings.detection.delegate}
            data-testid="detection-delegate"
            onChange={(event) =>
              update((draft) => {
                draft.detection.delegate = event.target.value === "GPU" ? "GPU" : "CPU";
                // Marks the value as a choice, so it survives a later change of the default.
                draft.detection.delegateChosen = true;
              })
            }
          >
            <option value="CPU">CPU — default, repeatable</option>
            <option value="GPU">GPU — optional, device-dependent results</option>
          </Select>
        </Field>
        <Field label="Auto-run">
          <Switch
            checked={settings.detection.autoRunOnOpen}
            onChange={(checked) => update((draft) => void (draft.detection.autoRunOnOpen = checked))}
            label="Detect automatically when the editor opens"
          />
        </Field>
        {expertMode && (
          <Field
            label="Remote 3D reconstruction endpoint (optional)"
            hint="Used only when configured and healthy (/health). Falls back automatically to the local browser 3D engine."
          >
            <Input
              type="url"
              value={settings.detection.recon3dUrl ?? ""}
              onChange={(event) =>
                update((draft) => {
                  draft.detection.recon3dUrl = event.target.value.trim() || undefined;
                })
              }
              placeholder="https://recon.example.com"
              className="font-mono text-xs"
            />
          </Field>
        )}
        <p className="text-xs leading-relaxed text-faint">
          The model file is downloaded once and cached by the browser. Without it, detection fails with an explicit
          message and you can place every landmark manually — measurements work identically either way.
        </p>
      </div>
    </Panel>
  );
}
