import { Page } from "@/components/layout/Page";
import * as React from "react";
import { useNavigate } from "react-router";
import { Camera, Check, Crop, Film, ImagePlus, Loader2, Trash2, Upload } from "lucide-react";
import { useAnalysisStore, useProfiles } from "@/store/analysis";
import { useSettingsStore } from "@/store/settings";
import { decodeBlobImage, decodeFile, pixelStats, prepareStorageBlob, type DecodedImage } from "@/lib/image";
import { detectLandmarks, mergeDetection, retargetDetectionRole, type DetectionResult } from "@/lib/detection";
import { classifyFaceCheck, classifyFaceCheckError } from "@/lib/photoCheck";
import { classifyViewFromPose } from "@/lib/viewClassify";
import { GuidedCamera } from "@/components/analysis/GuidedCamera";
import { PhotoPrep, type FaceStatus } from "@/components/analysis/PhotoPrep";
import { ScanOverlay } from "@/components/analysis/ScanOverlay";
import { SexChoice } from "@/components/analysis/SexChoice";
import { VideoScanImport } from "@/components/analysis/VideoScanImport";
import type { UploadedVideoScanResult } from "@/lib/videoScanner";
import { deleteImage, putImage } from "@/lib/persistence";
import { primeImageUrl } from "@/lib/imageCache";
import { assignRole, composeQuality, suggestView } from "@facelab/domain/analysis/quality";
import type { AnalysisImage, ImageQualityReport, ImageRole } from "@facelab/domain/analysis/types";
import { VIEW_LABEL, type LandmarkSet, type ViewType } from "@facelab/domain/landmarks/types";
import { uid, cn, formatBytes } from "@/lib/utils";
import { Button, IconButton } from "@/components/ui/Button";
import { Badge, ConfidenceBar } from "@/components/ui/Indicators";
import { Panel, PanelHeader } from "@/components/ui/Surfaces";
import { Field, FileInput, Input, SegmentedControl, Select } from "@/components/ui/Controls";
import { toast } from "@/store/ui";

interface Staged {
  key: string;
  decoded: DecodedImage;
  role: ImageRole;
  roleLocked?: boolean;
  quality: ImageQualityReport;
  /** Result of the face check; a profile without a detected frontal face is marked skipped. */
  face: FaceStatus | "skipped";
  faceWarnings: string[];
  cachedDetection?: DetectionResult;
  stabilizedFrames?: number;
}

const SIDE_YAW_WARNING_RE = /turned to the side/i;

const faceCheckForRole = (
  result: DetectionResult,
  role: ImageRole,
): { face: FaceStatus | "skipped"; faceWarnings: string[] } => {
  const check = classifyFaceCheck(result);
  if (role === "side") {
    return {
      face: check.status === "none" ? "skipped" : check.status,
      faceWarnings: check.warnings.filter((warning) => !SIDE_YAW_WARNING_RE.test(warning)),
    };
  }
  return { face: check.status, faceWarnings: check.warnings };
};

const scaleDetectionToDimensions = (
  detection: DetectionResult,
  fromWidth: number,
  fromHeight: number,
  toWidth: number,
  toHeight: number,
): DetectionResult => {
  if (fromWidth === toWidth && fromHeight === toHeight) return detection;
  const sx = fromWidth > 0 ? toWidth / fromWidth : 1;
  const sy = fromHeight > 0 ? toHeight / fromHeight : 1;
  const points: DetectionResult["points"] = {};
  for (const [id, point] of Object.entries(detection.points)) {
    points[id] = { ...point, x: point.x * sx, y: point.y * sy };
  }
  return { ...detection, points };
};

const ROLE_OPTIONS = [
  { value: "front" as const, label: "Front" },
  { value: "threeQuarter" as const, label: "Three-quarter" },
  { value: "side" as const, label: "Side" },
];

