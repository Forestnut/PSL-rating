/**
 * Isolated 3D mesh sandbox UI built on top of `MeshLabViewer`.
 *
 * Supports dragging/picking `.ply` or `.glb` models, inspecting optional 16-view `.zip` bundles
 * (thumbnails + `manifest.json`), diagnostics (vertex/face counts, bounding box, attributes),
 * render mode switches, quick camera presets, reset, and PNG screenshot export — all locally
 * in the browser without uploading files.
 */
import * as React from "react";
import { Link, useSearchParams } from "react-router";
import {
  AlertTriangle,
  ArrowLeft,
  Box,
  Camera,
  CheckCircle2,
  ChevronDown,
  FileJson,
  Image as ImageIcon,
  Layers,
  RotateCcw,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { loadSandboxHandoffModel, type StoredRecon3dModel } from "@/lib/recon3dStorage";
import {
  MeshLabViewer,
  type MeshLabCamera,
  type MeshLabRenderMode,
  type MeshLabViewerHandle,
} from "@/components/results/MeshLabViewer";
import { parseMeshModel, type LoadedMeshModel } from "@/components/results/meshModelLoader";
import { Button } from "@/components/ui/Button";
import { FileInput } from "@/components/ui/Controls";
import { CopyButton } from "@/components/ui/CopyButton";
import { Badge } from "@/components/ui/Indicators";
import { Callout, EmptyState, Panel, PanelHeader } from "@/components/ui/Surfaces";
import { pickLocale, useLocale } from "@/lib/i18n";
import {
  DEFAULT_SANDBOX_CAMERA,
  MAX_MESH_FILE_BYTES,
  MAX_ZIP_FILE_BYTES,
  MESH_SANDBOX_PRESETS,
  SANDBOX_RENDER_MODES,
  buildSampleHeadPly,
  buildScreenshotFilename,
  classifySandboxFile,
  describeMeshSandboxError,
  formatByteSize,
  formatDimension,
  summarizeMeshDiagnostics,
  type MeshDiagnosticsSummary,
} from "@/lib/meshSandbox";
import { cn } from "@/lib/utils";
import { inspectViewBundleZip, type BundleImageItem, type ViewBundleInspection } from "@/lib/zipInspector";

export interface MeshSandboxLoadedState {
  buffer: ArrayBuffer;
  model: LoadedMeshModel;
  fileName: string;
  fileSizeBytes: number;
  parseMs: number | null;
}

export interface MeshSandboxProps {
  /** Optional initial loaded mesh in Slot A (handy for deterministic SSR tests). */
  initialMesh?: MeshSandboxLoadedState | null;
  /** Optional initial loaded mesh in Slot B for A/B comparison tests. */
  initialMeshB?: MeshSandboxLoadedState | null;
  /** Optional initial ZIP inspection payload (handy for deterministic SSR tests). */
  initialBundle?: { fileName: string; inspection: ViewBundleInspection } | null;
  /** Optional worker reconstruction telemetry metadata (e.g. from Capture16 handoff). */
  initialWorkerMeta?: Omit<StoredRecon3dModel, "buffer" | "analysisId"> | null;
}

type SandboxSlotId = "A" | "B";

interface ViewerErrorBoundaryState {
  error: string | null;
}

class MeshViewerErrorBoundary extends React.Component<
  { children: React.ReactNode; onReset: () => void; resetLabel: string; errorTitle: string },
  ViewerErrorBoundaryState
> {
  state: ViewerErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: unknown): ViewerErrorBoundaryState {
    return {
      error: error instanceof Error ? error.message : "Unexpected rendering error.",
    };
  }

  render() {
    if (this.state.error) {
      return (
        <Panel className="p-5">
          <Callout tone="bad" icon={<AlertTriangle className="h-4 w-4" aria-hidden />} title={this.props.errorTitle}>
            <div className="space-y-3">
              <p className="text-sm text-ink">{this.state.error}</p>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  this.setState({ error: null });
                  this.props.onReset();
                }}
                leadingIcon={<RotateCcw className="h-3.5 w-3.5" aria-hidden />}
              >
                {this.props.resetLabel}
              </Button>
            </div>
          </Callout>
        </Panel>
      );
    }
    return this.props.children;
  }
}

function isCameraNear(a: MeshLabCamera, b: MeshLabCamera): boolean {
  return Math.abs(a.yaw - b.yaw) <= 1 && Math.abs(a.pitch - b.pitch) <= 1 && Math.abs(a.zoom - b.zoom) <= 0.05;
}

function formatRatio(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  return value.toFixed(2);
}

