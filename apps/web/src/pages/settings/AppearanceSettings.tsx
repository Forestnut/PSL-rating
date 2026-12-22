import * as React from "react";
import { useExpertMode } from "@/hooks/useExpertMode";
import { useSettingsStore } from "@/store/settings";
import { toast } from "@/store/ui";
import { Button } from "@/components/ui/Button";
import { Panel, PanelHeader } from "@/components/ui/Surfaces";
import { Field, Select, Switch } from "@/components/ui/Controls";
import { LOCALES, LOCALE_LABELS, isLocale, pickLocale, useLocale, useLocaleStore } from "@/lib/i18n";
import { applyTheme, readTheme, saveTheme, THEMES, THEME_LABELS, isTheme, type Theme } from "@/lib/theme";

export function AppearanceSettings() {
  const expert = useExpertMode();
  const { settings, update, reset } = useSettingsStore();
  const [theme, setTheme] = React.useState<Theme>(() => readTheme());
  const locale = useLocale();
  const setLocale = useLocaleStore((s) => s.setLocale);

  React.useEffect(() => {
    useLocaleStore.getState().hydrate();
  }, []);

  return (
    <div className="space-y-3">
      <Panel>
        <PanelHeader title={pickLocale(locale, { en: "Appearance", pl: "Wygląd" })} dense />
        <div className="grid grid-cols-1 gap-3 p-3 sm:grid-cols-2">
          {expert && (
            <Field
              label={pickLocale(locale, { en: "Theme", pl: "Motyw" })}
              hint={pickLocale(locale, {
                en: "Kept in this browser only. Light is the default.",
                pl: "Zapisywany tylko w tej przeglądarce. Domyślny jest motyw jasny.",
              })}
            >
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
          )}
          <Field
            label={pickLocale(locale, { en: "Language", pl: "Język" })}
            hint={pickLocale(locale, {
              en: "Switches interface copy between English and Polish. Kept in this browser only.",
              pl: "Przełącza język interfejsu między angielskim a polskim. Zapisywane tylko w tej przeglądarce.",
            })}
          >
            <Select
              aria-label={pickLocale(locale, { en: "Language", pl: "Język" })}
              data-testid="settings-language-select"
              value={locale}
              onChange={(event) => {
                if (!isLocale(event.target.value)) return;
                setLocale(event.target.value);
              }}
            >
              {LOCALES.map((loc) => (
                <option key={loc} value={loc}>
                  {LOCALE_LABELS[loc]}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label={pickLocale(locale, { en: "Overlays", pl: "Nakładki" })}
            hint={pickLocale(locale, {
              en: "Guides and metric constructions drawn over photographs outside the editor. The editor always draws them — that is its job.",
              pl: "Linie pomocnicze i konstrukcje metryk rysowane na zdjęciach poza edytorem.",
            })}
          >
            <Switch
              checked={settings.ui.showOverlays}
              onChange={(checked) => update((draft) => void (draft.ui.showOverlays = checked))}
              label={pickLocale(locale, {
                en: "Show overlays on analysis photographs",
                pl: "Pokazuj nakładki na zdjęciach analizy",
              })}
            />
          </Field>
          <Field
            label={pickLocale(locale, { en: "Landmark labels", pl: "Etykiety punktów" })}
            hint={pickLocale(locale, {
              en: "Takes effect the next time the editor opens; the toolbar's eye button still overrides it for the session.",
              pl: "Działa przy kolejnym otwarciu edytora; przycisk oka na pasku nadpisuje to dla sesji.",
            })}
          >
            <Switch
              checked={settings.ui.showLandmarkLabels}
              onChange={(checked) => update((draft) => void (draft.ui.showLandmarkLabels = checked))}
              label={pickLocale(locale, {
                en: "Label landmarks in the editor by default",
                pl: "Domyślnie podpisuj punkty w edytorze",
              })}
            />
          </Field>
          <Field
            label={pickLocale(locale, { en: "Motion", pl: "Animacje" })}
            hint={pickLocale(locale, {
              en: "Animations shorten to almost nothing. Your operating system's own reduce-motion setting is always honoured, whatever this says.",
              pl: "Skraca animacje do minimum. Ustawienie systemu operacyjnego zawsze ma pierwszeństwo.",
            })}
          >
            <Switch
              checked={settings.ui.reduceMotion}
              onChange={(checked) => update((draft) => void (draft.ui.reduceMotion = checked))}
              label={pickLocale(locale, { en: "Reduce animations", pl: "Ogranicz animacje" })}
            />
          </Field>
          <Field
            label={pickLocale(locale, { en: "Expert mode", pl: "Tryb ekspercki" })}
            hint={pickLocale(locale, {
              en: "Off by default. Turn on to show technical diagnostics, detailed exports, and scoring profile tools.",
              pl: "Domyślnie wyłączony. Włącz, aby pokazać diagnostykę techniczną, szczegółowe eksporty i zaawansowane profile ocen.",
            })}
          >
            <div data-testid="settings-expert-mode">
              <Switch
                checked={settings.ui.expertMode}
                onChange={(checked) => update((draft) => void (draft.ui.expertMode = checked))}
                label={pickLocale(locale, {
                  en: "Show expert diagnostics and exports",
                  pl: "Pokazuj diagnostykę ekspercką i eksporty",
                })}
              />
            </div>
          </Field>
        </div>
      </Panel>

      <Panel>
        <PanelHeader
          title={pickLocale(locale, { en: "Getting started", pl: "Pierwsze kroki" })}
          subtitle={pickLocale(locale, {
            en: "The guided start appears on the dashboard while no analysis exists.",
            pl: "Przewodnik startowy pojawia się na pulpicie, gdy nie ma jeszcze analiz.",
          })}
          dense
        />
        <div className="grid grid-cols-1 gap-3 p-3 sm:grid-cols-2">
          <Field
            label={pickLocale(locale, { en: "Onboarding", pl: "Przewodnik" })}
            hint={
              settings.onboardingDismissed
                ? pickLocale(locale, {
                    en: "Hidden. It stays hidden until you open it, even after every analysis is deleted.",
                    pl: "Ukryty. Pozostanie ukryty, dopóki go nie włączysz ponownie.",
                  })
                : pickLocale(locale, {
                    en: "Shown whenever the library is empty.",
                    pl: "Pokazywany, gdy biblioteka jest pusta.",
                  })
            }
          >
            <Button
              size="xs"
              variant="secondary"
              onClick={() => update((draft) => void (draft.onboardingDismissed = false))}
            >
              {settings.onboardingDismissed
                ? pickLocale(locale, { en: "Show the guided start again", pl: "Pokaż przewodnik ponownie" })
                : pickLocale(locale, { en: "Guided start is shown", pl: "Przewodnik jest widoczny" })}
            </Button>
          </Field>
          <Field
            label={pickLocale(locale, { en: "Reset preferences", pl: "Przywróć ustawienia" })}
            hint={pickLocale(locale, {
              en: "Every preference on these tabs returns to its default. Analyses, images and profiles are untouched.",
              pl: "Wszystkie preferencje wracają do domyślnych. Analizy, zdjęcia i profile pozostają nietknięte.",
            })}
          >
            <Button
              size="xs"
              variant="ghost"
              onClick={() => {
                reset();
                toast.info(
                  pickLocale(locale, { en: "Preferences reset", pl: "Przywrócono ustawienia" }),
                  pickLocale(locale, {
                    en: "Analyses and images were not touched.",
                    pl: "Analizy i zdjęcia nie zostały zmienione.",
                  }),
                );
              }}
            >
              {pickLocale(locale, { en: "Restore defaults", pl: "Przywróć domyślne" })}
            </Button>
          </Field>
        </div>
      </Panel>
    </div>
  );
}