export default function NewAnalysisPage() {
  const navigate = useNavigate();
  const createAnalysis = useAnalysisStore((s) => s.createAnalysis);
  const patch = useAnalysisStore((s) => s.patch);
  const fetchSnapshot = useAnalysisStore((s) => s.fetchSnapshot);
  const save = useAnalysisStore((s) => s.save);
  const profiles = useProfiles();
  const settings = useSettingsStore((s) => s.settings);
  const updateSettings = useSettingsStore((s) => s.update);

  const [staged, setStaged] = React.useState<Staged[]>([]);
  const [dragging, setDragging] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [progress, setProgress] = React.useState<string>("");
  const [scanState, setScanState] = React.useState<{
    open: boolean;
    step: string;
    viewLabel?: string;
    progress: number;
    detail?: string;
    previewUrl?: string | null;
  }>({ open: false, step: "", progress: 0 });
  const [name, setName] = React.useState("");
  const [profileId, setProfileId] = React.useState(settings.analysis.defaultProfileId);
  // Never taken from an earlier choice without the person pressing it: the last choice is only a hint.
  const [targetSex, setTargetSex] = React.useState<"male" | "female" | null>(null);
  const [sexSkipped, setSexSkipped] = React.useState(false);
  const [prepKey, setPrepKey] = React.useState<string | null>(null);
  const [cameraOpen, setCameraOpen] = React.useState(false);
  const [videoScanOpen, setVideoScanOpen] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const checkedRef = React.useRef(new Map<string, DecodedImage>());
  const creatingRef = React.useRef(false);

  const detectConfig = React.useMemo(
    () => ({
      modelUrls: settings.detection.modelUrls.length ? settings.detection.modelUrls : undefined,
      delegate: settings.detection.delegate,
    }),
    [settings.detection.modelUrls, settings.detection.delegate],
  );

  React.useEffect(() => {
    setProfileId(settings.analysis.defaultProfileId);
  }, [settings.analysis.defaultProfileId]);

  // Face check and pose-based view classification for each staged photograph, strictly one at a time.
  React.useEffect(() => {
    if (creatingRef.current) return;
    const inFlight = staged.some(
      (entry) => entry.face === "checking" && checkedRef.current.get(entry.key) === entry.decoded,
    );
    if (inFlight) return;
    const next = staged.find(
      (entry) => entry.face === "checking" && checkedRef.current.get(entry.key) !== entry.decoded,
    );
    if (!next) return;

    checkedRef.current.set(next.key, next.decoded);

    const applyDetection = (result: DetectionResult | null, error: unknown = null) => {
      setStaged((current) => {
        const target = current.find((entry) => entry.key === next.key);
        if (!target || target.decoded !== next.decoded) return current;

        const committedRoles = current
          .filter(
            (entry) =>
              entry.key !== next.key &&
              (entry.roleLocked || Boolean(entry.cachedDetection) || (!result && entry.face !== "checking")),
          )
          .map((entry) => entry.role);

        const detected = Boolean(result && Object.keys(result.points).length > 0);
        const nextRole = target.roleLocked
          ? target.role
          : classifyViewFromPose({
              pose: result?.pose ?? null,
              detected,
              usedRoles: committedRoles,
              fallback: target.role,
            });

        const retargetedResult = result && nextRole !== next.role ? retargetDetectionRole(result, nextRole) : result;

        let nextFace: FaceStatus | "skipped";
        let nextWarnings: string[] = [];
        if (retargetedResult) {
          const check = faceCheckForRole(retargetedResult, nextRole);
          nextFace = check.face;
          nextWarnings = check.faceWarnings;
        } else {
          const errStatus = classifyFaceCheckError(error);
          nextFace = nextRole === "side" && errStatus === "none" ? "skipped" : errStatus;
        }

        const updated = current.map((entry) =>
          entry.key === next.key
            ? {
                ...entry,
                role: nextRole,
                face: nextFace,
                faceWarnings: nextWarnings,
                cachedDetection: retargetedResult ?? undefined,
              }
            : entry,
        );

        const takenByStrong = new Set<ImageRole>(
          updated
            .filter((entry) => entry.roleLocked || Boolean(entry.cachedDetection) || entry.key === next.key)
            .map((entry) => entry.role),
        );

        return updated.map((entry) => {
          if (entry.key === next.key || entry.roleLocked || entry.cachedDetection) return entry;
          const collision = takenByStrong.has(entry.role);
          const unconfirmedFront = entry.role === "front" && entry.face === "none" && takenByStrong.has("front");
          if (!collision && !unconfirmedFront) {
            takenByStrong.add(entry.role);
            return entry;
          }
          const reassigned =
            entry.face === "checking"
              ? assignRole([...takenByStrong], null)
              : classifyViewFromPose({
                  pose: null,
                  detected: false,
                  usedRoles: [...takenByStrong],
                  fallback: entry.role,
                });
          takenByStrong.add(reassigned);
          const reconciledFace: FaceStatus | "skipped" =
            entry.face === "none" && reassigned === "side" ? "skipped" : entry.face;
          return {
            ...entry,
            role: reassigned,
            face: reconciledFace,
            faceWarnings: reassigned === "side" ? [] : entry.faceWarnings,
          };
        });
      });
    };

    detectLandmarks(next.decoded.bitmap, next.role, detectConfig)
      .then((result) => applyDetection(result))
      .catch((error: unknown) => applyDetection(null, error));
  }, [staged, detectConfig]);

  const addFiles = async (
    files: FileList | File[],
    preferredRole?: ImageRole,
    precomputedDetection?: DetectionResult,
  ) => {
    const list = Array.from(files).filter((f) => f.type.startsWith("image/"));
    if (list.length === 0) {
      toast.warn("No images found", "Supported formats: JPEG, PNG, WebP, HEIC (if your browser decodes it).");
      return;
    }
    setBusy(true);
    for (const file of list) {
      try {
        setProgress(`Reading ${file.name}…`);
        const decoded = await decodeFile(file);
        const stats = pixelStats(decoded.bitmap);
        const quality = composeQuality({
          stats,
          set: null,
          imageWidth: decoded.width,
          imageHeight: decoded.height,
        });
        const suggested = suggestView(quality);
        // The role is chosen inside the updater so each file of a multi-file selection sees the roles
        // already handed out to the files before it. Detection always runs before skipping side.
        setStaged((current) => {
          const usedRoles = current.map((entry) => entry.role);
          const usePreferred = Boolean(preferredRole && !usedRoles.includes(preferredRole));
          const role = usePreferred ? preferredRole! : assignRole(usedRoles, suggested);
          const usePrecomputed = Boolean(precomputedDetection && list.length === 1);
          const preCheck = usePrecomputed && precomputedDetection ? faceCheckForRole(precomputedDetection, role) : null;
          return [
            ...current,
            {
              key: uid("staged"),
              decoded,
              role,
              roleLocked: usePreferred,
              quality,
              face: preCheck ? preCheck.face : "checking",
              faceWarnings: preCheck ? preCheck.faceWarnings : [],
              ...(usePrecomputed && precomputedDetection
                ? { cachedDetection: precomputedDetection, stabilizedFrames: 2 }
                : {}),
            },
          ];
        });
      } catch (error) {
        toast.error("Could not read image", error instanceof Error ? error.message : file.name);
      }
    }
    setProgress("");
    setBusy(false);
  };

  const addVideoScanResult = async (result: UploadedVideoScanResult, sourceName: string) => {
    const baseName = sourceName.replace(/\.[^.]+$/, "") || "video-scan";
    setBusy(true);
    let stagedCount = 0;
    try {
      for (const view of result.report.coveredViews) {
        const scan = result.report.views[view];
        const blob = result.keyframeBlobs[view];
        if (!scan || !blob) continue;
        setProgress(`Staging stabilized ${VIEW_LABEL[view].toLowerCase()} frame…`);
        const decoded = await decodeBlobImage(blob, `${baseName}-${view}.jpg`);
        const stats = pixelStats(decoded.bitmap);
        const quality = composeQuality({
          stats,
          set: scan.landmarkSet,
          imageWidth: decoded.width,
          imageHeight: decoded.height,
          pose: scan.stabilized.pose,
          poseSource: "mediapipe",
        });
        const cachedDetection: DetectionResult = {
          view,
          points: scan.landmarkSet.points,
          pose: scan.stabilized.pose ?? null,
          blendshapes: scan.stabilized.blendshapes,
          mesh3d: scan.landmarkSet.mesh3d,
          provider: "mediapipe",
          hasIris: Boolean(scan.landmarkSet.points["pupil.l"] && scan.landmarkSet.points["pupil.r"]),
          faceCount: 1,
        };
        const check = faceCheckForRole(cachedDetection, view);
        setStaged((current) => [
          ...current.filter((entry) => entry.role !== view),
          {
            key: uid("staged"),
            decoded,
            role: view,
            roleLocked: true,
            quality,
            face: check.face,
            faceWarnings: check.faceWarnings,
            cachedDetection,
            stabilizedFrames: scan.candidateCount,
          },
        ]);
        stagedCount += 1;
      }
      if (stagedCount > 0) {
        toast.success(
          "Video scan staged",
          `${stagedCount} stabilized view${stagedCount === 1 ? "" : "s"} extracted locally from ${sourceName}.`,
        );
      }
    } finally {
      setProgress("");
      setBusy(false);
    }
  };

  const removeStaged = (key: string) => {
    checkedRef.current.delete(key);
    setStaged((current) => {
      const target = current.find((s) => s.key === key);
      if (target) URL.revokeObjectURL(target.decoded.objectUrl);
      return current.filter((s) => s.key !== key);
    });
  };

  const updateRole = (key: string, role: ImageRole) => {
    setStaged((current) =>
      current.map((s) => {
        if (s.key !== key) return s;
        if (s.cachedDetection) {
          const retargeted = retargetDetectionRole(s.cachedDetection, role);
          const check = faceCheckForRole(retargeted, role);
          return {
            ...s,
            role,
            roleLocked: true,
            face: check.face,
            faceWarnings: check.faceWarnings,
            cachedDetection: retargeted,
          };
        }
        const alreadyChecked = checkedRef.current.get(key) === s.decoded;
        if (role === "side") {
          return {
            ...s,
            role,
            roleLocked: true,
            face: s.face === "none" ? "skipped" : s.face,
            faceWarnings: [],
          };
        }
        const face: Staged["face"] = s.face === "skipped" ? (alreadyChecked ? "none" : "checking") : s.face;
        if (face === "checking") checkedRef.current.delete(key);
        return { ...s, role, roleLocked: true, face };
      }),
    );
  };

  /** The cropped photograph replaces the staged one; its quality and face check are redone. */
  const applyPrep = async (key: string, blob: Blob) => {
    const entry = staged.find((s) => s.key === key);
    if (!entry) return;
    const decoded = await decodeBlobImage(blob, entry.decoded.fileName);
    const quality = composeQuality({
      stats: pixelStats(decoded.bitmap),
      set: null,
      imageWidth: decoded.width,
      imageHeight: decoded.height,
    });
    URL.revokeObjectURL(entry.decoded.objectUrl);
    checkedRef.current.delete(key);
    setStaged((current) =>
      current.map((s) =>
        s.key === key ? { ...s, decoded, quality, face: "checking", faceWarnings: [], cachedDetection: undefined } : s,
      ),
    );
    setPrepKey(null);
  };

  const roles = staged.map((s) => s.role);
  const duplicateRole = roles.length !== new Set(roles).size;
  const hasFront = roles.includes("front");
  const sexAnswered = targetSex !== null || sexSkipped;
  const canCreate = staged.length > 0 && !duplicateRole && !busy && sexAnswered;

  const handleCreate = async () => {
    if (!canCreate) return;
    creatingRef.current = true;
    setBusy(true);
    const entries = [...staged];
    const totalSteps = entries.length * 2 + 2;
    let completedSteps = 0;

    const advance = (step: string, opts?: { viewLabel?: string; detail?: string; previewUrl?: string | null }) => {
      completedSteps += 1;
      const pct = Math.min(99, Math.round((completedSteps / totalSteps) * 100));
      setProgress(step);
      setScanState({
        open: true,
        step,
        viewLabel: opts?.viewLabel,
        progress: pct,
        detail: opts?.detail,
        previewUrl: opts?.previewUrl ?? null,
      });
    };

    const writtenBlobIds: string[] = [];
    let analysisCreated = false;
    try {
      setScanState({
        open: true,
        step: "Starting local scan…",
        viewLabel: `${entries.length} photo${entries.length === 1 ? "" : "s"}`,
        progress: 4,
        detail: "Everything runs locally in your browser. Nothing is uploaded.",
        previewUrl: entries[0]?.decoded.objectUrl ?? null,
      });

      const prepared: {
        entry: Staged;
        image: AnalysisImage;
        landmarkSet: LandmarkSet;
      }[] = [];

      for (let i = 0; i < entries.length; i += 1) {
        const entry = entries[i]!;
        const roleLabel = VIEW_LABEL[entry.role];
        const viewStepLabel = `${roleLabel} · ${i + 1} of ${entries.length}`;

        advance(
          entry.cachedDetection
            ? `Mapping ${roleLabel.toLowerCase()} landmarks…`
            : `Scanning ${roleLabel.toLowerCase()} photo…`,
          {
            viewLabel: viewStepLabel,
            detail:
              entry.role === "side"
                ? "Checking profile geometry locally (skips cleanly if no frontal face is found)"
                : "Detecting facial landmarks and 3D mesh locally",
            previewUrl: entry.decoded.objectUrl,
          },
        );

        let detection: DetectionResult | null = entry.cachedDetection ?? null;
        if (!detection) {
          try {
            detection = await detectLandmarks(entry.decoded.bitmap, entry.role, detectConfig);
          } catch {
            // Side profiles and unrecognised views must never abort analysis creation.
            detection = null;
          }
        }

        advance(`Preparing ${roleLabel.toLowerCase()} photo…`, {
          viewLabel: viewStepLabel,
          detail: "Optimizing and storing photograph in local browser storage",
          previewUrl: entry.decoded.objectUrl,
        });

        const stored = await prepareStorageBlob(entry.decoded);
        const blobId = uid("img");
        await putImage({
          id: blobId,
          blob: stored.blob,
          mimeType: stored.blob.type || "image/jpeg",
          width: stored.width,
          height: stored.height,
          createdAt: Date.now(),
          fileName: entry.decoded.fileName,
          originalBytes: entry.decoded.sizeBytes,
        });
        writtenBlobIds.push(blobId);
        primeImageUrl(blobId, entry.decoded.objectUrl);

        let landmarkSet: LandmarkSet = {
          view: entry.role as ViewType,
          points: {},
          customDefs: [],
        };
        let quality = entry.quality;

        if (detection) {
          const retargeted = retargetDetectionRole(detection, entry.role as ViewType);
          const scaled = scaleDetectionToDimensions(
            retargeted,
            entry.decoded.width,
            entry.decoded.height,
            stored.width,
            stored.height,
          );
          landmarkSet = mergeDetection(entry.role as ViewType, scaled).set;
          try {
            quality = composeQuality({
              stats: pixelStats(entry.decoded.bitmap),
              set: landmarkSet,
              imageWidth: stored.width,
              imageHeight: stored.height,
              pose: scaled.pose,
              poseSource: "mediapipe",
            });
          } catch {
            // Fall back to staging quality report if bitmap stats fail.
          }
        }

        prepared.push({
          entry,
          landmarkSet,
          image: {
            id: uid("im"),
            blobId,
            role: entry.role,
            width: stored.width,
            height: stored.height,
            fileName: entry.decoded.fileName,
            mimeType: stored.blob.type || "image/jpeg",
            sizeBytes: stored.blob.size,
            addedAt: Date.now(),
            transform: { rotation: 0 },
            quality,
            note: undefined,
          },
        });
      }

      advance("Computing scores & saving…", {
        viewLabel: "Finalizing",
        detail: "Evaluating geometric ratios and storing baseline snapshot",
        previewUrl: null,
      });

      const analysisId = await createAnalysis({
        name: name.trim() || `Analysis ${new Date().toLocaleDateString()}`,
        profileId,
      });

      patch((draft) => {
        for (const item of prepared) {
          draft.images.push(item.image);
          draft.landmarkSets[item.entry.role] = item.landmarkSet;
        }
        draft.settings.targetSex = targetSex;
        draft.settings.referenceSex = targetSex;
      });
      analysisCreated = true;

      const hasLandmarks = prepared.some((item) => Object.keys(item.landmarkSet.points).length > 0);
      if (hasLandmarks) {
        fetchSnapshot("detection");
      }

      setScanState((prev) => ({ ...prev, step: "Saving analysis…", progress: 98 }));
      await save();

      updateSettings((draft) => {
        draft.analysis.defaultProfileId = profileId;
        draft.analysis.targetSex = targetSex;
        draft.analysis.referenceSex = targetSex;
      });

      setScanState((prev) => ({ ...prev, step: "Complete", progress: 100 }));
      toast.success(
        "Analysis created",
        hasLandmarks
          ? "Landmarks detected — review your results or refine points in the editor."
          : "Open the editor to place landmarks on your photos.",
      );
      navigate(`/analysis/${analysisId}`);
    } catch (error) {
      if (!analysisCreated && writtenBlobIds.length > 0) {
        await Promise.allSettled(writtenBlobIds.map((id) => deleteImage(id)));
      }
      toast.error("Could not create the analysis", error instanceof Error ? error.message : undefined);
      creatingRef.current = false;
      setBusy(false);
      setProgress("");
      setScanState({ open: false, step: "", progress: 0 });
    }
  };

  return (
    <Page width="form">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">New analysis</h1>
        <p className="mt-1 max-w-xl text-[15px] leading-relaxed text-muted">
          Add a straight-on front photo and, if you have one, a true profile. Everything stays on this device.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.5fr_1fr]">
        <div className="space-y-3">
          <div
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              void addFiles(event.dataTransfer.files);
            }}
            className={cn(
              "flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed px-6 py-16 text-center transition-colors",
              dragging ? "border-accent/60 bg-accent/[0.04]" : "border-line bg-panel/40 hover:border-faint/50",
            )}
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-full border border-line bg-raised text-muted">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
            </div>
            <div className="text-[17px] font-semibold text-ink">Drop images here</div>
            <div className="text-[14px] text-muted">or choose files from your device. JPEG, PNG or WebP.</div>
            <div className="flex flex-wrap justify-center gap-2">
              <Button
                variant="primary"
                onClick={() => inputRef.current?.click()}
                leadingIcon={<ImagePlus className="h-4 w-4" />}
              >
                Choose files
              </Button>
              <Button
                variant="secondary"
                onClick={() => setCameraOpen(true)}
                leadingIcon={<Camera className="h-4 w-4" />}
              >
                Take a guided photo
              </Button>
              <Button
                variant="secondary"
                onClick={() => setVideoScanOpen(true)}
                leadingIcon={<Film className="h-4 w-4" />}
                data-testid="open-video-scan"
              >
                Scan a short video
              </Button>
            </div>
            <FileInput
              ref={inputRef}
              variant="hidden"
              accept="image/*"
              multiple
              ariaLabel="Choose photographs"
              onFiles={(files) => void addFiles(files)}
            />
            {progress && <div className="text-xs text-accent">{progress}</div>}
          </div>

          {staged.length > 0 && (
            <Panel>
              <PanelHeader
                title={`${staged.length} image${staged.length === 1 ? "" : "s"} staged`}
                subtitle="Assign one role per image. Role decides which metrics are evaluated."
                dense
              />
              <div className="divide-y divide-line">
                {staged.map((entry) => (
                  <div
                    key={entry.key}
                    className="flex gap-3 p-3"
                    data-testid="staged-image"
                    data-file={entry.decoded.fileName ?? ""}
                    data-role={entry.role}
                  >
                    <img
                      src={entry.decoded.objectUrl}
                      alt=""
                      className="h-[92px] w-[72px] shrink-0 rounded-md border border-line object-cover"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="truncate text-base text-ink">{entry.decoded.fileName ?? "Image"}</div>
                          <div className="text-xs text-faint">
                            {entry.decoded.width} × {entry.decoded.height} · {formatBytes(entry.decoded.sizeBytes)} ·{" "}
                            {entry.decoded.mimeType.replace("image/", "").toUpperCase()}
                          </div>
                        </div>
                        <div className="flex shrink-0 gap-1">
                          <IconButton label="Crop and rotate" size="xs" onClick={() => setPrepKey(entry.key)}>
                            <Crop className="h-3.5 w-3.5" />
                          </IconButton>
                          <IconButton label="Remove image" size="xs" onClick={() => removeStaged(entry.key)}>
                            <Trash2 className="h-3.5 w-3.5" />
                          </IconButton>
                        </div>
                      </div>

                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <SegmentedControl
                          value={entry.role}
                          options={ROLE_OPTIONS}
                          onChange={(role) => updateRole(entry.key, role)}
                          size="sm"
                        />
                        <span className="flex items-center gap-1.5 text-xs text-faint">
                          quality <ConfidenceBar value={entry.quality.overall / 100} showLabel />
                        </span>
                      </div>

                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {entry.quality.issues.slice(0, 3).map((issue) => (
                          <Badge
                            key={issue.id}
                            tone={issue.severity === "error" ? "bad" : issue.severity === "warn" ? "warn" : "neutral"}
                            title={issue.hint}
                          >
                            {issue.message}
                          </Badge>
                        ))}
                        {entry.face === "checking" && <Badge tone="neutral">checking face…</Badge>}
                        {entry.face === "found" && <Badge tone="good">face found</Badge>}
                        {entry.stabilizedFrames && entry.stabilizedFrames >= 2 && (
                          <Badge tone="measured">{`stabilized · ${entry.stabilizedFrames} frames`}</Badge>
                        )}
                        {entry.face === "multiple" && <Badge tone="warn">more than one face</Badge>}
                        {entry.face === "none" && (
                          <Badge tone="warn" title="You can still place the points by hand in the editor.">
                            no face found
                          </Badge>
                        )}
                        {entry.face === "skipped" && (
                          <Badge
                            tone="accent"
                            title="Frontal detection could not lock onto this profile. You can place profile landmarks manually in the editor."
                          >
                            side profile · manual points available
                          </Badge>
                        )}
                        {entry.face === "unavailable" && (
                          <Badge
                            tone="neutral"
                            title="Automatic detection could not run in this environment; manual placement still works."
                          >
                            detector unavailable
                          </Badge>
                        )}
                        {entry.quality.issues.length === 0 && entry.faceWarnings.length === 0 && (
                          <Badge tone="good">no issues detected</Badge>
                        )}
                      </div>
                      {entry.faceWarnings.length > 0 && (
                        <ul className="mt-1.5 space-y-0.5 text-xs leading-relaxed text-muted">
                          {entry.faceWarnings.slice(0, 2).map((warning, idx) => (
                            <li key={idx}>{warning}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </Panel>
          )}
        </div>

        <div className="space-y-3">
          <Panel>
            <PanelHeader title="Analysis setup" dense />
            <div className="space-y-3 p-3">
              <Field label="Name" hint="Used in history, compare and reports.">
                <Input
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder={`Analysis ${new Date().toLocaleDateString()}`}
                />
              </Field>
              <Field
                label="Scoring profile"
                hint="The profile is snapshotted into the analysis; editing it later will not rewrite this record."
              >
                <Select value={profileId} onChange={(event) => setProfileId(event.target.value)}>
                  {profiles.map((profile) => (
                    <option key={profile.id} value={profile.id}>
                      {profile.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <SexChoice
                value={targetSex}
                suggested={settings.analysis.targetSex}
                skipped={sexSkipped}
                onChange={(value) => {
                  setTargetSex(value);
                  setSexSkipped(false);
                }}
                onSkip={() => {
                  setTargetSex(null);
                  setSexSkipped(true);
                }}
              />
              <Button
                variant="primary"
                className="w-full"
                disabled={!canCreate}
                loading={busy}
                onClick={() => void handleCreate()}
                leadingIcon={!busy ? <Check className="h-4 w-4" /> : undefined}
              >
                Create analysis
              </Button>
              {!sexAnswered && staged.length > 0 && (
                <p className="text-sm text-faint">Choose one above (or “Prefer not to say”) to continue.</p>
              )}
              {duplicateRole && (
                <p className="text-sm text-warn">Each role can only be used once — remove or re-assign a duplicate.</p>
              )}
              {!hasFront && staged.length > 0 && (
                <p className="text-sm text-faint">
                  No front view assigned: front metrics will be unavailable, but profile metrics still work.
                </p>
              )}
            </div>
          </Panel>

          <p className="text-[13px] leading-relaxed text-muted">
            Tip: shoot with the rear camera at arm&apos;s length, level with the face, in soft light. A close selfie
            widens the nose and skews width ratios, and head rotation inflates asymmetry. Detection runs in your
            browser; if it is unavailable the editor switches to guided manual placement.
          </p>
        </div>
      </div>
      <PhotoPrep
        open={prepKey !== null}
        image={staged.find((entry) => entry.key === prepKey)?.decoded ?? null}
        title="Crop and rotate"
        confirmLabel="Apply"
        onCancel={() => setPrepKey(null)}
        onConfirm={({ blob }) => (prepKey ? applyPrep(prepKey, blob) : undefined)}
      />
      <GuidedCamera
        open={cameraOpen}
        onCancel={() => setCameraOpen(false)}
        onCapture={(file, mode, stabilized) => addFiles([file], mode, stabilized)}
      />
      <VideoScanImport
        open={videoScanOpen}
        onClose={() => setVideoScanOpen(false)}
        onComplete={(result, fileName) => addVideoScanResult(result, fileName)}
      />
      <ScanOverlay
        open={scanState.open}
        step={scanState.step}
        viewLabel={scanState.viewLabel}
        progress={scanState.progress}
        detail={scanState.detail}
        previewUrl={scanState.previewUrl}
      />
    </Page>
  );
}
