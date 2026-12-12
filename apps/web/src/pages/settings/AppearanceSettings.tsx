import * as React from "react";
import { useSettingsStore } from "@/store/settings";
import { toast } from "@/store/ui";
import { Button } from "@/components/ui/Button";
import { Panel, PanelHeader } from "@/components/ui/Surfaces";
import { Field, Select, Switch } from "@/components/ui/Controls";
import { applyTheme, readTheme, saveTheme, THEMES, THEME_LABELS, isTheme, type Theme } from "@/lib/theme";

export function AppearanceSettings() {
  const { settings, update, reset } = useSettingsStore();
  const [theme, setTheme] = React.useState<Theme>(() => readTheme());
  return (
    <div className="space-y-3">
      <Panel>
        <PanelHeader title="Appearance" dense />
        <div className="grid grid-cols-1 gap-3 p-3 sm:grid-cols-2">
          <Field label="Theme" hint="Kept in this browser only. Light is the default.">
            <Select
              value={theme}
              onChange={(event) => {
                if (!isTheme(event.target.value)) return;
                setTheme(event.target.value);
                saveTheme(event.target.value);
                applyTheme(event.target.value);
              }}
            >
              {THEMES.map((t) => (
                <option key={t} value={t}>
                  {THEME_LABELS[t]}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label="Overlays"
            hint="Guides and metric constructions drawn over photographs outside the editor. The editor always draws them — that is its job."
          >
            <Switch
              checked={settings.ui.showOverlays}
              onChange={(checked) => update((draft) => void (draft.ui.showOverlays = checked))}
              label="Show overlays on analysis photographs"
            />
          </Field>
          <Field
            label="Landmark labels"
            hint="Takes effect the next time the editor opens; the toolbar's eye button still overrides it for the session."
          >
            <Switch
              checked={settings.ui.showLandmarkLabels}
              onChange={(checked) => update((draft) => void (draft.ui.showLandmarkLabels = checked))}
              label="Label landmarks in the editor by default"
            />
          </Field>
          <Field
            label="Motion"
            hint="Animations shorten to almost nothing. Your operating system's own reduce-motion setting is always honoured, whatever this says."
          >
            <Switch
              checked={settings.ui.reduceMotion}
              onChange={(checked) => update((draft) => void (draft.ui.reduceMotion = checked))}
              label="Reduce animations"
            />
          </Field>
        </div>
      </Panel>

      <Panel>
        <PanelHeader
          title="Getting started"
          subtitle="The guided start appears on the dashboard while no analysis exists."
          dense
        />
        <div className="grid grid-cols-1 gap-3 p-3 sm:grid-cols-2">
          <Field
            label="Onboarding"
            hint={
              settings.onboardingDismissed
                ? "Hidden. It stays hidden until you open it, even after every analysis is deleted."
                : "Shown whenever the library is empty."
            }
          >
            <Button
              size="xs"
              variant="secondary"
              onClick={() => update((draft) => void (draft.onboardingDismissed = false))}
            >
              {settings.onboardingDismissed ? "Show the guided start again" : "Guided start is shown"}
            </Button>
          </Field>
          <Field
            label="Reset preferences"
            hint="Every preference on these tabs returns to its default. Analyses, images and profiles are untouched."
          >
            <Button
              size="xs"
              variant="ghost"
              onClick={() => {
                reset();
                toast.info("Preferences reset", "Analyses and images were not touched.");
              }}
            >
              Restore defaults
            </Button>
          </Field>
        </div>
      </Panel>
    </div>
  );
}