function formatSignedDelta(value: number | null, digits = 2, suffix = ""): string {
  if (value === null || !Number.isFinite(value)) return "—";
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(digits)}${suffix}`;
}

function createObjectUrlSafe(bytes: Uint8Array<ArrayBuffer>, mimeType: string): string | null {
  if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return null;
  try {
    const blob = new Blob([bytes], { type: mimeType });
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}

export const MeshSandbox = ({
  initialMesh = null,
  initialMeshB = null,
  initialBundle = null,
  initialWorkerMeta = null,
}: MeshSandboxProps) => {
  const [searchParams] = useSearchParams();
  const locale = useLocale();
  const L = <T,>(en: T, pl: T): T => pickLocale(locale, { en, pl });

  const viewerRef = React.useRef<MeshLabViewerHandle>(null);
  const meshInputRef = React.useRef<HTMLInputElement>(null);
  const slotBInputRef = React.useRef<HTMLInputElement>(null);
  const zipInputRef = React.useRef<HTMLInputElement>(null);
  const dragDepthRef = React.useRef(0);
  const handoffCheckedRef = React.useRef(false);

  const [slots, setSlots] = React.useState<{ A: MeshSandboxLoadedState | null; B: MeshSandboxLoadedState | null }>({
    A: initialMesh,
    B: initialMeshB,
  });
  const [activeSlot, setActiveSlot] = React.useState<SandboxSlotId>("A");
  const meshState = slots[activeSlot];
  const otherSlotId: SandboxSlotId = activeSlot === "A" ? "B" : "A";
  const otherMeshState = slots[otherSlotId];

  const [bundleState, setBundleState] = React.useState<{ fileName: string; inspection: ViewBundleInspection } | null>(
    initialBundle,
  );
  const [selectedImageName, setSelectedImageName] = React.useState<string | null>(null);
  const [thumbnailUrls, setThumbnailUrls] = React.useState<Record<string, string>>({});

  const [mode, setMode] = React.useState<MeshLabRenderMode>(initialMesh?.model.colors ? "textured" : "clay");
  const [camera, setCamera] = React.useState<MeshLabCamera>(DEFAULT_SANDBOX_CAMERA);
  const [isDragging, setIsDragging] = React.useState(false);
  const [busy, setBusy] = React.useState<"mesh" | "zip" | null>(null);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [statusNotice, setStatusNotice] = React.useState<string | null>(null);
  const [workerMeta, setWorkerMeta] = React.useState<Omit<StoredRecon3dModel, "buffer" | "analysisId"> | null>(
    initialWorkerMeta,
  );
  const [availableHandoff, setAvailableHandoff] = React.useState<StoredRecon3dModel | null>(null);

  // Build and revoke blob URLs for ZIP thumbnails cleanly on bundle change or unmount.
  React.useEffect(() => {
    if (!bundleState) {
      setThumbnailUrls({});
      setSelectedImageName(null);
      return;
    }
    const created: string[] = [];
    const nextMap: Record<string, string> = {};
    for (const img of bundleState.inspection.images) {
      const url = createObjectUrlSafe(img.bytes, img.mimeType);
      if (url) {
        created.push(url);
        nextMap[img.name] = url;
      }
    }
    setThumbnailUrls(nextMap);
    setSelectedImageName(null);
    return () => {
      if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
        for (const url of created) {
          URL.revokeObjectURL(url);
        }
      }
    };
  }, [bundleState]);

  const diagnostics = React.useMemo<MeshDiagnosticsSummary | null>(() => {
    if (!meshState) return null;
    return summarizeMeshDiagnostics(meshState.model, {
      fileName: meshState.fileName,
      fileSizeBytes: meshState.fileSizeBytes,
      parseMs: meshState.parseMs,
    });
  }, [meshState]);

  const otherDiagnostics = React.useMemo<MeshDiagnosticsSummary | null>(() => {
    if (!otherMeshState) return null;
    return summarizeMeshDiagnostics(otherMeshState.model, {
      fileName: otherMeshState.fileName,
      fileSizeBytes: otherMeshState.fileSizeBytes,
      parseMs: otherMeshState.parseMs,
    });
  }, [otherMeshState]);

  const loadMeshBuffer = React.useCallback(
    (
      buffer: ArrayBuffer,
      fileName: string,
      fileSizeBytes: number,
      formatHint?: "ply" | "glb",
      targetSlot: SandboxSlotId = activeSlot,
      preserveCamera = false,
    ) => {
      const startedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
      const model = parseMeshModel(buffer, formatHint);
      const endedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
      const parseMs = Math.max(0, endedAt - startedAt);
      const loaded: MeshSandboxLoadedState = {
        buffer,
        model,
        fileName,
        fileSizeBytes,
        parseMs,
      };
      setSlots((prev) => ({ ...prev, [targetSlot]: loaded }));
      setActiveSlot(targetSlot);
      if (!preserveCamera) {
        setCamera(DEFAULT_SANDBOX_CAMERA);
      }
      setMode(model.colors ? "textured" : "clay");
      setErrorMessage(null);
      setStatusNotice(
        pickLocale(locale, {
          en: `Slot ${targetSlot}: loaded ${fileName} (${model.vertexCount.toLocaleString()} vertices, ${model.triangleCount.toLocaleString()} faces).`,
          pl: `Slot ${targetSlot}: wczytano ${fileName} (${model.vertexCount.toLocaleString()} wierzchołków, ${model.triangleCount.toLocaleString()} ścianek).`,
        }),
      );
    },
    [locale, activeSlot],
  );

  const applyHandoffModel = React.useCallback(
    (stored: StoredRecon3dModel) => {
      try {
        const name =
          stored.fileName || (stored.colored ? `result_colored.${stored.format}` : `result.${stored.format}`);
        loadMeshBuffer(stored.buffer, name, stored.buffer.byteLength, stored.format, "A", false);
        const { buffer: _buf, analysisId: _id, ...meta } = stored;
        void _buf;
        void _id;
        setWorkerMeta(meta);
        setAvailableHandoff(null);
      } catch (err) {
        setErrorMessage(describeMeshSandboxError(err, locale));
      }
    },
    [loadMeshBuffer, locale],
  );

  // Automatically load the latest worker-reconstructed model when redirected from /preview/capture-16.
  React.useEffect(() => {
    if (handoffCheckedRef.current || initialMesh) return;
    handoffCheckedRef.current = true;
    const fromCapture = searchParams.get("source") === "capture16";
    let cancelled = false;
    void loadSandboxHandoffModel().then((stored) => {
      if (cancelled || !stored || stored.buffer.byteLength === 0) return;
      if (fromCapture) {
        applyHandoffModel(stored);
      } else {
        setAvailableHandoff(stored);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [initialMesh, searchParams, applyHandoffModel]);

  const handleLoadMeshFile = React.useCallback(
    async (file: File, targetSlot: SandboxSlotId = activeSlot, preserveCamera = false) => {
      const kind = classifySandboxFile(file.name);
      if (kind !== "ply" && kind !== "glb") {
        setErrorMessage(describeMeshSandboxError(new Error("unsupported file"), locale));
        return;
      }
      if (file.size === 0) {
        setErrorMessage(describeMeshSandboxError(new Error("empty (0 bytes)"), locale));
        return;
      }
      if (file.size > MAX_MESH_FILE_BYTES) {
        setErrorMessage(
          describeMeshSandboxError(
            new Error(`File exceeds maximum preview size (${Math.round(MAX_MESH_FILE_BYTES / (1024 * 1024))} MB).`),
            locale,
          ),
        );
        return;
      }
      setBusy("mesh");
      try {
        const buffer = await file.arrayBuffer();
        loadMeshBuffer(buffer, file.name, file.size, kind, targetSlot, preserveCamera);
      } catch (err) {
        setErrorMessage(describeMeshSandboxError(err, locale));
      } finally {
        setBusy(null);
      }
    },
    [loadMeshBuffer, locale, activeSlot],
  );

  const handleLoadZipFile = React.useCallback(
    async (file: File) => {
      if (classifySandboxFile(file.name) !== "zip") {
        setErrorMessage(describeMeshSandboxError(new Error("unsupported file"), locale));
        return;
      }
      if (file.size === 0) {
        setErrorMessage(describeMeshSandboxError(new Error("empty (0 bytes)"), locale));
        return;
      }
      if (file.size > MAX_ZIP_FILE_BYTES) {
        setErrorMessage(
          describeMeshSandboxError(
            new Error(`ZIP file exceeds maximum preview size (${Math.round(MAX_ZIP_FILE_BYTES / (1024 * 1024))} MB).`),
            locale,
          ),
        );
        return;
      }
      setBusy("zip");
      try {
        const buffer = await file.arrayBuffer();
        const inspection = await inspectViewBundleZip(buffer);
        setBundleState({ fileName: file.name, inspection });
        setErrorMessage(null);
        setStatusNotice(
          pickLocale(locale, {
            en: `Inspected ${file.name}: ${inspection.images.length} images${inspection.meshes.length > 0 ? `, ${inspection.meshes.length} mesh file(s)` : ""}.`,
            pl: `Zbadano ${file.name}: ${inspection.images.length} obrazów${inspection.meshes.length > 0 ? `, ${inspection.meshes.length} plik(i) siatki` : ""}.`,
          }),
        );
      } catch (err) {
        setErrorMessage(describeMeshSandboxError(err, locale));
      } finally {
        setBusy(null);
      }
    },
    [locale],
  );

  const handleIncomingFiles = React.useCallback(
    async (fileList: FileList | readonly File[]) => {
      const files = Array.from(fileList);
      if (files.length === 0) return;

      const meshFiles = files.filter((f) => {
        const kind = classifySandboxFile(f.name);
        return kind === "ply" || kind === "glb";
      });
      const zipFile = files.find((f) => classifySandboxFile(f.name) === "zip");

      if (meshFiles.length === 0 && !zipFile) {
        setErrorMessage(describeMeshSandboxError(new Error("unsupported file"), locale));
        return;
      }

      if (meshFiles.length >= 2) {
        await handleLoadMeshFile(meshFiles[0]!, "A", false);
        await handleLoadMeshFile(meshFiles[1]!, "B", true);
      } else if (meshFiles.length === 1) {
        await handleLoadMeshFile(meshFiles[0]!, activeSlot, Boolean(slots[otherSlotId]));
      }
      if (zipFile) {
        await handleLoadZipFile(zipFile);
      }
    },
    [handleLoadMeshFile, handleLoadZipFile, locale, activeSlot, slots, otherSlotId],
  );

  const handleLoadSample = React.useCallback(
    (withColors: boolean, targetSlot: SandboxSlotId = activeSlot) => {
      try {
        const sample = buildSampleHeadPly({ withColors });
        const name = withColors ? "sample-face-rgb.ply" : "sample-face-geometry.ply";
        loadMeshBuffer(sample, name, sample.byteLength, "ply", targetSlot, targetSlot === "B" && Boolean(slots.A));
      } catch (err) {
        setErrorMessage(describeMeshSandboxError(err, locale));
      }
    },
    [loadMeshBuffer, locale, activeSlot, slots.A],
  );

  const handleScreenshot = React.useCallback(() => {
    const dataUrl = viewerRef.current?.capturePng({ background: "studio" });
    if (!dataUrl) {
      setErrorMessage(
        pickLocale(locale, {
          en: "Could not capture PNG screenshot (WebGL2 viewport is unavailable).",
          pl: "Nie udało się zapisać zrzutu PNG (podgląd WebGL2 jest niedostępny).",
        }),
      );
      return;
    }
    const filename = buildScreenshotFilename(meshState?.fileName, mode);
    if (typeof document !== "undefined") {
      const link = document.createElement("a");
      link.href = dataUrl;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    }
    setErrorMessage(null);
    setStatusNotice(
      pickLocale(locale, {
        en: `Saved PNG screenshot: ${filename}`,
        pl: `Zapisano zrzut PNG: ${filename}`,
      }),
    );
  }, [locale, meshState?.fileName, mode]);

  const selectedImage: BundleImageItem | null = React.useMemo(() => {
    if (!bundleState || !selectedImageName) return null;
    return bundleState.inspection.images.find((img) => img.name === selectedImageName) ?? null;
  }, [bundleState, selectedImageName]);

  const renderModeLabel = (item: MeshLabRenderMode): string => {
    switch (item) {
      case "textured":
        return diagnostics?.hasVertexColors
          ? L("Full (Color)", "Pełny (Kolor)")
          : L("Full (no RGB)", "Pełny (brak RGB)");
      case "clay":
        return L("Clay", "Glina");
      case "normals":
        return L("Normals", "Normalne");
      case "matcap":
        return L("Matcap", "Matcap");
      case "wireframe":
        return L("Wireframe", "Siatka");
    }
  };

  return (
    <div className="space-y-4">
      {/* Unified Drag & Drop / File Picker Zone */}
      <Panel
        className={cn(
          "relative transition-colors",
          isDragging && "border-accent bg-accent/[0.06] ring-2 ring-accent/25",
        )}
        onDragEnter={(event) => {
          event.preventDefault();
          dragDepthRef.current += 1;
          setIsDragging(true);
        }}
        onDragOver={(event) => {
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
        }}
        onDragLeave={(event) => {
          event.preventDefault();
          dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
          if (dragDepthRef.current === 0) setIsDragging(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          dragDepthRef.current = 0;
          setIsDragging(false);
          void handleIncomingFiles(event.dataTransfer.files);
        }}
      >
        <FileInput
          ref={meshInputRef}
          variant="hidden"
          accept=".ply,.glb,.zip"
          ariaLabel={L("Select .ply, .glb, or .zip file", "Wybierz plik .ply, .glb lub .zip")}
          onFiles={(files) => void handleIncomingFiles(files)}
        />
        <FileInput
          ref={slotBInputRef}
          variant="hidden"
          accept=".ply,.glb"
          ariaLabel={L("Select .ply or .glb file for Slot B", "Wybierz plik .ply lub .glb do Slotu B")}
          onFiles={(files) => {
            const file = files[0];
            if (file) void handleLoadMeshFile(file, "B", Boolean(slots.A));
          }}
        />
        <FileInput
          ref={zipInputRef}
          variant="hidden"
          accept=".zip"
          ariaLabel={L("Select 16-view .zip bundle", "Wybierz paczkę .zip (16 widoków)")}
          onFiles={(files) => {
            const file = files[0];
            if (file) void handleLoadZipFile(file);
          }}
        />

        <div className="flex flex-col items-start justify-between gap-4 p-4 sm:flex-row sm:items-center sm:p-5">
          <div className="flex min-w-0 items-start gap-3">
            <div
              className={cn(
                "flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition-colors",
                isDragging ? "border-accent bg-accent/15 text-accent" : "border-line bg-raised text-ink",
              )}
            >
              <Upload className="h-4 w-4" aria-hidden />
            </div>
            <div className="min-w-0 space-y-1">
              <div className="text-md font-medium text-ink">
                {isDragging
                  ? L("Drop file(s) to inspect locally", "Upuść plik(i), aby otworzyć lokalnie")
                  : L(
                      "Drop .ply / .glb mesh (up to 2 for A/B) or 16-view .zip",
                      "Upuść siatkę .ply / .glb (lub 2 dla A/B) albo paczkę .zip (16 widoków)",
                    )}
              </div>
              <p className="text-sm leading-relaxed text-muted">
                {L(
                  "Runs 100% locally in your browser — inspect UVFaceFusion result.ply / result_colored.ply and compare two scans with the same camera.",
                  "Działa w 100% lokalnie w przeglądarce — podgląd result.ply / result_colored.ply z UVFaceFusion oraz szybkie porównanie dwóch skanów na tej samej kamerze.",
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="primary"
              loading={busy === "mesh"}
              leadingIcon={<Upload className="h-3.5 w-3.5" aria-hidden />}
              onClick={() => meshInputRef.current?.click()}
            >
              {L("Choose .ply / .glb", "Wybierz .ply / .glb")}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              loading={busy === "zip"}
              leadingIcon={<ImageIcon className="h-3.5 w-3.5" aria-hidden />}
              onClick={() => zipInputRef.current?.click()}
            >
              {L("Inspect .zip", "Inspekcja .zip")}
            </Button>
            <Button
              size="sm"
              variant="outline"
              data-testid="sandbox-sample-rgb"
              leadingIcon={<Sparkles className="h-3.5 w-3.5" aria-hidden />}
              onClick={() => handleLoadSample(true)}
            >
              {L("Sample .ply (RGB)", "Przykładowe .ply (RGB)")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              data-testid="sandbox-sample-clay"
              onClick={() => handleLoadSample(false, slots.A && !slots.B ? "B" : activeSlot)}
            >
              {L("Sample .ply (Clay)", "Przykładowe .ply (bez RGB)")}
            </Button>
          </div>
        </div>
      </Panel>

      {/* Error & Status Alerts */}
      {errorMessage && (
        <div role="alert" data-testid="mesh-sandbox-error">
          <Callout
            tone="bad"
            icon={<AlertTriangle className="h-4 w-4 text-bad" aria-hidden />}
            title={L("Could not load file", "Nie udało się wczytać pliku")}
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <span className="text-sm text-ink">{errorMessage}</span>
              <button
                type="button"
                aria-label={L("Dismiss error", "Zamknij komunikat")}
                onClick={() => setErrorMessage(null)}
                className="focusring inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted hover:bg-raised hover:text-ink"
              >
                <X className="h-3.5 w-3.5" aria-hidden />
              </button>
            </div>
          </Callout>
        </div>
      )}

      {statusNotice && !errorMessage && (
        <div
          role="status"
          aria-live="polite"
          data-testid="mesh-sandbox-status"
          className="flex items-center justify-between gap-2 rounded-xl border border-good/30 bg-good/10 px-3.5 py-2 text-xs font-medium text-good"
        >
          <span className="inline-flex min-w-0 items-center gap-1.5">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden />
            <span className="truncate">{statusNotice}</span>
          </span>
          <button
            type="button"
            aria-label={L("Dismiss notice", "Zamknij powiadomienie")}
            onClick={() => setStatusNotice(null)}
            className="focusring inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-good hover:bg-good/15"
          >
            <X className="h-3 w-3" aria-hidden />
          </button>
        </div>
      )}

      {/* Non-intrusive shortcut when a recent Capture16 scan is stored locally */}
      {availableHandoff && !slots.A && (
        <Panel className="flex flex-wrap items-center justify-between gap-2 border-accent/35 bg-accent/[0.06] px-4 py-3">
          <span className="inline-flex items-center gap-2 text-xs font-medium text-ink">
            <Sparkles className="h-4 w-4 text-accent" aria-hidden />
            {L(
              "A reconstructed 3D scan from /preview/capture-16 is saved locally.",
              "Zapisano lokalnie gotowy skan 3D z /preview/capture-16.",
            )}
          </span>
          <Button size="xs" variant="primary" onClick={() => applyHandoffModel(availableHandoff)}>
            {L("Open latest 3D scan", "Otwórz ostatni skan 3D")}
          </Button>
        </Panel>
      )}

      {/* Compact telemetry banner for worker-reconstructed models */}
      {workerMeta && (
        <Panel
          className="flex flex-wrap items-center justify-between gap-2 border-good/35 bg-good/[0.06] px-4 py-2.5"
          data-testid="sandbox-worker-meta"
        >
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Badge tone="good">{workerMeta.engine}</Badge>
            {workerMeta.durationMs !== null && (
              <span className="numeric text-muted">{`${(workerMeta.durationMs / 1000).toFixed(1)} s`}</span>
            )}
            {workerMeta.peakVramMb !== null && (
              <span className="numeric text-muted">{`${Math.round(workerMeta.peakVramMb)} MB VRAM`}</span>
            )}
            {workerMeta.directCoveragePct !== null && workerMeta.directCoveragePct !== undefined && (
              <span className="numeric text-muted">
                {`${L("RGB coverage", "Pokrycie RGB")} ${workerMeta.directCoveragePct.toFixed(1)}%`}
              </span>
            )}
          </div>
          <Link
            to="/preview/capture-16"
            className="focusring inline-flex items-center gap-1 rounded-lg border border-line bg-panel px-2.5 py-1 text-xs font-medium text-ink transition-colors hover:border-faint"
          >
            <ArrowLeft className="h-3 w-3" aria-hidden />
            {L("New scan", "Nowy skan")}
          </Link>
        </Panel>
      )}

      {/* Main 3D Stage + Diagnostics Grid */}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-3">
          {/* Slot A / Slot B Comparison Switcher (preserves camera & render mode) */}
          <Panel
            className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
            data-testid="sandbox-slot-switcher"
          >
            <div
              role="group"
              aria-label={L("Compare mesh slots", "Porównanie slotów siatki")}
              className="flex min-w-0 flex-wrap items-center gap-1.5"
            >
              {(["A", "B"] as const).map((slotId) => {
                const entry = slots[slotId];
                const isActive = activeSlot === slotId;
                return (
                  <button
                    key={slotId}
                    type="button"
                    data-testid={`sandbox-slot-${slotId.toLowerCase()}`}
                    aria-pressed={isActive}
                    onClick={() => setActiveSlot(slotId)}
                    className={cn(
                      "focusring inline-flex max-w-[220px] items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors",
                      isActive
                        ? "border-accent/50 bg-accent/12 text-accent"
                        : "border-line bg-canvas/70 text-muted hover:text-ink",
                    )}
                  >
                    <span className="font-semibold">Slot {slotId}</span>
                    <span className="truncate font-mono text-2xs opacity-80">
                      {entry ? entry.fileName : L("Empty", "Pusty")}
                    </span>
                  </button>
                );
              })}
            </div>

            <Button
              size="xs"
              variant="secondary"
              leadingIcon={<Upload className="h-3.5 w-3.5" aria-hidden />}
              onClick={() => slotBInputRef.current?.click()}
            >
              {slots.B ? L("Replace Slot B", "Podmień Slot B") : L("Load Slot B", "Załaduj Slot B")}
            </Button>
          </Panel>

          {meshState ? (
            <>
              <MeshViewerErrorBoundary
                onReset={() => setSlots((prev) => ({ ...prev, [activeSlot]: null }))}
                resetLabel={L("Clear mesh", "Wyczyść siatkę")}
                errorTitle={L("3D viewport error", "Błąd podglądu 3D")}
              >
                <MeshLabViewer
                  ref={viewerRef}
                  buffer={meshState.buffer}
                  format={meshState.model.format}
                  preparsedModel={meshState.model}
                  engineLabel={`${activeSlot}: ${meshState.fileName}`}
                  mode={mode}
                  onModeChange={setMode}
                  availableModes={SANDBOX_RENDER_MODES}
                  camera={camera}
                  onCameraChange={setCamera}
                  hideFooterToolbar
                  showDiagnostics={false}
                />
              </MeshViewerErrorBoundary>

              {/* Sandbox Control Deck */}
              <Panel className="space-y-3 p-3.5 sm:p-4" data-testid="mesh-sandbox-controls">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="micro-label">{L("View mode", "Tryb widoku")}</span>
                    <div
                      role="group"
                      aria-label={L("View mode", "Tryb widoku")}
                      className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-line bg-canvas/70 p-0.5"
                    >
                      {SANDBOX_RENDER_MODES.map((item) => (
                        <button
                          key={item}
                          type="button"
                          data-testid={`sandbox-mode-${item}`}
                          aria-pressed={mode === item}
                          onClick={() => setMode(item)}
                          className={cn(
                            "focusring rounded-lg px-2.5 py-1 text-xs font-medium transition-colors",
                            mode === item ? "bg-ink text-canvas shadow-sm" : "text-muted hover:text-ink",
                          )}
                        >
                          {renderModeLabel(item)}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line/70 pt-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="micro-label">{L("Angles", "Kąty")}</span>
                    <div
                      role="group"
                      aria-label={L("Camera presets", "Presety kamery")}
                      className="inline-flex flex-wrap items-center gap-1"
                    >
                      {MESH_SANDBOX_PRESETS.map((preset) => {
                        const active = isCameraNear(camera, preset.camera);
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            data-testid={`sandbox-preset-${preset.id}`}
                            aria-pressed={active}
                            onClick={() => setCamera({ ...preset.camera })}
                            className={cn(
                              "focusring rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors",
                              active
                                ? "border-accent/40 bg-accent/12 text-accent"
                                : "border-line bg-raised/60 text-muted hover:text-ink",
                            )}
                          >
                            {pickLocale(locale, preset.label)}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      size="xs"
                      variant="secondary"
                      data-testid="sandbox-reset-camera"
                      leadingIcon={<RotateCcw className="h-3.5 w-3.5" aria-hidden />}
                      onClick={() => setCamera({ ...DEFAULT_SANDBOX_CAMERA })}
                    >
                      {L("Reset camera", "Reset kamery")}
                    </Button>
                    <Button
                      size="xs"
                      variant="primary"
                      data-testid="sandbox-screenshot-btn"
                      leadingIcon={<Camera className="h-3.5 w-3.5" aria-hidden />}
                      onClick={handleScreenshot}
                    >
                      {L("Screenshot PNG", "Screenshot PNG")}
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost"
                      aria-label={L("Clear mesh", "Wyczyść siatkę")}
                      leadingIcon={<Trash2 className="h-3.5 w-3.5" aria-hidden />}
                      onClick={() => {
                        setSlots((prev) => ({ ...prev, [activeSlot]: null }));
                        setStatusNotice(null);
                      }}
                    >
                      {L("Clear", "Wyczyść")}
                    </Button>
                  </div>
                </div>
              </Panel>
            </>
          ) : (
            <Panel className="min-h-[380px] flex items-center justify-center">
              <EmptyState
                icon={<Box className="h-5 w-5" aria-hidden />}
                title={
                  activeSlot === "B"
                    ? L("Slot B is empty", "Slot B jest pusty")
                    : L("No 3D mesh loaded yet", "Brak załadowanej siatki 3D")
                }
                description={L(
                  "Drop a .ply (ASCII or binary little-endian) or binary .glb file above — such as UVFaceFusion result.ply / result_colored.ply — or open the procedural RGB sample mesh to test Color vs Clay, metrics, and A/B switching.",
                  "Upuść plik .ply (ASCII lub binary little-endian) albo binarny .glb powyżej — np. result.ply / result_colored.ply z UVFaceFusion — lub otwórz przykładową siatkę RGB, aby sprawdzić tryb Kolor vs Glina, metryki i porównanie A/B.",
                )}
                action={
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                    <Button
                      size="sm"
                      variant="primary"
                      leadingIcon={<Upload className="h-3.5 w-3.5" aria-hidden />}
                      onClick={() =>
                        activeSlot === "B" ? slotBInputRef.current?.click() : meshInputRef.current?.click()
                      }
                    >
                      {L("Choose file", "Wybierz plik")}
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      leadingIcon={<Sparkles className="h-3.5 w-3.5" aria-hidden />}
                      onClick={() => handleLoadSample(true, activeSlot)}
                    >
                      {L("Load sample .ply (RGB)", "Załaduj przykładowe .ply (RGB)")}
                    </Button>
                  </div>
                }
              />
            </Panel>
          )}
        </div>

        {/* Diagnostics Sidebar */}
        <Panel as="aside" className="flex flex-col" data-testid="mesh-sandbox-diagnostics">
          <PanelHeader
            title={
              <span className="inline-flex items-center gap-1.5">
                <Layers className="h-4 w-4 text-accent" aria-hidden />
                {L("Mesh diagnostics", "Diagnostyka siatki")}
              </span>
            }
            subtitle={
              diagnostics ? (
                <span className="truncate font-mono text-xs text-muted">{diagnostics.fileName}</span>
              ) : (
                L("Geometry stats & bounding box", "Statystyki geometrii i bounding box")
              )
            }
            action={
              diagnostics ? (
                <Badge tone="accent">{diagnostics.format.toUpperCase()}</Badge>
              ) : (
                <Badge tone="neutral">—</Badge>
              )
            }
          />

          <div className="flex-1 space-y-4 p-4">
            {diagnostics ? (
              <>
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="panel-inset p-2.5">
                    <div className="micro-label">{L("Vertices", "Wierzchołki")}</div>
                    <div className="numeric mt-1 text-lg font-medium text-ink">
                      {diagnostics.vertexCount.toLocaleString()}
                    </div>
                  </div>
                  <div className="panel-inset p-2.5">
                    <div className="micro-label">{L("Faces", "Ścianki")}</div>
                    <div className="numeric mt-1 text-lg font-medium text-ink">
                      {diagnostics.triangleCount.toLocaleString()}
                    </div>
                  </div>
                  <div className="panel-inset p-2.5">
                    <div className="micro-label">{L("File size", "Rozmiar")}</div>
                    <div className="numeric mt-1 text-base font-medium text-ink">
                      {formatByteSize(diagnostics.fileSizeBytes)}
                    </div>
                  </div>
                  <div className="panel-inset p-2.5">
                    <div className="micro-label">{L("Parse time", "Parsowanie")}</div>
                    <div className="numeric mt-1 text-base font-medium text-ink">
                      {diagnostics.parseMs !== null ? `${diagnostics.parseMs.toFixed(1)} ms` : "—"}
                    </div>
                  </div>
                </div>

                {/* Bounding box */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="micro-label">{L("Bounding box (raw)", "Bounding box (surowy)")}</span>
                    {diagnostics.aspectWH !== null && (
                      <span className="numeric text-xs text-faint">W/H {diagnostics.aspectWH.toFixed(2)}</span>
                    )}
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div className="panel-inset p-2 text-center">
                      <div className="text-2xs uppercase tracking-wider text-faint">X</div>
                      <div className="numeric text-sm font-medium text-ink">
                        {formatDimension(diagnostics.bounds.size[0])}
                      </div>
                    </div>
                    <div className="panel-inset p-2 text-center">
                      <div className="text-2xs uppercase tracking-wider text-faint">Y</div>
                      <div className="numeric text-sm font-medium text-ink">
                        {formatDimension(diagnostics.bounds.size[1])}
                      </div>
                    </div>
                    <div className="panel-inset p-2 text-center">
                      <div className="text-2xs uppercase tracking-wider text-faint">Z</div>
                      <div className="numeric text-sm font-medium text-ink">
                        {formatDimension(diagnostics.bounds.size[2])}
                      </div>
                    </div>
                  </div>
                  <div className="panel-inset space-y-1 p-2.5 font-mono text-xs text-muted">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-faint">{L("Diagonal", "Przekątna")}</span>
                      <span className="text-ink">{formatDimension(diagnostics.bounds.diagonal)}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-faint">min</span>
                      <span className="truncate text-ink">
                        [{diagnostics.bounds.min.map((v) => formatDimension(v)).join(", ")}]
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-faint">max</span>
                      <span className="truncate text-ink">
                        [{diagnostics.bounds.max.map((v) => formatDimension(v)).join(", ")}]
                      </span>
                    </div>
                  </div>
                </div>

                {/* 3D Geometry Metrics */}
                <div className="space-y-2" data-testid="mesh-geometry-metrics">
                  <div className="flex items-center justify-between">
                    <span className="micro-label">{L("3D geometry metrics", "Metryki geometrii 3D")}</span>
                    <span className="text-2xs text-faint">{L("Scale-free", "Bez skali")}</span>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div className="panel-inset p-2 text-center">
                      <div className="text-2xs uppercase tracking-wider text-faint">W/H</div>
                      <div className="numeric text-sm font-medium text-ink">
                        {formatRatio(diagnostics.geometryMetrics.whRatio)}
                      </div>
                    </div>
                    <div className="panel-inset p-2 text-center">
                      <div className="text-2xs uppercase tracking-wider text-faint">D/W</div>
                      <div className="numeric text-sm font-medium text-ink">
                        {formatRatio(diagnostics.geometryMetrics.dwRatio)}
                      </div>
                    </div>
                    <div className="panel-inset p-2 text-center">
                      <div className="text-2xs uppercase tracking-wider text-faint">D/H</div>
                      <div className="numeric text-sm font-medium text-ink">
                        {formatRatio(diagnostics.geometryMetrics.dhRatio)}
                      </div>
                    </div>
                  </div>
                  <div className="panel-inset space-y-1.5 p-2.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-muted">{L("L–R symmetry (est.)", "Symetria L–P (szac.)")}</span>
                      <span className="numeric font-semibold text-ink">
                        {diagnostics.geometryMetrics.symmetryIndex !== null
                          ? `${diagnostics.geometryMetrics.symmetryIndex.toFixed(1)}%`
                          : "—"}
                      </span>
                    </div>
                    {diagnostics.geometryMetrics.symmetryIndex !== null && (
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-raised" aria-hidden="true">
                        <div
                          className="h-full rounded-full bg-accent transition-all duration-300"
                          style={{
                            width: `${Math.min(100, Math.max(0, diagnostics.geometryMetrics.symmetryIndex))}%`,
                          }}
                        />
                      </div>
                    )}
                    <div className="flex items-center justify-between text-2xs text-faint">
                      <span>{L("Mesh reflection error", "Odchylenie odbicia")}</span>
                      <span className="numeric">
                        {diagnostics.geometryMetrics.meanMirrorDeviationPct !== null
                          ? `±${diagnostics.geometryMetrics.meanMirrorDeviationPct.toFixed(2)}% diag`
                          : "—"}
                      </span>
                    </div>
                  </div>
                  <p className="text-2xs leading-snug text-faint">
                    {L(
                      "Scale-free mesh geometry estimate (not clinical landmarks).",
                      "Estymacja geometrii siatki — bez skali metrycznej i landmarków klinicznych.",
                    )}
                  </p>
                </div>

                {/* Slot A vs B Comparison Delta */}
                {otherDiagnostics && (
                  <div
                    className="space-y-1.5 rounded-xl border border-accent/25 bg-accent/[0.05] p-2.5"
                    data-testid="mesh-compare-delta"
                  >
                    <div className="flex items-center justify-between gap-2 text-2xs font-medium text-accent">
                      <span>
                        {L(`Δ Slot ${activeSlot} vs ${otherSlotId}`, `Δ Slot ${activeSlot} względem ${otherSlotId}`)}
                      </span>
                      <span className="truncate font-mono text-faint">{otherDiagnostics.fileName}</span>
                    </div>
                    <div className="grid grid-cols-2 gap-x-3 gap-y-1 font-mono text-2xs">
                      <div className="flex justify-between">
                        <span className="text-faint">Δ W/H</span>
                        <span className="text-ink">
                          {formatSignedDelta(
                            diagnostics.geometryMetrics.whRatio !== null &&
                              otherDiagnostics.geometryMetrics.whRatio !== null
                              ? diagnostics.geometryMetrics.whRatio - otherDiagnostics.geometryMetrics.whRatio
                              : null,
                          )}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-faint">Δ D/W</span>
                        <span className="text-ink">
                          {formatSignedDelta(
                            diagnostics.geometryMetrics.dwRatio !== null &&
                              otherDiagnostics.geometryMetrics.dwRatio !== null
                              ? diagnostics.geometryMetrics.dwRatio - otherDiagnostics.geometryMetrics.dwRatio
                              : null,
                          )}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-faint">Δ D/H</span>
                        <span className="text-ink">
                          {formatSignedDelta(
                            diagnostics.geometryMetrics.dhRatio !== null &&
                              otherDiagnostics.geometryMetrics.dhRatio !== null
                              ? diagnostics.geometryMetrics.dhRatio - otherDiagnostics.geometryMetrics.dhRatio
                              : null,
                          )}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-faint">{L("Δ Sym", "Δ Symetria")}</span>
                        <span className="text-ink">
                          {formatSignedDelta(
                            diagnostics.geometryMetrics.symmetryIndex !== null &&
                              otherDiagnostics.geometryMetrics.symmetryIndex !== null
                              ? diagnostics.geometryMetrics.symmetryIndex -
                                  otherDiagnostics.geometryMetrics.symmetryIndex
                              : null,
                            1,
                            "%",
                          )}
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                {/* Attributes & camera state */}
                <div className="space-y-2">
                  <div className="micro-label">{L("Attributes", "Atrybuty")}</div>
                  <div className="flex flex-wrap gap-1.5">
                    <Badge tone={diagnostics.isPointCloud ? "warn" : "measured"}>
                      {diagnostics.isPointCloud ? L("Point cloud", "Chmura punktów") : L("Triangles", "Trójkąty")}
                    </Badge>
                    <Badge tone={diagnostics.hasVertexColors ? "good" : "neutral"}>
                      {diagnostics.hasVertexColors ? L("Vertex RGB", "Kolory RGB") : L("No RGB", "Brak RGB")}
                    </Badge>
                    <Badge tone={diagnostics.hasUvs ? "good" : "neutral"}>
                      {diagnostics.hasUvs ? L("UV coords", "Współrzędne UV") : L("No UVs", "Brak UV")}
                    </Badge>
                  </div>
                </div>

                <div className="panel-inset flex items-center justify-between px-2.5 py-2 font-mono text-xs">
                  <span className="text-faint">{L("Camera", "Kamera")}</span>
                  <span className="text-ink">
                    {Math.round(camera.yaw)}° · {Math.round(camera.pitch)}° · {camera.zoom.toFixed(2)}×
                  </span>
                </div>

                {diagnostics.warnings.length > 0 && (
                  <div className="space-y-2">
                    {diagnostics.warnings.map((warning, idx) => (
                      <Callout key={idx} tone="warn" icon={<AlertTriangle className="h-3.5 w-3.5" aria-hidden />}>
                        <span className="text-xs leading-relaxed text-ink">{pickLocale(locale, warning)}</span>
                      </Callout>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <div className="space-y-2 text-sm leading-relaxed text-muted">
                <p>{L("Load any .ply or .glb file to inspect:", "Wczytaj plik .ply lub .glb, aby zobaczyć:")}</p>
                <ul className="list-disc space-y-1 pl-4 text-xs">
                  <li>{L("Vertex and triangle counts", "Liczbę wierzchołków i ścianek")}</li>
                  <li>
                    {L(
                      "Raw bounding box dimensions (X / Y / Z, diagonal)",
                      "Wymiary bounding boxa (X / Y / Z, przekątna)",
                    )}
                  </li>
                  <li>{L("RGB vertex color & UV availability", "Dostępność kolorów wierzchołków RGB i UV")}</li>
                  <li>{L("Live camera yaw, pitch, and zoom", "Aktualny kąt kamery (yaw, pitch, zoom)")}</li>
                </ul>
              </div>
            )}
          </div>
        </Panel>
      </div>

      {/* Optional 16-View ZIP Bundle Inspector */}
      <Panel data-testid="zip-inspector-panel">
        <PanelHeader
          title={
            <span className="inline-flex items-center gap-1.5">
              <FileJson className="h-4 w-4 text-accent" aria-hidden />
              {L("16-view .zip inspector (optional)", "Inspektor paczki .zip — 16 widoków (opcjonalnie)")}
            </span>
          }
          subtitle={
            bundleState
              ? `${bundleState.fileName} · ${formatByteSize(bundleState.inspection.archiveBytes)}`
              : L(
                  "Preview thumbnails and manifest.json from Capture16 or prepare_views.py archives.",
                  "Podgląd miniatur oraz manifest.json z archiwów Capture16 lub prepare_views.py.",
                )
          }
          action={
            <div className="flex flex-wrap items-center gap-1.5">
              {bundleState && (
                <Badge tone={bundleState.inspection.contract.exact16 ? "good" : "warn"}>
                  {bundleState.inspection.images.length}/{bundleState.inspection.contract.expectedCount}
                </Badge>
              )}
              <Button
                size="xs"
                variant="secondary"
                loading={busy === "zip"}
                leadingIcon={<Upload className="h-3.5 w-3.5" aria-hidden />}
                onClick={() => zipInputRef.current?.click()}
              >
                {bundleState ? L("Replace .zip", "Podmień .zip") : L("Open .zip", "Otwórz .zip")}
              </Button>
              {bundleState && (
                <Button
                  size="xs"
                  variant="ghost"
                  aria-label={L("Clear archive", "Wyczyść archiwum")}
                  onClick={() => setBundleState(null)}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden />
                </Button>
              )}
            </div>
          }
        />

        {bundleState ? (
          <div className="space-y-4 p-4">
            {/* Contract summary badges */}
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={bundleState.inspection.contract.exact16 ? "good" : "warn"}>
                {bundleState.inspection.contract.exact16
                  ? L("16 views OK", "16 widoków OK")
                  : L(
                      `${bundleState.inspection.images.length} views`,
                      `${bundleState.inspection.images.length} widoków`,
                    )}
              </Badge>
              <Badge tone={bundleState.inspection.contract.allPng ? "good" : "warn"}>
                {bundleState.inspection.contract.allPng
                  ? L("All PNG", "Wszystkie PNG")
                  : L("Mixed formats", "Różne formaty")}
              </Badge>
              <Badge tone={bundleState.inspection.contract.canonicalNames ? "good" : "neutral"}>
                {bundleState.inspection.contract.canonicalNames
                  ? "00000.png..00015.png"
                  : L("Non-canonical names", "Niestandardowe nazwy")}
              </Badge>
              <Badge
                tone={
                  bundleState.inspection.contract.hasValidManifest
                    ? "good"
                    : bundleState.inspection.manifestError
                      ? "bad"
                      : "neutral"
                }
              >
                {bundleState.inspection.contract.hasValidManifest
                  ? L("manifest.json OK", "manifest.json OK")
                  : bundleState.inspection.manifestError
                    ? L("manifest.json invalid", "Błędny manifest.json")
                    : L("No manifest.json", "Brak manifest.json")}
              </Badge>
              {bundleState.inspection.manifestSummary?.resolution && (
                <Badge tone="measured">
                  {bundleState.inspection.manifestSummary.resolution[0]}×
                  {bundleState.inspection.manifestSummary.resolution[1]}
                </Badge>
              )}
            </div>

            {/* Embedded meshes shortcut */}
            {bundleState.inspection.meshes.length > 0 && (
              <Callout
                tone="accent"
                icon={<Box className="h-4 w-4 text-accent" aria-hidden />}
                title={L("3D meshes found inside archive", "Znaleziono siatki 3D wewnątrz archiwum")}
              >
                <div className="mt-1.5 flex flex-wrap gap-2">
                  {bundleState.inspection.meshes.map((mesh) => (
                    <Button
                      key={mesh.name}
                      size="xs"
                      variant="primary"
                      onClick={() => {
                        try {
                          loadMeshBuffer(
                            mesh.buffer,
                            mesh.basename,
                            mesh.sizeBytes,
                            mesh.format,
                            activeSlot,
                            Boolean(otherMeshState),
                          );
                        } catch (err) {
                          setErrorMessage(describeMeshSandboxError(err, locale));
                        }
                      }}
                    >
                      {L(
                        `Open ${mesh.basename} (${formatByteSize(mesh.sizeBytes)})`,
                        `Otwórz ${mesh.basename} (${formatByteSize(mesh.sizeBytes)})`,
                      )}
                    </Button>
                  ))}
                </div>
              </Callout>
            )}

            {/* Selected image quick preview */}
            {selectedImage && (
              <div className="panel-inset flex flex-col gap-3 p-3 sm:flex-row sm:items-center">
                {thumbnailUrls[selectedImage.name] ? (
                  <img
                    src={thumbnailUrls[selectedImage.name]}
                    alt={selectedImage.basename}
                    className="h-28 w-28 shrink-0 rounded-lg border border-line object-cover bg-raised"
                  />
                ) : (
                  <div className="flex h-28 w-28 shrink-0 items-center justify-center rounded-lg border border-line bg-raised text-xs text-muted">
                    {selectedImage.basename}
                  </div>
                )}
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-mono text-sm font-medium text-ink">{selectedImage.name}</span>
                    <button
                      type="button"
                      aria-label={L("Close preview", "Zamknij podgląd")}
                      onClick={() => setSelectedImageName(null)}
                      className="focusring rounded p-1 text-muted hover:bg-raised hover:text-ink"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden />
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5 text-xs text-muted">
                    <span>{selectedImage.mimeType}</span>
                    <span>·</span>
                    <span className="numeric">{formatByteSize(selectedImage.sizeBytes)}</span>
                    {selectedImage.meta?.phase && (
                      <>
                        <span>·</span>
                        <span>{selectedImage.meta.phase}</span>
                      </>
                    )}
                    {selectedImage.meta?.targetYawDeg !== undefined && (
                      <>
                        <span>·</span>
                        <span className="numeric">
                          target yaw {selectedImage.meta.targetYawDeg > 0 ? "+" : ""}
                          {selectedImage.meta.targetYawDeg}°
                        </span>
                      </>
                    )}
                    {selectedImage.meta?.measuredYawDeg !== undefined && (
                      <>
                        <span>·</span>
                        <span className="numeric">measured yaw {selectedImage.meta.measuredYawDeg.toFixed(1)}°</span>
                      </>
                    )}
                    {selectedImage.meta?.qualityScore !== undefined && (
                      <>
                        <span>·</span>
                        <span className="numeric">Q {Math.round(selectedImage.meta.qualityScore)}</span>
                      </>
                    )}
                    {selectedImage.meta?.sharpness !== undefined && (
                      <>
                        <span>·</span>
                        <span className="numeric">sharpness {selectedImage.meta.sharpness.toFixed(1)}</span>
                      </>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* 4x4 Thumbnail Grid */}
            {bundleState.inspection.images.length > 0 ? (
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-8">
                {bundleState.inspection.images.map((img) => {
                  const active = selectedImageName === img.name;
                  const url = thumbnailUrls[img.name];
                  return (
                    <button
                      key={img.name}
                      type="button"
                      onClick={() => setSelectedImageName(active ? null : img.name)}
                      className={cn(
                        "focusring group flex flex-col overflow-hidden rounded-xl border text-left transition-colors",
                        active ? "border-accent bg-accent/10" : "border-line bg-canvas/70 hover:border-faint/60",
                      )}
                    >
                      <div className="aspect-square w-full overflow-hidden bg-raised">
                        {url ? (
                          <img
                            src={url}
                            alt={img.basename}
                            loading="lazy"
                            className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-muted">
                            <ImageIcon className="h-5 w-5" aria-hidden />
                          </div>
                        )}
                      </div>
                      <div className="space-y-0.5 p-1.5">
                        <div className="truncate font-mono text-2xs font-medium text-ink">{img.basename}</div>
                        <div className="flex items-center justify-between gap-1 text-3xs text-faint">
                          <span className="numeric">{formatByteSize(img.sizeBytes)}</span>
                          {img.meta?.measuredYawDeg !== undefined ? (
                            <span className="numeric">{Math.round(img.meta.measuredYawDeg)}°</span>
                          ) : img.meta?.targetYawDeg !== undefined ? (
                            <span className="numeric">{Math.round(img.meta.targetYawDeg)}°</span>
                          ) : null}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="text-sm text-muted">
                {L(
                  "No image files (.png, .jpg, .webp) were found inside this archive.",
                  "W tym archiwum nie znaleziono żadnych plików graficznych (.png, .jpg, .webp).",
                )}
              </p>
            )}

            {/* Manifest JSON Inspector */}
            {bundleState.inspection.manifestError && (
              <Callout
                tone="bad"
                icon={<AlertTriangle className="h-4 w-4 text-bad" aria-hidden />}
                title={L("Invalid manifest.json", "Nieprawidłowy plik manifest.json")}
              >
                <div className="space-y-1 text-xs">
                  <div className="text-ink">{bundleState.inspection.manifestError}</div>
                  {bundleState.inspection.manifestRaw && (
                    <pre className="max-h-40 overflow-auto rounded-lg border border-line bg-canvas p-2 font-mono text-2xs text-muted">
                      {bundleState.inspection.manifestRaw.slice(0, 2000)}
                    </pre>
                  )}
                </div>
              </Callout>
            )}

            {bundleState.inspection.manifestJson && (
              <details className="group rounded-xl border border-line bg-canvas/50">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2.5 text-sm font-medium text-ink">
                  <span className="inline-flex min-w-0 items-center gap-2">
                    <FileJson className="h-4 w-4 shrink-0 text-accent" aria-hidden />
                    <span className="truncate font-mono text-xs">
                      {bundleState.inspection.manifestName ?? "manifest.json"}
                    </span>
                    {bundleState.inspection.manifestSummary?.schemaVersion !== null &&
                      bundleState.inspection.manifestSummary?.schemaVersion !== undefined && (
                        <Badge tone="neutral">v{bundleState.inspection.manifestSummary.schemaVersion}</Badge>
                      )}
                  </span>
                  <ChevronDown
                    className="h-4 w-4 shrink-0 text-faint transition-transform group-open:rotate-180"
                    aria-hidden
                  />
                </summary>
                <div className="space-y-2 border-t border-line px-3 py-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                      {bundleState.inspection.manifestSummary?.mode && (
                        <span>
                          {L("Mode:", "Tryb:")}{" "}
                          <strong className="text-ink">{bundleState.inspection.manifestSummary.mode}</strong>
                        </span>
                      )}
                      {bundleState.inspection.manifestSummary?.complete !== null &&
                        bundleState.inspection.manifestSummary?.complete !== undefined && (
                          <span>
                            {L("Complete:", "Kompletny:")}{" "}
                            <strong className="text-ink">
                              {bundleState.inspection.manifestSummary.complete ? L("yes", "tak") : L("no", "nie")}
                            </strong>
                          </span>
                        )}
                    </div>
                    <CopyButton
                      value={JSON.stringify(bundleState.inspection.manifestJson, null, 2)}
                      label={L("Copy JSON", "Kopiuj JSON")}
                    />
                  </div>
                  {bundleState.inspection.manifestSummary &&
                    bundleState.inspection.manifestSummary.warnings.length > 0 && (
                      <Callout tone="warn" icon={<AlertTriangle className="h-3.5 w-3.5" aria-hidden />}>
                        <ul className="list-disc space-y-0.5 pl-4 text-xs text-ink">
                          {bundleState.inspection.manifestSummary.warnings.map((w, idx) => (
                            <li key={idx}>{w}</li>
                          ))}
                        </ul>
                      </Callout>
                    )}
                  <pre className="max-h-72 overflow-auto rounded-lg border border-line bg-canvas p-3 font-mono text-xs leading-relaxed text-ink">
                    {JSON.stringify(bundleState.inspection.manifestJson, null, 2)}
                  </pre>
                </div>
              </details>
            )}
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm text-muted">
            <span>
              {L(
                "Drop a .zip archive from Capture16 or prepare_views.py (STORE or DEFLATE) to verify 00000.png..00015.png thumbnails and manifest.json.",
                "Upuść archiwum .zip z Capture16 lub prepare_views.py (STORE lub DEFLATE), aby podejrzeć miniatury 00000.png..00015.png oraz manifest.json.",
              )}
            </span>
          </div>
        )}
      </Panel>
    </div>
  );
};
