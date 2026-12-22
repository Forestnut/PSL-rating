import { ImportDialog, type PendingImport } from "./ImportDialog";
import { DeleteDialog } from "./DeleteDialog";
import * as React from "react";
import { useExpertMode } from "@/hooks/useExpertMode";
import { Download, HardDrive, Trash2, Upload } from "lucide-react";
import { useSettingsStore } from "@/store/settings";
import { useAnalysisStore } from "@/store/analysis";
import { toast } from "@/store/ui";
import {
  describeStorage,
  exportAllData,
  migratePortableExport,
  type ImportConflictPolicy,
  type StorageDescription,
} from "@/lib/persistence";
import { SETTINGS_BACKUP_KEY, settingsToRecords } from "@/lib/settings";
import { downloadJson } from "@/lib/export";
import { formatRelative } from "@/lib/utils";
import { Button } from "@/components/ui/Button";
import { ConfidenceBar } from "@/components/ui/Indicators";
import { Divider, Panel, PanelHeader } from "@/components/ui/Surfaces";
import { Field, FileInput, Select, Switch } from "@/components/ui/Controls";
import { FreeUpSpace } from "@/components/settings/FreeUpSpace";

export function DataSettings() {
  const expert = useExpertMode();
  const { settings, update } = useSettingsStore();
  const beforeExport = useAnalysisStore((s) => s.beforeExport);
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const [usage, setUsage] = React.useState<{ used: number; quota: number } | null>(null);
  const [importing, setImporting] = React.useState(false);
  const [storage, setStorage] = React.useState<StorageDescription | null>(null);
  const [pendingImport, setPendingImport] = React.useState<PendingImport | null>(null);
  const [importPolicy, setImportPolicy] = React.useState<ImportConflictPolicy>("skip");
  React.useEffect(() => {
    if (typeof navigator !== "undefined" && navigator.storage?.estimate) {
      void navigator.storage
        .estimate()
        .then((estimate) => setUsage({ used: estimate.usage ?? 0, quota: estimate.quota ?? 0 }));
    }
    void describeStorage()
      .then(setStorage)
      .catch(() => setStorage(null));
  }, []);
  return (
    <>
      <div className="space-y-3">
        <Panel>
          <PanelHeader
            title="Local data"
            subtitle="Analyses, images, chats and settings live in this browser's IndexedDB."
            dense
          />
          <div className="space-y-3 p-3">
            <div className="flex items-center gap-2">
              <HardDrive className="h-3.5 w-3.5 text-faint" />
              <span className="text-sm text-muted">Storage used</span>
              <span className="numeric text-sm text-ink">
                {usage ? `${(usage.used / 1e6).toFixed(1)} MB of ${(usage.quota / 1e6).toFixed(0)} MB` : "not reported"}
              </span>
              {usage && usage.quota > 0 && (
                <span className="w-32">
                  <ConfidenceBar value={Math.min(1, usage.used / usage.quota)} />
                </span>
              )}
            </div>
            {storage && (
              <p className="numeric text-2xs text-faint">
                schema v{storage.schemaVersion} · {storage.counts.analyses} analyses · {storage.counts.images} images ·{" "}
                {storage.counts.profiles} profiles
                {storage.migratedAt ? ` · migrated ${formatRelative(storage.migratedAt)}` : ""}
              </p>
            )}
            <Divider />
            <div className="rounded border border-line/70 bg-canvas/30 px-2 py-1.5">
              <div className="text-sm text-ink">Photographs stay in this browser</div>
              <p className="mt-0.5 text-2xs leading-relaxed text-faint">
                Images are stored as local IndexedDB blobs and exposed to the UI only through short-lived object URLs.
                They are never uploaded by the measurement pipeline; only the vision features can send them, and only
                with the consent toggle above. Deleting an analysis deletes its images.
              </p>
            </div>
            <Field label="Remember conversations">
              <Switch
                checked={settings.privacy.rememberChats}
                onChange={(checked) => update((draft) => void (draft.privacy.rememberChats = checked))}
                label="Store FaceGPT chats locally"
              />
            </Field>
            <Field label="Retention" hint="Deletes analyses older than the selected window when the app starts.">
              <Select
                value={settings.privacy.retentionDays ?? "never"}
                onChange={(event) =>
                  update(
                    (draft) =>
                      void (draft.privacy.retentionDays =
                        event.target.value === "never" ? null : Number(event.target.value)),
                  )
                }
              >
                <option value="never">keep everything</option>
                <option value="30">30 days</option>
                <option value="90">90 days</option>
                <option value="365">1 year</option>
              </Select>
            </Field>
          </div>
        </Panel>

        <FreeUpSpace
          onChanged={() => {
            void describeStorage().then(setStorage);
            void navigator.storage?.estimate?.().then((e) => setUsage({ used: e.usage ?? 0, quota: e.quota ?? 0 }));
          }}
        />

        {expert && (
          <Panel>
            <PanelHeader
              title="Export & import"
              subtitle="A single JSON file contains analyses, images, profiles, chats and prompts."
              dense
            />
            <div className="flex flex-wrap gap-2 p-3">
              <Button
                size="sm"
                variant="secondary"
                leadingIcon={<Download className="h-3.5 w-3.5" />}
                onClick={async () => {
                  try {
                    // The file is read from storage, so a change still waiting to be written would be
                    // missing from it. Pending changes are written first; one that cannot be written
                    // is named instead of being left out silently.
                    const pending = await beforeExport();
                    const data = await exportAllData();
                    // Settings live in localStorage (synchronous hydration) but belong in a backup.
                    const payload = {
                      ...data,
                      settings: [
                        ...data.settings.filter((record) => record.key !== SETTINGS_BACKUP_KEY),
                        ...settingsToRecords(settings),
                      ],
                    };
                    downloadJson(payload, `facelab-backup-${new Date().toISOString().slice(0, 10)}.json`);
                    toast.success(
                      "Backup exported",
                      `Format v${payload.version} · ${payload.analyses.length} analyses · ${payload.images.length} images`,
                    );
                    if (!pending.stored) {
                      toast.warn(
                        "Some changes are not in the file",
                        `${pending.missing.slice(0, 3).join(", ")}${pending.missing.length > 3 ? "…" : ""} could not be written to local storage before the export, so the file has the last saved version.`,
                      );
                    }
                    if (payload.skipped.length) {
                      toast.warn(
                        "Some records were not exported",
                        `${payload.skipped.length} unreadable record(s) were left out: ${payload.skipped[0].reason}`,
                      );
                    }
                  } catch (error) {
                    toast.error("Export failed", error instanceof Error ? error.message : "Unknown error");
                  }
                }}
              >
                Export everything
              </Button>
              <FileInput
                variant="button"
                accept="application/json"
                label={importing ? "Importing…" : "Import backup"}
                icon={<Upload className="h-3.5 w-3.5" />}
                disabled={importing}
                onFiles={async ([file]) => {
                  setImporting(true);
                  try {
                    const text = await file.text();
                    // Validate and migrate before touching the database, so the dialog can show
                    // exactly what is in the file and a bad file never opens a transaction.
                    const payload = migratePortableExport(JSON.parse(text));
                    setImportPolicy("skip");
                    setPendingImport({ fileName: file.name, payload });
                  } catch (error) {
                    toast.error("Import failed", error instanceof Error ? error.message : "Invalid file");
                  } finally {
                    setImporting(false);
                  }
                }}
              />
              <Button
                size="sm"
                variant="danger"
                leadingIcon={<Trash2 className="h-3.5 w-3.5" />}
                onClick={() => setDeleteOpen(true)}
              >
                Delete all local data
              </Button>
            </div>
          </Panel>
        )}
      </div>
      <ImportDialog
        pendingImport={pendingImport}
        onClose={() => setPendingImport(null)}
        importing={importing}
        setImporting={setImporting}
        importPolicy={importPolicy}
        setImportPolicy={setImportPolicy}
      />
      <DeleteDialog open={deleteOpen} onClose={() => setDeleteOpen(false)} />
    </>
  );
}
