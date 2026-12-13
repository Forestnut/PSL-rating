import * as React from "react";
import { Link } from "react-router";
import { AlertTriangle, ArrowLeft, Scale, Shield } from "lucide-react";
import { Page } from "@/components/layout/Page";
import { Badge } from "@/components/ui/Indicators";
import { Callout, Panel, PanelHeader } from "@/components/ui/Surfaces";
import { pickLocale, useLocale, useLocaleStore } from "@/lib/i18n";

export default function TermsPage() {
  const locale = useLocale();

  React.useEffect(() => {
    useLocaleStore.getState().hydrate();
  }, []);

  return (
    <Page width="report" data-testid="terms-page">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          to="/welcome"
          className="focusring tap-link inline-flex items-center gap-1.5 text-sm font-medium text-muted hover:text-ink"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
          <span>{pickLocale(locale, { en: "Back to landing", pl: "Powrót na stronę główną" })}</span>
        </Link>
        <Badge tone="warn">{pickLocale(locale, { en: "18+ Only · Non-medical", pl: "Tylko 18+ · Niemedyczne" })}</Badge>
      </div>

      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
          {pickLocale(locale, { en: "Terms of Service", pl: "Regulamin usługi (Terms of Service)" })}
        </h1>
        <p className="mt-2 max-w-2xl text-base leading-relaxed text-muted">
          {pickLocale(locale, {
            en: "Please read these rules before using FaceLab. By running an analysis or creating an optional cloud account, you confirm that you meet the 18+ age requirement and agree to these terms.",
            pl: "Przeczytaj te zasady przed rozpoczęciem pracy z FaceLab. Wykonując analizę lub zakładając opcjonalne konto, potwierdzasz ukończenie 18 lat oraz akceptujesz regulamin.",
          })}
        </p>
      </div>

      <Callout
        tone="warn"
        icon={<AlertTriangle className="h-4 w-4" />}
        title={pickLocale(locale, {
          en: "18+ age requirement & strictly non-medical nature",
          pl: "Wymóg ukończenia 18 lat i charakter wyłącznie niemedyczny",
        })}
      >
        {pickLocale(locale, {
          en: "FaceLab is strictly for adults (18 years or older). It is an experimental facial anthropometry and aesthetic self-study tool — it is NOT a medical device, does not diagnose health conditions, and does not provide clinical, surgical, or psychological advice.",
          pl: "FaceLab jest przeznaczony wyłącznie dla osób pełnoletnich (18+). Jest to eksperymentalne narzędzie do antropometrii i samooceny estetycznej — NIE jest wyrobem medycznym, nie stawia diagnoz i nie stanowi porady lekarskiej ani chirurgicznej.",
        })}
      </Callout>

      <Panel>
        <PanelHeader
          title={pickLocale(locale, {
            en: "1. Eligibility (18+) & responsible self-study",
            pl: "1. Wiek (18+) i odpowiedzialne korzystanie",
          })}
          dense
        />
        <div className="space-y-2.5 p-4 text-base leading-relaxed text-muted">
          <p>
            {pickLocale(locale, {
              en: "You must be at least 18 years old (or the age of legal majority in your country) to use FaceLab, upload photographs, or join Friend Groups. Do not upload, analyze, or share photographs of minors.",
              pl: "Aby korzystać z FaceLab, wgrywać zdjęcia lub dołączać do grup znajomych, musisz mieć ukończone 18 lat (lub osiągnąć pełnoletniość w swojej jurysdykcji). Zabrania się wgrywania, analizowania i udostępniania zdjęć osób niepełnoletnich.",
            })}
          </p>
          <p>
            {pickLocale(locale, {
              en: "Numeric scores (including PSL projections) represent agreement with an explicit, configurable geometric model and carry stated uncertainty. They never measure human worth.",
              pl: "Wyniki liczbowe (w tym projekcje PSL) oznaczają jedynie zgodność z wybranym modelem geometrycznym i mają podany przedział niepewności. Nigdy nie określają wartości człowieka.",
            })}
          </p>
        </div>
      </Panel>

      <Panel>
        <PanelHeader
          title={pickLocale(locale, {
            en: "2. Image consent & copyright rules",
            pl: "2. Zgoda na wizerunek i prawa autorskie",
          })}
          dense
        />
        <div className="space-y-2.5 p-4 text-base leading-relaxed text-muted">
          <p>
            {pickLocale(locale, {
              en: "You retain full responsibility for any photograph you import into the browser or upload to optional cloud storage. You may analyze or upload only photographs of yourself or individuals who gave you explicit, informed permission, and only where you hold the necessary copyright or license.",
              pl: "Ponosisz pełną odpowiedzialność za każde zdjęcie wczytane do przeglądarki lub wysłane do chmury. Możesz analizować i wysyłać wyłącznie własne zdjęcia albo fotografie osób, które wyraziły na to świadomą, wyraźną zgodę, posiadając pełne prawa do użycia pliku.",
            })}
          </p>
          <p>
            {pickLocale(locale, {
              en: "Non-consensual imagery, harassment, hate content, or impersonation in Friend Groups or Rate Faces is strictly prohibited and results in immediate removal of the content and account termination.",
              pl: "Publikowanie zdjęć bez zgody, nękanie, mowę nienawiści lub podszywanie się w grupach znajomych traktujemy jako ciężkie naruszenie skutkujące natychmiastowym usunięciem treści i konta.",
            })}
          </p>
        </div>
      </Panel>

      <Panel>
        <PanelHeader
          title={pickLocale(locale, {
            en: "3. Free non-commercial preview & availability",
            pl: "3. Darmowy podgląd niekomercyjny i dostępność",
          })}
          dense
        />
        <div className="space-y-2.5 p-4 text-base leading-relaxed text-muted">
          <p>
            {pickLocale(locale, {
              en: "The current hosted alpha preview operates on free-tier infrastructure for personal, non-commercial evaluation. Features are provided as-is without uptime guarantees; please export regular JSON backups from Settings → Privacy & data.",
              pl: "Obecna publiczna wersja alfa działa na darmowej infrastrukturze wyłącznie do użytku osobistego i niekomercyjnego. Usługa jest dostarczana w stanie takim, w jakim się znajduje, bez gwarancji SLA — zalecamy regularny eksport kopii JSON w Ustawieniach.",
            })}
          </p>
          <p>
            {pickLocale(locale, {
              en: "Commercial plans (Cloud Pro) with paid subscriptions, SLA, and expanded cloud storage are planned separately and are not active on this preview.",
              pl: "Komercyjne plany (Cloud Pro) z płatnymi subskrypcjami i rozszerzonym miejscem w chmurze stanowią osobny etap wdrożenia i nie są jeszcze aktywne.",
            })}
          </p>
        </div>
      </Panel>

      <Panel>
        <PanelHeader
          title={pickLocale(locale, {
            en: "4. Governing law, disputes & contact",
            pl: "4. Spory, prawo właściwe i kontakt",
          })}
          dense
        />
        <div className="space-y-3 p-4 text-base leading-relaxed text-muted">
          <div className="flex items-start gap-2.5">
            <Scale className="mt-1 h-4 w-4 shrink-0 text-accent" aria-hidden />
            <p>
              {pickLocale(locale, {
                en: "For users in the European Union and Poland, mandatory consumer protection and RODO/GDPR data protection rights always apply. Please contact the project maintainer via the repository issue channel or account support email before initiating formal claims so we can resolve data or content requests promptly.",
                pl: "Dla użytkowników z Polski i Unii Europejskiej obowiązują bezwzględne przepisy ochrony konsumenta oraz RODO. W sprawach usunięcia treści, naruszeń wizerunku lub sporów prosimy o kontakt przez kanał zgłoszeń projektu lub adres wsparcia konta przed wszczęciem formalnych roszczeń.",
              })}
            </p>
          </div>
          <div className="flex items-start gap-2.5">
            <Shield className="mt-1 h-4 w-4 shrink-0 text-good" aria-hidden />
            <p>
              {pickLocale(locale, {
                en: "Data handling, biometric privacy rules, and instant account deletion are detailed in our Privacy & RODO Notice.",
                pl: "Szczegóły przetwarzania danych, ochrony biometrii oraz natychmiastowego usuwania konta opisuje nasza Polityka prywatności i RODO.",
              })}
            </p>
          </div>
          <div className="flex flex-wrap gap-3 pt-2 text-sm font-medium">
            <Link to="/privacy" className="focusring tap-link text-accent hover:underline">
              {pickLocale(locale, { en: "Read Privacy & RODO Notice", pl: "Przeczytaj Politykę prywatności i RODO" })}
            </Link>
            <Link to="/account" className="focusring tap-link text-muted hover:text-ink">
              {pickLocale(locale, { en: "Account & deletion", pl: "Konto i usuwanie danych" })}
            </Link>
          </div>
        </div>
      </Panel>
    </Page>
  );
}
