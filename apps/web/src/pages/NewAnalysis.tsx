import { Page } from "@/components/layout/Page";
import * as React from "react";
import { Link, useNavigate } from "react-router";
import {
  ArrowRight,
  Camera,
  Check,
  ChevronDown,
  Crop,
  Film,
  ImagePlus,
  Loader2,
  RefreshCw,
  ScanFace,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { useAnalysisStore, useProfiles } from "@/store/analysis";
import { useSettingsStore } from "@/store/settings";
import { useExpertMode } from "@/hooks/useExpertMode";
import { decodeBlobImage, decodeFile, pixelStats, prepareStorageBlob, type DecodedImage } from "@/lib/image";
import {
  clearDetectionCaches,
  detectLandmarks,
  mergeDetection,
  resetLandmarker,
  retargetDetectionRole,
  type DetectionResult,
} from "@/lib/detection";
import { fuseMultiAngleMesh3d, partitionSweepCaptures } from "@/lib/guidedCapture";
import { detectAngleTextureSide } from "@/components/results/mesh3dWebgl";
import { classifyFaceCheck, classifyFaceCheckError } from "@/lib/photoCheck";
import { classifyViewFromPose } from "@/lib/viewClassify";
import { pickLocale, useLocale } from "@/lib/i18n";
import { GuidedCamera, type GuidedCaptureItem } from "@/components/analysis/GuidedCamera";
import { PhotoPrep, type FaceStatus } from "@/components/analysis/PhotoPrep";
import { ScanOverlay } from "@/components/analysis/ScanOverlay";
import { SexChoice } from "@/components/analysis/SexChoice";
import { VideoScanImport } from "@/components/analysis/VideoScanImport";
import type { UploadedVideoScanResult } from "@/lib/videoScanner";
import { deleteImage, putImage } from "@/lib/persistence";
import { primeImageUrl } from "@/lib/imageCache";
import { assignRole, composeQuality, suggestView } from "@facelab/domain/analysis/quality";
import type { AnalysisImage, ImageQualityReport, ImageRole } from "@facelab/domain/analysis/types";
import { VIEW_LABEL, type LandmarkSet, type Mesh3dAngleTexture, type ViewType } from "@facelab/domain/landmarks/types";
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
  /** Actionable failure detail when still-photo detection did not produce landmarks. */
  faceError?: string;
  cachedDetection?: DetectionResult;
  stabilizedSet?: LandmarkSet;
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

export default function NewAnalysisPage() {
  const expertMode = useExpertMode();
  const locale = useLocale();
  const L = <T,>(en: T, pl: T): T => pickLocale(locale, { en, pl });
  const navigate = useNavigate();
  const createAnalysis = useAnalysisStore((s) => s.createAnalysis);
  const patch = useAnalysisStore((s) => s.patch);
  const fetchSnapshot = useAnalysisStore((s) => s.fetchSnapshot);
  const save = useAnalysisStore((s) => s.save);
  const profiles = useProfiles();
  const settings = useSettingsStore((s) => s.settings);
  const updateSettings = useSettingsStore((s) => s.update);

  const roleOptions = React.useMemo(
    () => [
      { value: "front" as const, label: locale === "pl" ? "Przód" : "Front" },
      { value: "threeQuarter" as const, label: locale === "pl" ? "3/4" : "Three-quarter" },
      { value: "side" as const, label: locale === "pl" ? "Profil" : "Side" },
    ],
    [locale],
  );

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
  const pendingMeshAnglesRef = React.useRef<
    Partial<Record<"left" | "right", { file: File; uvs: [number, number][]; yawDeg?: number }>>
  >({});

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
        let nextFaceError: string | undefined;
        if (retargetedResult) {
          const check = faceCheckForRole(retargetedResult, nextRole);
          nextFace = check.face;
          nextWarnings = check.faceWarnings;
        } else {
          const errStatus = classifyFaceCheckError(error);
          nextFace = nextRole === "side" && errStatus === "none" ? "skipped" : errStatus;
          if (nextFace === "none" || nextFace === "unavailable") {
            const rawMsg = error instanceof Error ? error.message : "";
            nextFaceError =
              rawMsg.trim() ||
              (nextFace === "none"
                ? "No face landmarks were found on this photo."
                : "Automatic detection could not load the landmark model.");
          }
        }

        const updated = current.map((entry) =>
          entry.key === next.key
            ? {
                ...entry,
                role: nextRole,
                face: nextFace,
                faceWarnings: nextWarnings,
                faceError: nextFaceError,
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
    precomputedSet?: LandmarkSet,
    precomputedFrames?: number,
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
          set: precomputedSet ?? null,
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
          const usePrecomputed = Boolean(precomputedSet && list.length === 1);
          return [
            ...current,
            {
              key: uid("staged"),
              decoded,
              role,
              roleLocked: usePreferred,
              quality,
              face: usePrecomputed ? "found" : "checking",
              faceWarnings: [],
              ...(usePrecomputed && precomputedSet
                ? { stabilizedSet: precomputedSet, stabilizedFrames: precomputedFrames ?? 2 }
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
        setStaged((current) => [
          ...current.filter((entry) => entry.role !== view),
          {
            key: uid("staged"),
            decoded,
            role: view,
            roleLocked: true,
            quality,
            face: "found",
            faceWarnings: [],
            stabilizedSet: scan.landmarkSet,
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
        if (!detection && !entry.stabilizedSet) {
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

        if (entry.stabilizedSet) {
          const sx = entry.decoded.width > 0 ? stored.width / entry.decoded.width : 1;
          const sy = entry.decoded.height > 0 ? stored.height / entry.decoded.height : 1;
          const scaledPoints: LandmarkSet["points"] = {};
          for (const [id, point] of Object.entries(entry.stabilizedSet.points)) {
            scaledPoints[id] = { ...point, x: point.x * sx, y: point.y * sy };
          }
          landmarkSet = {
            ...entry.stabilizedSet,
            view: entry.role as ViewType,
            points: scaledPoints,
          };
        } else if (detection) {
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

        if (entry.role === "front" && landmarkSet.mesh3d && landmarkSet.mesh3d.length >= 468) {
          const pendingAngles = pendingMeshAnglesRef.current;
          const storedAngles: Partial<Record<"left" | "right", Mesh3dAngleTexture>> = {};
          for (const side of ["left", "right"] as const) {
            const aux = pendingAngles[side];
            if (!aux || aux.uvs.length < 468) continue;
            try {
              const decodedAux = await decodeFile(aux.file);
              const preparedAux = await prepareStorageBlob(decodedAux);
              const auxBlobId = uid("img");
              await putImage({
                id: auxBlobId,
                blob: preparedAux.blob,
                mimeType: preparedAux.blob.type || "image/jpeg",
                width: preparedAux.width,
                height: preparedAux.height,
                createdAt: Date.now(),
                fileName: decodedAux.fileName,
                originalBytes: decodedAux.sizeBytes,
              });
              writtenBlobIds.push(auxBlobId);
              primeImageUrl(auxBlobId, decodedAux.objectUrl);
              storedAngles[side] = {
                blobId: auxBlobId,
                uvs: aux.uvs,
                ...(aux.yawDeg !== undefined ? { yawDeg: aux.yawDeg } : {}),
              };
            } catch {
              // Auxiliary 3D textures are visual-only; never block analysis creation.
            }
          }
          if (storedAngles.left || storedAngles.right) {
            landmarkSet = { ...landmarkSet, mesh3dAngles: storedAngles };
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

  const retryDetection = React.useCallback(async (key: string) => {
    clearDetectionCaches();
    await resetLandmarker();
    checkedRef.current.delete(key);
    setStaged((current) =>
      current.map((entry) =>
        entry.key === key
          ? {
              ...entry,
              face: "checking",
              faceWarnings: [],
              faceError: undefined,
              cachedDetection: undefined,
            }
          : entry,
      ),
    );
  }, []);

  const scoreCapture = (item: GuidedCaptureItem): number => {
    const pts = item.stabilizedSet ? Object.values(item.stabilizedSet.points) : [];
    if (pts.length === 0) return 0;
    const avgConf = pts.reduce((sum, p) => sum + (p.confidence ?? 0), 0) / pts.length;
    return pts.length * 2 + avgConf * 20 + (item.stabilizedFrames ?? 0) * 3;
  };

  const handleGuidedSweep = async (captures: GuidedCaptureItem[]) => {
    const { front, threeQuarters, sides } = partitionSweepCaptures(captures);

    const bestThreeQuarter = [...threeQuarters].sort((a, b) => scoreCapture(b) - scoreCapture(a))[0];
    const bestSide = [...sides].sort((a, b) => scoreCapture(b) - scoreCapture(a))[0];

    // Preserve both left and right 3/4 frames for multi-angle 3D texture blending (mirror-invariant).
    const nextAngles: Partial<Record<"left" | "right", { file: File; uvs: [number, number][]; yawDeg?: number }>> = {};
    for (const item of threeQuarters) {
      const mesh = item.stabilizedSet?.mesh3d;
      if (!mesh || mesh.length < 468) continue;
      const detectedSide = detectAngleTextureSide(mesh) ?? (item.step === "threeQuarterLeft" ? "left" : "right");
      nextAngles[detectedSide] = {
        file: item.file,
        uvs: mesh.slice(0, 468).map(([u, v]) => [u, v] as [number, number]),
        yawDeg: item.pose?.yaw,
      };
    }
    pendingMeshAnglesRef.current = nextAngles;

    const extraSets = [...threeQuarters, ...sides]
      .map((c) => c.stabilizedSet)
      .filter((s): s is LandmarkSet => Boolean(s));

    if (front) {
      const fusedFront =
        front.stabilizedSet && extraSets.length > 0
          ? fuseMultiAngleMesh3d(front.stabilizedSet, extraSets)
          : front.stabilizedSet;
      await addFiles([front.file], "front", fusedFront, front.stabilizedFrames);
    }
    if (bestThreeQuarter) {
      await addFiles(
        [bestThreeQuarter.file],
        "threeQuarter",
        bestThreeQuarter.stabilizedSet,
        bestThreeQuarter.stabilizedFrames,
      );
    }
    if (bestSide) {
      await addFiles([bestSide.file], "side", bestSide.stabilizedSet, bestSide.stabilizedFrames);
    }
  };

  return (
    <Page width="form">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
          {L("Scan your face", "Zeskanuj swoją twarz")}
        </h1>
        <p className="mt-1.5 max-w-xl text-[15px] leading-relaxed text-muted">
          {L(
            "Start a smooth continuous 3D scan with live AR tracking. Everything stays private on your device.",
            "Uruchom płynny, ciągły skan 3D z podglądem siatki AR na żywo. Wszystko zostaje prywatnie na Twoim urządzeniu.",
          )}
        </p>
      </div>

      <Link
        to="/preview/capture-16"
        data-testid="new-capture16-beta-banner"
        className="focusring group flex min-h-[48px] items-center justify-between gap-3 rounded-2xl border border-accent/35 bg-accent/[0.08] px-4 py-3 transition-colors hover:border-accent/60 hover:bg-accent/[0.12]"
      >
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-accent/35 bg-accent/15 text-accent">
            <Sparkles className="h-4 w-4" aria-hidden />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-ink">
                {L("Try the new 3D Scanner (Beta)", "Wypróbuj nowy Skaner 3D (Beta)")}
              </span>
              <Badge tone="accent">Beta</Badge>
            </div>
            <p className="mt-0.5 text-xs text-muted">
              {L("Fullscreen Face ID · automatic 16-angle 3D capture", "Pełny ekran Face ID · automatyczne 16 ujęć 3D")}
            </p>
          </div>
        </div>
        <ArrowRight
          className="h-4 w-4 shrink-0 text-accent transition-transform group-hover:translate-x-0.5"
          aria-hidden
        />
      </Link>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1.55fr_1fr]">
        <div className="space-y-4">
          {cameraOpen ? (
            <GuidedCamera
              open={cameraOpen}
              inline
              sweep
              onCancel={() => setCameraOpen(false)}
              onCapture={(file, mode, stabilized) => addFiles([file], mode, stabilized)}
              onSweepComplete={handleGuidedSweep}
            />
          ) : (
            <div
              data-testid="live-scan-hero"
              className="relative overflow-hidden rounded-3xl border border-line/85 bg-[#090b10] p-6 text-slate-100 shadow-pop sm:p-8"
            >
              <div
                aria-hidden
                className="pointer-events-none absolute -right-14 -top-14 h-56 w-56 rounded-full bg-cyan-500/15 blur-3xl"
              />
              <div className="relative flex flex-col items-center gap-5 text-center sm:flex-row sm:items-center sm:text-left">
                <div className="relative flex h-28 w-28 shrink-0 items-center justify-center rounded-full border border-cyan-400/35 bg-cyan-400/10">
                  <div
                    aria-hidden
                    className="absolute inset-1.5 rounded-full border border-dashed border-cyan-300/45"
                  />
                  <ScanFace className="h-12 w-12 text-cyan-200" aria-hidden />
                </div>
                <div className="min-w-0 flex-1 space-y-2.5">
                  <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-400/10 px-2.5 py-0.5 text-xs font-medium text-emerald-300">
                    {L("Recommended · Live 3D FaceID scan", "Zalecane · skan 3D na żywo")}
                  </div>
                  <h2 className="text-xl font-semibold tracking-tight text-white sm:text-2xl">
                    {L("Live guided face scan", "Skan twarzy 3D na żywo")}
                  </h2>
                  <p className="max-w-md text-sm leading-relaxed text-slate-300">
                    {L(
                      "Slowly turn your head inside the ring while live AR tracks your face — key front and 3/4 angles capture automatically.",
                      "Powoli obracaj głowę w pierścieniu z siatką AR na żywo — kluczowe ujęcia przodu i 3/4 zapiszą się automatycznie bez klikania.",
                    )}
                  </p>
                  <div className="pt-1">
                    <Button
                      variant="primary"
                      size="lg"
                      onClick={() => setCameraOpen(true)}
                      leadingIcon={<Camera className="h-4 w-4" />}
                      data-testid="start-live-scan"
                    >
                      {L("Start Live Scan", "Rozpocznij skan 3D")}
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Secondary options: Gallery upload & short video clip */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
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
                "flex flex-col justify-between gap-3 rounded-2xl border p-4 transition-colors",
                dragging ? "border-accent bg-accent/10" : "border-line/85 bg-panel hover:border-faint/60",
              )}
            >
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-sm font-semibold text-ink">
                  {busy ? (
                    <Loader2 className="h-4 w-4 animate-spin text-accent" />
                  ) : (
                    <Upload className="h-4 w-4 text-accent" />
                  )}
                  <span>{L("Upload from gallery", "Dodaj zdjęcia z galerii")}</span>
                </div>
                <p className="text-xs leading-relaxed text-muted">
                  {L(
                    "Drop photos here or choose JPEG, PNG or WebP files.",
                    "Upuść zdjęcia tutaj lub wybierz pliki JPEG, PNG, WebP.",
                  )}
                </p>
              </div>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => inputRef.current?.click()}
                leadingIcon={<ImagePlus className="h-4 w-4" />}
              >
                {L("Choose files", "Wybierz zdjęcia")}
              </Button>
            </div>

            <div className="flex flex-col justify-between gap-3 rounded-2xl border border-line/85 bg-panel p-4 transition-colors hover:border-faint/60">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-sm font-semibold text-ink">
                  <Film className="h-4 w-4 text-accent" />
                  <span>{L("Scan a short video", "Zeskanuj krótki film")}</span>
                </div>
                <p className="text-xs leading-relaxed text-muted">
                  {L(
                    "Extract stabilized Front, 3/4 and Side frames from a 3–15s clip.",
                    "Wyciągnij ustabilizowane klatki z krótkiego nagrania 3–15 s.",
                  )}
                </p>
              </div>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setVideoScanOpen(true)}
                leadingIcon={<Film className="h-4 w-4" />}
                data-testid="open-video-scan"
              >
                {L("Select video clip", "Wybierz wideo")}
              </Button>
            </div>
          </div>

          <FileInput
            ref={inputRef}
            variant="hidden"
            accept="image/*"
            multiple
            ariaLabel={L("Choose photographs", "Wybierz zdjęcia")}
            onFiles={(files) => void addFiles(files)}
          />
          {progress && <div className="text-xs text-accent">{progress}</div>}

          {staged.length > 0 && (
            <Panel>
              <PanelHeader
                title={L(
                  `${staged.length} image${staged.length === 1 ? "" : "s"} staged`,
                  `Gotowe zdjęcia: ${staged.length}`,
                )}
                subtitle={L(
                  "Assign one role per image. Role decides which metrics are evaluated.",
                  "Przypisz jedną rolę do każdego zdjęcia.",
                )}
                dense
              />
              <div className="divide-y divide-line">
                {staged.map((entry) => (
                  <div
                    key={entry.key}
                    className="flex min-w-0 gap-3 p-3 sm:p-3.5"
                    data-testid="staged-image"
                    data-file={entry.decoded.fileName ?? ""}
                    data-role={entry.role}
                  >
                    <img
                      src={entry.decoded.objectUrl}
                      alt=""
                      className="h-[92px] w-[72px] shrink-0 rounded-lg border border-line/70 object-cover"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="truncate text-base text-ink">
                            {entry.decoded.fileName ?? L("Image", "Zdjęcie")}
                          </div>
                          <div className="text-xs text-faint">
                            {entry.decoded.width} × {entry.decoded.height} · {formatBytes(entry.decoded.sizeBytes)} ·{" "}
                            {entry.decoded.mimeType.replace("image/", "").toUpperCase()}
                          </div>
                        </div>
                        <div className="flex shrink-0 gap-1">
                          <IconButton
                            label={L("Crop and rotate", "Przytnij i obróć")}
                            size="sm"
                            onClick={() => setPrepKey(entry.key)}
                          >
                            <Crop className="h-3.5 w-3.5" />
                          </IconButton>
                          <IconButton
                            label={L("Remove image", "Usuń zdjęcie")}
                            size="sm"
                            onClick={() => removeStaged(entry.key)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </IconButton>
                        </div>
                      </div>

                      <div className="mt-2 flex max-w-full flex-wrap items-center gap-2 overflow-x-auto">
                        <SegmentedControl
                          value={entry.role}
                          options={roleOptions}
                          onChange={(role) => updateRole(entry.key, role)}
                          size="sm"
                        />
                        <span className="flex items-center gap-1.5 text-xs text-faint">
                          {L("quality", "jakość")} <ConfidenceBar value={entry.quality.overall / 100} showLabel />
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
                        {entry.face === "checking" && (
                          <Badge tone="neutral">{L("checking face…", "sprawdzanie twarzy…")}</Badge>
                        )}
                        {entry.face === "found" && <Badge tone="good">{L("face found", "twarz wykryta")}</Badge>}
                        {entry.stabilizedFrames && entry.stabilizedFrames >= 2 && (
                          <Badge tone="measured">
                            {L(
                              `stabilized · ${entry.stabilizedFrames} frames`,
                              `ustabilizowane · ${entry.stabilizedFrames} klatek`,
                            )}
                          </Badge>
                        )}
                        {entry.face === "multiple" && (
                          <Badge tone="warn">{L("more than one face", "więcej niż 1 twarz")}</Badge>
                        )}
                        {entry.face === "none" && (
                          <Badge
                            tone="warn"
                            title={L(
                              "You can still place the points by hand in the editor.",
                              "Możesz ustawić punkty ręcznie w edytorze.",
                            )}
                          >
                            {L("no face found", "nie wykryto twarzy")}
                          </Badge>
                        )}
                        {entry.face === "skipped" && (
                          <Badge
                            tone="accent"
                            title={L(
                              "Frontal detection could not lock onto this profile. You can place profile landmarks manually in the editor.",
                              "Możesz ustawić punkty profilu ręcznie w edytorze.",
                            )}
                          >
                            {L("side profile · manual points available", "profil · tryb ręczny dostępny")}
                          </Badge>
                        )}
                        {entry.face === "unavailable" && (
                          <Badge
                            tone="neutral"
                            title={L(
                              "Automatic detection could not run in this environment; manual placement still works.",
                              "Detekcja automatyczna niedostępna — możesz ustawić punkty ręcznie.",
                            )}
                          >
                            {L("detector unavailable", "detektor niedostępny")}
                          </Badge>
                        )}
                        {entry.quality.issues.length === 0 && entry.faceWarnings.length === 0 && (
                          <Badge tone="good">{L("no issues detected", "bez zastrzeżeń")}</Badge>
                        )}
                      </div>
                      {entry.faceWarnings.length > 0 && (
                        <ul className="mt-1.5 space-y-0.5 text-xs leading-relaxed text-muted">
                          {entry.faceWarnings.slice(0, 2).map((warning, idx) => (
                            <li key={idx}>{warning}</li>
                          ))}
                        </ul>
                      )}
                      {(entry.face === "none" || entry.face === "unavailable") && (
                        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warn/35 bg-warn/[0.06] px-2.5 py-2 text-xs">
                          <span className="min-w-0 text-muted">
                            {entry.faceError ??
                              L(
                                "Automatic detection did not finish cleanly. Retry or place points manually in the editor.",
                                "Automatyczna detekcja nie powiodła się. Spróbuj ponownie lub ustaw punkty ręcznie w edytorze.",
                              )}
                          </span>
                          <Button
                            size="xs"
                            variant="secondary"
                            data-testid="retry-detection"
                            onClick={() => void retryDetection(entry.key)}
                            leadingIcon={<RefreshCw className="h-3 w-3" />}
                          >
                            {L("Retry detection", "Ponów detekcję")}
                          </Button>
                        </div>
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
            <PanelHeader title={L("Analysis setup", "Ustawienia analizy")} dense />
            <div className="space-y-3.5 p-4">
              <Field
                label={L("Name", "Nazwa")}
                hint={L("Used in history, compare and reports.", "Widoczna w historii, porównaniach i raportach.")}
              >
                <Input
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder={L(
                    `Analysis ${new Date().toLocaleDateString()}`,
                    `Analiza ${new Date().toLocaleDateString()}`,
                  )}
                />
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
              {expertMode && (
                <details className="group rounded-xl border border-line/70 bg-canvas/50 px-3 py-2">
                  <summary className="flex min-h-[40px] cursor-pointer list-none items-center justify-between text-xs font-medium text-muted hover:text-ink sm:min-h-0">
                    <span>{L("Advanced · Scoring profile", "Zaawansowane · profil oceny")}</span>
                    <ChevronDown className="h-3.5 w-3.5 transition-transform group-open:rotate-180" aria-hidden />
                  </summary>
                  <div className="pt-3">
                    <Field
                      label={L("Scoring profile", "Profil oceny")}
                      hint={L(
                        "The profile is snapshotted into the analysis; editing it later will not rewrite this record.",
                        "Profil zostaje zapisany w tej analizie na stałe.",
                      )}
                    >
                      <Select value={profileId} onChange={(event) => setProfileId(event.target.value)}>
                        {profiles.map((profile) => (
                          <option key={profile.id} value={profile.id}>
                            {profile.name}
                          </option>
                        ))}
                      </Select>
                    </Field>
                  </div>
                </details>
              )}
              <Button
                variant="primary"
                className="min-h-[44px] w-full"
                disabled={!canCreate}
                loading={busy}
                onClick={() => void handleCreate()}
                leadingIcon={!busy ? <Check className="h-4 w-4" /> : undefined}
              >
                {L("Create analysis", "Utwórz analizę")}
              </Button>
              {!sexAnswered && staged.length > 0 && (
                <p className="text-sm text-faint">
                  {L(
                    "Choose one above (or “Prefer not to say”) to continue.",
                    "Wybierz jedną z opcji powyżej (lub „Wolę nie podawać”), aby kontynuować.",
                  )}
                </p>
              )}
              {duplicateRole && (
                <p className="text-sm text-warn">
                  {L(
                    "Each role can only be used once — remove or re-assign a duplicate.",
                    "Każdą rolę można przypisać tylko raz — usuń duplikat.",
                  )}
                </p>
              )}
              {!hasFront && staged.length > 0 && (
                <p className="text-sm text-faint">
                  {L(
                    "No front view assigned: front metrics will be unavailable, but profile metrics still work.",
                    "Brak zdjęcia z przodu: metryki profilu nadal będą działać.",
                  )}
                </p>
              )}
            </div>
          </Panel>

          <p className="text-[13px] leading-relaxed text-muted">
            {L(
              "Tip: hold your phone at arm's length at eye level in soft, even light. Everything runs privately inside your browser.",
              "Wskazówka: trzymaj telefon na długość ręki, na wysokości oczu, w równym świetle. Wszystko działa lokalnie w przeglądarce.",
            )}
          </p>
        </div>
      </div>
      <PhotoPrep
        open={prepKey !== null}
        image={staged.find((entry) => entry.key === prepKey)?.decoded ?? null}
        title={L("Crop and rotate", "Przytnij i obróć")}
        confirmLabel={L("Apply", "Zastosuj")}
        onCancel={() => setPrepKey(null)}
        onConfirm={({ blob }) => (prepKey ? applyPrep(prepKey, blob) : undefined)}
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
