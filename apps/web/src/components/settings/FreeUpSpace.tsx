import * as React from "react";
import { HardDrive } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Checkbox, Select } from "@/components/ui/Controls";
import { Panel, PanelHeader } from "@/components/ui/Surfaces";
import { DEFAULT_KEEP_SNAPSHOTS, DEFAULT_STALE_DAYS, staleAnalyses, surplusSnapshots } from "@/lib/localCleanup";
import { useAnalysisStore } from "@/store/analysis";
import { toast } from "@/store/ui";

type Confirming = null | "snapshots" | "stale";

/** Clearing space in this browser: old snapshots, long-untouched analyses, and a request to keep the data. */
export function FreeUpSpace({ onChanged }: { onChanged?: () => void }) {
  const library = useAnalysisStore((s) => s.library);
  const trimSnapshots = useAnalysisStore((s) => s.trimSnapshots);
  const removeAnalysis = useAnalysisStore((s) => s.removeAnalysis);
  const [days, setDays] = React.useState(String(DEFAULT_STALE_DAYS));
  const [confirming, setConfirming] = React.useState<Confirming>(null);
  const [busy, setBusy] = React.useState(false);
  const [unchecked, setUnchecked] = React.useState<Set<string>>(new Set());
  const [persisted, setPersisted] = React.useState<boolean | null>(null);

  React.useEffect(() => {
    void navigator.storage?.persisted?.().then(setPersisted);
  }, []);

  const surplus = surplusSnapshots(library, DEFAULT_KEEP_SNAPSHOTS);
  const stale = React.useMemo(() => staleAnalyses(library, Number(days), Date.now()), [library, days]);
  const chosen = stale.filter((a) => !unchecked.has(a.id));

  const run = async (work: () => Promise<string>) => {
    setBusy(true);
    try {
      toast.success(await work());
      onChanged?.();
    } catch (error) {
      toast.error("Could not free space", error instanceof Error ? error.message : "Unknown error");
    } finally {
      setBusy(false);
      setConfirming(null);
    }
  };

  const confirmRow = (text: string, action: () => void) => (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-sm text-muted">{text}</span>
      <Button size="xs" variant="danger" disabled={busy} onClick={action}>
        Yes, delete
      </Button>
      <Button size="xs" variant="ghost" onClick={() => setConfirming(null)}>
        Cancel
      </Button>
    </div>
  );

  return (
    <Panel>
      <PanelHeader
        title="Free up space"
        subtitle="Everything FaceLab stores stays in this browser. Export a backup below first if unsure."
        dense
      />
      <div className="space-y-4 p-3">
        <div className="space-y-1.5">
          <div className="text-sm text-ink">Old snapshots</div>
          <p className="text-2xs text-faint">
            Each snapshot is a saved copy of the results. Keeps the newest {DEFAULT_KEEP_SNAPSHOTS} per analysis.
          </p>
          {confirming === "snapshots" ? (
            confirmRow(
              `Delete ${surplus} old snapshots?`,
              () => void run(async () => `Deleted ${await trimSnapshots(DEFAULT_KEEP_SNAPSHOTS)} snapshots`),
            )
          ) : (
            <Button size="sm" disabled={busy || surplus === 0} onClick={() => setConfirming("snapshots")}>
              {surplus === 0 ? "No old snapshots" : `Delete ${surplus} old snapshots`}
            </Button>
          )}
        </div>

        <div className="space-y-1.5">
          <div className="text-sm text-ink">Analyses you have not changed for a while</div>
          <div className="flex items-center gap-2">
            <Select
              aria-label="Not changed for"
              value={days}
              onChange={(e) => {
                setDays(e.target.value);
                setUnchecked(new Set());
                setConfirming(null);
              }}
            >
              <option value="30">30 days</option>
              <option value="90">90 days</option>
              <option value="180">180 days</option>
              <option value="365">1 year</option>
            </Select>
            <span className="text-sm text-muted">{stale.length} found</span>
          </div>
          {stale.length > 0 && (
            <ul className="max-h-40 space-y-1 overflow-auto rounded border border-line/70 p-2">
              {stale.map((a) => (
                <li key={a.id}>
                  <Checkbox
                    checked={!unchecked.has(a.id)}
                    onChange={(on) =>
                      setUnchecked((prev) => {
                        const next = new Set(prev);
                        if (on) next.delete(a.id);
                        else next.add(a.id);
                        return next;
                      })
                    }
                    label={`${a.name || "Untitled"} · ${new Date(a.updatedAt).toLocaleDateString()}`}
                  />
                </li>
              ))}
            </ul>
          )}
          {confirming === "stale" ? (
            confirmRow(
              `Delete ${chosen.length} analyses and their photographs? This cannot be undone.`,
              () =>
                void run(async () => {
                  for (const a of chosen) await removeAnalysis(a.id);
                  return `Deleted ${chosen.length} analyses`;
                }),
            )
          ) : (
            <Button size="sm" disabled={busy || chosen.length === 0} onClick={() => setConfirming("stale")}>
              Delete {chosen.length} selected
            </Button>
          )}
        </div>

        {typeof navigator !== "undefined" && navigator.storage?.persist && (
          <div className="space-y-1.5">
            <div className="text-sm text-ink">Keep my data</div>
            <p className="text-2xs text-faint">
              Browsers may clear stored data when the disk is full. Ask this browser to keep it. It may refuse.
            </p>
            {persisted ? (
              <span className="inline-flex items-center gap-1.5 text-sm text-muted">
                <HardDrive className="h-3.5 w-3.5" /> The browser has promised to keep your data.
              </span>
            ) : (
              <Button
                size="sm"
                onClick={() =>
                  void navigator.storage.persist().then((ok) => {
                    setPersisted(ok);
                    if (!ok) toast.warn("The browser declined", "Make a backup export from time to time instead.");
                  })
                }
              >
                Ask the browser to keep my data
              </Button>
            )}
          </div>
        )}
      </div>
    </Panel>
  );
}
