import * as React from "react";
import { Link } from "react-router";
import { ArrowLeft, FlaskConical } from "lucide-react";
import { MeshSandbox } from "@/components/sandbox/MeshSandbox";
import { Badge } from "@/components/ui/Indicators";
import { pickLocale, useLocale } from "@/lib/i18n";

export default function MeshSandboxPreviewPage() {
  const locale = useLocale();
  const L = <T,>(en: T, pl: T): T => pickLocale(locale, { en, pl });

  React.useEffect(() => {
    const previous = document.title;
    document.title = pickLocale(locale, {
      en: "3D Mesh Sandbox Preview | FaceLab",
      pl: "Sandbox siatki 3D | FaceLab",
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
              <FlaskConical className="h-3 w-3" aria-hidden />
              {L("Dev / Preview", "Dev / Podgląd")}
            </Badge>
            <Badge tone="neutral">{L("Isolated sandbox", "Izolowany sandbox")}</Badge>
          </div>
          <h1 className="text-xl font-semibold tracking-tight text-ink sm:text-2xl">
            {L("3D Mesh Sandbox", "Sandbox siatki 3D")}
          </h1>
          <p className="max-w-2xl text-sm text-muted">
            {L(
              "Local preview route for inspecting .ply / .glb reconstructions (such as UVFaceFusion result.ply) with geometry diagnostics, render modes, camera presets, PNG screenshots, and an optional 16-view .zip inspector.",
              "Lokalny ekran podglądu do inspekcji modeli .ply / .glb (np. result.ply z UVFaceFusion) z diagnostyką siatki, trybami widoku, presetami kamery, zrzutem PNG oraz opcjonalnym inspektorem paczki .zip (16 widoków).",
            )}
          </p>
        </div>

        <nav aria-label={L("Preview navigation", "Nawigacja podglądu")} className="flex flex-wrap items-center gap-2">
          <Link
            to="/new"
            className="focusring inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-raised px-3 text-xs font-medium text-ink transition-colors hover:border-faint/60"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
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

      <MeshSandbox />
    </div>
  );
}
