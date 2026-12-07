import { useSettingsStore } from "@/store/settings";
import { useAnalysisStore } from "@/store/analysis";
import { toast } from "@/store/ui";
import { importAllData, type ImportConflictPolicy, type PortableExport } from "@/lib/persistence";
import { settingsFromRecords } from "@/lib/settings";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Surfaces";
import { Modal } from "@/components/ui/Overlay";

export function ImportDialog({
  pendingImport,
  onClose,
  importing,
  setImporting,
  importPolicy,
  setImportPolicy,
}: {
  pendingImport: PendingImport | null;
  onClose: () => void;
  importing: boolean;
  setImporting: (value: boolean) => void;
  importPolicy: ImportConflictPolicy;
  setImportPolicy: (value: ImportConflictPolicy) => void;
}) {
  const { replace: replaceSettings } = useSettingsStore();
  const beforeStorageChange = useAnalysisStore((s) => s.beforeStorageChange);
  const afterStorageChange = useAnalysisStore((s) => s.afterStorageChange);
  const setPendingImport = (value: PendingImport | null) => {
    if (!value) onClose();
  };
  return (
    <Modal
      open={!!pendingImport}
      onClose={() => setPendingImport(null)}
      title="Import backup"
      description={
        pendingImport
          ? `${pendingImport.fileName} — format v${pendingImport.payload.version}, ${pendingImport.payload.counts.analyses} analyses, ${pendingImport.payload.counts.images} images, ${pendingImport.payload.counts.profiles} profiles.`
          : undefined
      }
      footer={
        <>
          <Button size="sm" variant="ghost" onClick={() => setPendingImport(null)}>
            Cancel
          </Button>
          <Button
            size="sm"
            variant="primary"
            loading={importing}
            onClick={async () => {
              if (!pendingImport) return;
              setImporting(true);
              try {
                // Pending edits are written first, so the import sees them; afterwards the analysis
                // held in memory is released, because the stored copy may now be the newer one.
                await beforeStorageChange();
                const summary = await importAllData(pendingImport.payload, {
                  includeImages: true,
                  onConflict: importPolicy,
                });
                if (importPolicy === "replace") {
                  const restored = settingsFromRecords(pendingImport.payload.settings);
                  if (restored) replaceSettings(restored);
                }
                await afterStorageChange();
                setPendingImport(null);
                toast.success(
                  "Backup imported",
                  `${summary.analyses} analyses · ${summary.images} images · ${summary.profiles} profiles`,
                );
                if (summary.conflicts > 0) {
                  toast.info(
                    `${summary.conflicts} id conflict(s)`,
                    importPolicy === "skip"
                      ? "Existing records were kept; nothing was overwritten."
                      : importPolicy === "replace"
                        ? "Existing records with the same id were replaced."
                        : `${summary.copied.length} record(s) were imported as copies.`,
                  );
                }
                if (summary.skipped.length) {
                  const first = summary.skipped[0];
                  toast.warn(
                    "Some records were skipped",
                    `${summary.skipped.length} unreadable record(s), starting with ${first.kind} "${first.id}": ${first.reason}`,
                  );
                }
                if (summary.foreignOwners.length) {
                  toast.info(
                    "Imported from another owner",
                    `${summary.foreignOwners.join(", ")} — ownership is preserved as recorded in the file.`,
                  );
                }
              } catch (error) {
                toast.error("Import failed", error instanceof Error ? error.message : "Unknown error");
              } finally {
                setImporting(false);
              }
            }}
          >
            Import
          </Button>
        </>
      }
    >
      <div className="space-y-2">
        <p className="text-sm leading-relaxed text-muted">
          Some records in this file may share an id with something already in this workspace. Choose what should happen:
        </p>
        {(
          [
            {
              id: "skip" as ImportConflictPolicy,
              title: "Keep mine (recommended)",
              detail:
                "Existing records win; only new records are added. Merging someone else's backup cannot change your data.",
            },
            {
              id: "copy" as ImportConflictPolicy,
              title: "Keep both",
              detail: "Matching records are imported under new ids, including their images, so both versions survive.",
            },
            {
              id: "replace" as ImportConflictPolicy,
              title: "Replace mine",
              detail:
                "Matching records are overwritten — what restoring your own backup usually means. Settings are restored too.",
            },
          ] as const
        ).map((option) => (
          <button
            key={option.id}
            type="button"
            onClick={() => setImportPolicy(option.id)}
            className={cn(
              "w-full rounded-md border px-2.5 py-2 text-left transition-colors",
              importPolicy === option.id
                ? "border-accent/60 bg-accent/[0.07]"
                : "border-line hover:border-line/80 hover:bg-raised/40",
            )}
          >
            <div className="flex items-center gap-2">
              <span
                className={cn(
                  "h-2.5 w-2.5 rounded-full border",
                  importPolicy === option.id ? "border-accent bg-accent" : "border-line",
                )}
              />
              <span className="text-sm text-ink">{option.title}</span>
            </div>
            <p className="mt-1 pl-[18px] text-xs leading-relaxed text-faint">{option.detail}</p>
          </button>
        ))}
        {!!pendingImport?.payload.skipped.length && (
          <Callout tone="warn" title={`${pendingImport.payload.skipped.length} unreadable record(s) in this file`}>
            <span className="text-xs">{pendingImport.payload.skipped[0].reason}</span>
          </Callout>
        )}
      </div>
    </Modal>
  );
}
export type PendingImport = { fileName: string; payload: PortableExport };
