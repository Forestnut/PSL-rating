import * as React from "react";
import { Link } from "react-router";
import { ArrowLeft, FlaskConical } from "lucide-react";
import { Capture16Studio } from "@/components/capture16/Capture16Studio";
import { Badge } from "@/components/ui/Indicators";
import { pickLocale, useLocale } from "@/lib/i18n";

export default function Capture16PreviewPage() {
  const locale = useLocale();
  const L = <T,>(en: T, pl: T): T => pickLocale(locale, { en, pl });
  const [lastHandoff, setLastHandoff] = React.useState<string | null>(null);

  React.useEffect(() => {
    const previous = document.title;
    document.title = pickLocale(locale, {
      en: "16-Frame 3D Capture Preview | FaceLab",
      pl: "Podgląd przechwytywania 16 klatek 3D | FaceLab",
    });
    return () => {
      document.title = previous;
    };
  }, [locale]);

  return (
    <div className="mx-auto w-full max-w-6xl space-y-4 px-4 py-4 sm:px-6 sm:py-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="accent">
              <FlaskConical className="h-3 w-3" aria-hidden="true" />
              {L("Dev / Preview", "Dev / Podgląd")}
            </Badge>
            <Badge tone="neutral">{L("Isolated from /new", "Izolowany od /new")}</Badge>
          </div>
          <h1 className="text-xl font-semibold tracking-tight text-ink sm:text-2xl">
            {L("16-Frame Guided 3D Capture", "Kierowane przechwytywanie 16 klatek 3D")}
          </h1>
          <p className="max-w-2xl text-sm text-muted">
            {L(
              "Standalone preview route for collecting 16 square 512×512 PNG views (left profile → front → right profile) with neutral expression checks, frame preview grid, and ZIP / Blob[] export for a future 3D worker.",
              "Izolowany ekran podglądu do zbierania 16 kwadratowych klatek PNG 512×512 (lewy profil → przód → prawy profil) z kontrolą neutralnej miny, siatką podglądu i eksportem ZIP / Blob[] pod przyszły worker 3D.",
            )}
          </p>
        </div>

        <nav aria-label={L("Preview navigation", "Nawigacja podglądu")} className="flex flex-wrap items-center gap-2">
          <Link
            to="/new"
            className="focusring inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-raised px-3 text-xs font-medium text-ink transition-colors hover:border-faint/60"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            {L("Back to /new", "Wróć do /new")}
          </Link>
          <Link
            to="/app"
            className="focusring inline-flex h-8 items-center rounded-lg border border-line bg-panel px-3 text-xs font-medium text-muted transition-colors hover:text-ink"
          >
            {L("Dashboard", "Pulpit")}
          </Link>
        </nav>
      </div>

      {lastHandoff && (
        <div
          role="status"
          className="rounded-xl border border-good/30 bg-good/10 px-3.5 py-2 text-xs font-medium text-good"
        >
          {lastHandoff}
        </div>
      )}

      <Capture16Studio
        onBlobsReady={({ blobs, totalBytes }) => {
          setLastHandoff(
            L(
              `Blob handoff ready: ${blobs.length} PNG views (${(totalBytes / (1024 * 1024)).toFixed(2)} MB).`,
              `Przekazano bloby: ${blobs.length} klatek PNG (${(totalBytes / (1024 * 1024)).toFixed(2)} MB).`,
            ),
          );
        }}
        onZipExported={({ filename, fileCount }) => {
          setLastHandoff(
            L(
              `Exported ZIP archive: ${filename} (${fileCount} entries).`,
              `Wyeksportowano archiwum ZIP: ${filename} (${fileCount} plików).`,
            ),
          );
        }}
      />
    </div>
  );
}
