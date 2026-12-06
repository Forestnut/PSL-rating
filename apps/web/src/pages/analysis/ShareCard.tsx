import * as React from "react";
import { useParams } from "react-router";
import { Download } from "lucide-react";
import { AnalysisGuard } from "@/components/analysis/AnalysisGuard";
import { Page } from "@/components/layout/Page";
import { Glass } from "@/components/ui/Glass";
import { Button } from "@/components/ui/Button";
import { Switch } from "@/components/ui/Controls";
import { Callout } from "@/components/ui/Surfaces";
import { useActiveAnalysis, useAnalysisComputation } from "@/hooks/useAnalysisData";
import { downloadBlob, downloadText } from "@/lib/export";
import { shareCardPng, shareCardSvg } from "@/lib/shareCard";
import { toast } from "@/store/ui";

const slug = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "facelab";

const ShareCardContent = () => {
  const analysis = useActiveAnalysis();
  const computation = useAnalysisComputation();
  const [withName, setWithName] = React.useState(false);
  const [busy, setBusy] = React.useState(false);

  const svg = React.useMemo(
    () => (computation ? shareCardSvg(computation.scores, withName && analysis ? { name: analysis.name } : {}) : ""),
    [computation, analysis, withName],
  );
  const preview = React.useMemo(() => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`, [svg]);
  if (!analysis || !computation) return null;
  const base = `facelab-${withName ? slug(analysis.name) : "score"}`;

  const png = async () => {
    setBusy(true);
    try {
      downloadBlob(await shareCardPng(svg, 2), `${base}.png`);
    } catch (error) {
      toast.error("Could not make the PNG", error instanceof Error ? error.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page width="form">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Share card</h1>
        <p className="mt-1 max-w-[62ch] text-[15px] leading-relaxed text-muted">
          One image of your result to send or post. It holds numbers and words only: your photographs never leave this
          device and are not on the card.
        </p>
      </div>
      <div className="grid items-start gap-5 md:grid-cols-[minmax(0,320px)_minmax(0,1fr)]">
        <Glass refract className="space-y-4 p-4">
          <Switch
            checked={withName}
            onChange={setWithName}
            label="Put the analysis name on the card"
            description="Off by default."
          />
          <div className="flex flex-wrap gap-2">
            <Button leadingIcon={<Download className="h-4 w-4" />} onClick={png} disabled={busy}>
              Download PNG
            </Button>
            <Button variant="secondary" onClick={() => downloadText(svg, `${base}.svg`, "image/svg+xml")}>
              SVG
            </Button>
          </div>
          <Callout tone="neutral">
            A score is geometry on one photograph. Say so when you share it, and do not use it to judge anyone.
          </Callout>
        </Glass>
        <Glass className="overflow-hidden p-2" data-testid="share-card-preview">
          <img src={preview} alt="Preview of the share card" className="block w-full rounded-xl" />
        </Glass>
      </div>
    </Page>
  );
};

export default function ShareCardPage() {
  const params = useParams() as { id: string };
  return (
    <AnalysisGuard id={params.id}>
      <ShareCardContent />
    </AnalysisGuard>
  );
}
