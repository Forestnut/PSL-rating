import * as React from "react";
import { Link } from "react-router";
import { ArrowLeft, Database, Download, Lock, ShieldCheck, Trash2 } from "lucide-react";
import { Page } from "@/components/layout/Page";
import { Badge } from "@/components/ui/Indicators";
import { Callout, Panel, PanelHeader } from "@/components/ui/Surfaces";
import { pickLocale, useLocale, useLocaleStore } from "@/lib/i18n";

export default function PrivacyPage() {
  const locale = useLocale();

  React.useEffect(() => {
    useLocaleStore.getState().hydrate();
  }, []);

  return (
    <Page width="report" data-testid="privacy-page">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          to="/welcome"
          className="focusring tap-link inline-flex items-center gap-1.5 text-sm font-medium text-muted hover:text-ink"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
          <span>{pickLocale(locale, { en: "Back to landing", pl: "Powrót na stronę główną" })}</span>
        </Link>
        <Badge tone="good">{pickLocale(locale, { en: "RODO / GDPR Art. 9", pl: "RODO / GDPR art. 9" })}</Badge>
      </div>

      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
          {pickLocale(locale, { en: "Privacy & RODO Notice", pl: "Polityka prywatności i RODO" })}
        </h1>
        <p className="mt-2 max-w-2xl text-base leading-relaxed text-muted">
          {pickLocale(locale, {
            en: "FaceLab is built local-first. Your photographs and 51+ anatomical landmarks never leave this browser unless you explicitly turn on optional cloud features or external vision AI.",
            pl: "FaceLab działa przede wszystkim lokalnie. Twoje zdjęcia i ponad 51 punktów anatomicznych nigdy nie opuszczają przeglądarki, dopóki sam nie włączysz opcjonalnej chmury lub zewnętrznego AI.",
          })}
        </p>
      </div>

      <Callout
        tone="good"
        icon={<ShieldCheck className="h-4 w-4" />}
        title={pickLocale(locale, {
          en: "Zero third-party telemetry & zero ad trackers",
          pl: "Zero telemetrii firm trzecich i zero śledzenia reklamowego",
        })}
      >
        {pickLocale(locale, {
          en: "FaceLab runs no analytics scripts, no session replay, and no advertising pixels. Facial landmark detection runs locally in WebAssembly (MediaPipe 0.10.35 pinned without remote usage logging).",
          pl: "FaceLab nie używa żadnych skryptów analitycznych, nagrywania sesji ani pikseli reklamowych. Detekcja punktów działa lokalnie w WebAssembly (MediaPipe 0.10.35 przypięty bez logowania użycia).",
        })}
      </Callout>

      <Panel>
        <PanelHeader
          title={pickLocale(locale, {
            en: "1. Biometric sensitivity (Art. 9 GDPR / RODO)",
            pl: "1. Wrażliwe dane biometryczne (art. 9 RODO / GDPR)",
          })}
          dense
        />
        <div className="space-y-2.5 p-4 text-base leading-relaxed text-muted">
          <p>
            {pickLocale(locale, {
              en: "Facial photographs and derived landmark coordinates can qualify as special-category biometric data under Article 9 GDPR/RODO when processed for unique identification. FaceLab processes geometry strictly for your personal aesthetic self-study, not biometric identification.",
              pl: "Zdjęcia twarzy oraz współrzędne punktów orientacyjnych mogą stanowić szczególną kategorię danych biometrycznych w rozumieniu art. 9 RODO. FaceLab przetwarza geometrię wyłącznie na potrzeby Twojej własnej analizy estetycznej, a nie identyfikacji osób.",
            })}
          </p>
          <p>
            {pickLocale(locale, {
              en: "By default, processing happens exclusively on your own device. When you choose to upload a photo to optional cloud tables or send an image to an external AI provider, processing relies on your explicit, recorded consent (Art. 9(2)(a) GDPR/RODO).",
              pl: "Domyślnie całe przetwarzanie odbywa się wyłącznie na Twoim urządzeniu. Jeśli zdecydujesz się wysłać zdjęcie do opcjonalnej chmury lub zewnętrznego dostawcy AI, podstawą prawną jest Twoja wyraźna, odnotowana zgoda (art. 9 ust. 2 lit. a RODO).",
            })}
          </p>
        </div>
      </Panel>

      <Panel>
        <PanelHeader
          title={pickLocale(locale, {
            en: "2. Local IndexedDB vs optional Supabase cloud",
            pl: "2. Lokalne IndexedDB a opcjonalna chmura Supabase",
          })}
          dense
        />
        <div className="grid gap-4 p-4 sm:grid-cols-2">
          <div className="rounded-xl border border-line/70 bg-canvas/50 p-3.5">
            <div className="flex items-center gap-2 text-sm font-medium text-ink">
              <Database className="h-4 w-4 text-accent" aria-hidden />
              <span>{pickLocale(locale, { en: "On this device (default)", pl: "Na tym urządzeniu (domyślnie)" })}</span>
            </div>
            <p className="mt-1.5 text-sm leading-relaxed text-muted">
              {pickLocale(locale, {
                en: "All analyses, downscaled photo blobs, landmarks, profiles, and FaceGPT chats are kept in your browser's IndexedDB (`facelab`) and localStorage preferences. Interactive share cards (/share) encode scores only in the URL fragment after `#` and never touch a server.",
                pl: "Wszystkie analizy, pomniejszone zdjęcia, punkty, profile i czaty FaceGPT pozostają w bazie IndexedDB (`facelab`) oraz localStorage. Interaktywne karty (/share) zapisują wyłącznie liczby po znaku `#` w linku i nie trafiają na serwer.",
              })}
            </p>
          </div>
          <div className="rounded-xl border border-line/70 bg-canvas/50 p-3.5">
            <div className="flex items-center gap-2 text-sm font-medium text-ink">
              <Lock className="h-4 w-4 text-accent" aria-hidden />
              <span>{pickLocale(locale, { en: "Optional cloud (Supabase)", pl: "Opcjonalna chmura (Supabase)" })}</span>
            </div>
            <p className="mt-1.5 text-sm leading-relaxed text-muted">
              {pickLocale(locale, {
                en: "Only when you sign in on /account and upload to Rate Faces or Friend Groups (/groups) are compressed images (max 1280 px) stored in the private `photos` bucket and tables (`photos`, `comparisons`, `shared_sets` / `rating_sets`, `set_photos`) protected by Row-Level Security (RLS).",
                pl: "Wyłącznie gdy zalogujesz się w /account i wyślesz zdjęcie do porównań lub grup znajomych (/groups), skompresowane pliki (maks. 1280 px) trafiają do prywatnego zasobnika `photos` i tabel (`photos`, `comparisons`, `shared_sets` / `rating_sets`, `set_photos`) chronionych przez RLS.",
              })}
            </p>
          </div>
        </div>
      </Panel>

      <Panel>
        <PanelHeader
          title={pickLocale(locale, {
            en: "3. Consent & retention controls",
            pl: "3. Wymogi zgody i kontrola retencji",
          })}
          dense
        />
        <div className="space-y-2.5 p-4 text-base leading-relaxed text-muted">
          <p>
            {pickLocale(locale, {
              en: "Adding any photograph to cloud rating or a Friend Group requires affirmative confirmation that the person shown consented to that specific audience. Leaving a Friend Group immediately removes your shared photos from that set.",
              pl: "Dodanie zdjęcia do chmury lub grupy znajomych wymaga wyraźnego potwierdzenia zgody osoby ze zdjęcia dla tej konkretnej grupy. Opuszczenie grupy natychmiast usuwa z niej Twoje udostępnione zdjęcia.",
            })}
          </p>
          <p>
            {pickLocale(locale, {
              en: "In Settings → Privacy & data, you can set an automatic retention window (30, 90, or 365 days) that prunes untouched local analyses on startup, or trim older snapshots manually via Free up space.",
              pl: "W Ustawieniach → Prywatność i dane możesz ustawić automatyczną retencję (30, 90 lub 365 dni), która przy starcie usuwa nieotwierane analizy, albo ręcznie wyczyścić stare migawki narzędziem Zwolnij miejsce.",
            })}
          </p>
        </div>
      </Panel>

      <Panel>
        <PanelHeader
          title={pickLocale(locale, {
            en: "4. Your rights: full JSON export & instant erasure",
            pl: "4. Twoje prawa: pełny eksport JSON i natychmiastowe usunięcie",
          })}
          dense
        />
        <div className="space-y-3 p-4 text-base leading-relaxed text-muted">
          <div className="flex items-start gap-2.5">
            <Download className="mt-1 h-4 w-4 shrink-0 text-accent" aria-hidden />
            <p>
              {pickLocale(locale, {
                en: "Right to portability (Art. 20): Export every local analysis, image, custom metric, profile, and chat as a single portable JSON backup from Settings → Privacy & data.",
                pl: "Prawo do przenoszenia danych (art. 20): wyeksportujesz wszystkie analizy, zdjęcia, metryki, profile i czaty do jednego pliku JSON w Ustawieniach → Prywatność i dane.",
              })}
            </p>
          </div>
          <div className="flex items-start gap-2.5">
            <Trash2 className="mt-1 h-4 w-4 shrink-0 text-bad" aria-hidden />
            <p>
              {pickLocale(locale, {
                en: "Right to erasure (Art. 17): Wipe browser storage anytime with Free up space / Delete all local data. For cloud accounts, Delete account removes every file from the `photos` storage folder first and then calls the `delete_my_account` RPC to permanently erase your user record, photos rows, and votes.",
                pl: "Prawo do usunięcia danych (art. 17): w każdej chwili wyczyścisz pamięć przeglądarki (Zwolnij miejsce / Usuń wszystkie dane lokalne). W chmurze funkcja Usuń konto w /account najpierw kasuje pliki z zasobnika `photos`, a następnie wywołuje RPC `delete_my_account`, trwale kasując konto, zdjęcia i głosy.",
              })}
            </p>
          </div>
          <div className="flex flex-wrap gap-3 pt-2 text-sm font-medium">
            <Link to="/settings#privacy" className="focusring tap-link text-accent hover:underline">
              {pickLocale(locale, { en: "Open Privacy & data settings", pl: "Otwórz ustawienia prywatności" })}
            </Link>
            <Link to="/account" className="focusring tap-link text-accent hover:underline">
              {pickLocale(locale, { en: "Manage cloud account", pl: "Zarządzaj kontem w chmurze" })}
            </Link>
            <Link to="/terms" className="focusring tap-link text-muted hover:text-ink">
              {pickLocale(locale, { en: "Read Terms of Service", pl: "Przeczytaj regulamin" })}
            </Link>
          </div>
        </div>
      </Panel>
    </Page>
  );
}
