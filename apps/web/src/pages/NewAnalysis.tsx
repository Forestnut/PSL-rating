import { Page } from "@/components/layout/Page";
import * as React from "react";
import { useNavigate } from "react-router";
import { Camera, Check, Crop, ImagePlus, Loader2, Trash2, Upload } from "lucide-react";
import { useAnalysisStore, useProfiles } from "@/store/analysis";
import { useSettingsStore } from "@/store/settings";
import { decodeBlobImage, decodeFile, pixelStats, prepareStorageBlob, type DecodedImage } from "@/lib/image";
import { detectLandmarks } from "@/lib/detection";
import { classifyFaceCheck, classifyFaceCheckError } from "@/lib/photoCheck";
import { GuidedCamera } from "@/components/analysis/GuidedCamera";
import { PhotoPrep, type FaceStatus } from "@/components/analysis/PhotoPrep";
import { SexChoice } from "@/components/analysis/SexChoice";
import { putImage } from "@/lib/persistence";
import { primeImageUrl } from "@/lib/imageCache";
import { assignRole, composeQuality, suggestView } from "@facelab/domain/analysis/quality";
import type { ImageRole, ImageQualityReport } from "@facelab/domain/analysis/types";
import type { ViewType } from "@facelab/domain/landmarks/types";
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
  quality: ImageQualityReport;
  /** Result of the face check; a profile photo is not checked (the detector looks at faces from the front). */
  face: FaceStatus | "skipped";
  faceWarnings: string[];
}

const ROLE_OPTIONS = [
  { value: "front" as const, label: "Front" },
  { value: "threeQuarter" as const, label: "Three-quarter" },
  { value: "side" as const, label: "Side" },
];

export default function NewAnalysisPage() {
  const navigate = useNavigate();
  const createAnalysis = useAnalysisStore((s) => s.createAnalysis);
  const patch = useAnalysisStore((s) => s.patch);
  const save = useAnalysisStore((s) => s.save);
  const profiles = useProfiles();
  const settings = useSettingsStore((s) => s.settings);
  const updateSettings = useSettingsStore((s) => s.update);

  const [staged, setStaged] = React.useState<Staged[]>([]);
  const [dragging, setDragging] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [progress, setProgress] = React.useState<string>("");
  const [name, setName] = React.useState("");
  const [profileId, setProfileId] = React.useState(settings.analysis.defaultProfileId);
  // Never taken from an earlier choice without the person pressing it: the last choice is only a hint.
  const [targetSex, setTargetSex] = React.useState<"male" | "female" | null>(null);
  const [sexSkipped, setSexSkipped] = React.useState(false);
  const [prepKey, setPrepKey] = React.useState<string | null>(null);
  const [cameraOpen, setCameraOpen] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const checkedRef = React.useRef(new Set<string>());

  React.useEffect(() => {
    setProfileId(settings.analysis.defaultProfileId);
  }, [settings.analysis.defaultProfileId]);

  // Face check for each staged photograph, one at a time (the detector is serialised anyway).
  React.useEffect(() => {
    const next = staged.find((entry) => entry.face === "checking" && !checkedRef.current.has(entry.key));
    if (!next) return;
    checkedRef.current.add(next.key);
    const setFace = (face: FaceStatus | "skipped", faceWarnings: string[] = []) =>
      setStaged((current) =>
        current.map((entry) => (entry.key === next.key ? { ...entry, face, faceWarnings } : entry)),
      );
    detectLandmarks(next.decoded.bitmap, "front", {
      modelUrls: settings.detection.modelUrls.length ? settings.detection.modelUrls : undefined,
      delegate: settings.detection.delegate,
    })
      .then((result) => {
        const check = classifyFaceCheck(result);
        setFace(check.status, check.warnings);
      })
      .catch((error: unknown) => setFace(classifyFaceCheckError(error)));
  }, [staged, settings.detection.modelUrls, settings.detection.delegate]);

  const addFiles = async (files: FileList | File[], preferredRole?: ImageRole) => {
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
        // already handed out to the files before it.
        setStaged((current) => {
          const usedRoles = current.map((entry) => entry.role);
          const role =
            preferredRole && !usedRoles.includes(preferredRole) ? preferredRole : assignRole(usedRoles, suggested);
          return [
            ...current,
            {
              key: uid("staged"),
              decoded,
              role,
              quality,
              face: role === "side" ? "skipped" : "checking",
              faceWarnings: [],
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

  const removeStaged = (key: string) => {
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
        // A role change from or to profile changes whether a front face check makes sense.
        const face: Staged["face"] = role === "side" ? "skipped" : s.face === "skipped" ? "checking" : s.face;
        if (face === "checking") checkedRef.current.delete(key);
        return { ...s, role, face, faceWarnings: role === "side" ? [] : s.faceWarnings };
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
        s.key === key
          ? { ...s, decoded, quality, face: s.role === "side" ? "skipped" : "checking", faceWarnings: [] }
          : s,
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
    setBusy(true);
    try {
      setProgress("Creating analysis…");
      const analysisId = await createAnalysis({
        name: name.trim() || `Analysis ${new Date().toLocaleDateString()}`,
        profileId,
      });

      for (const entry of staged) {
        setProgress(`Storing ${entry.decoded.fileName ?? "image"}…`);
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
        primeImageUrl(blobId, entry.decoded.objectUrl);
        patch((draft) => {
          draft.images.push({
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
            quality: entry.quality,
            note: undefined,
          });
          draft.settings.targetSex = targetSex;
          draft.settings.referenceSex = targetSex;
          draft.landmarkSets[entry.role] = draft.landmarkSets[entry.role] ?? {
            view: entry.role as ViewType,
            points: {},
            customDefs: [],
          };
        });
      }
      setProgress("Saving…");
      await save();
      updateSettings((draft) => {
        draft.analysis.defaultProfileId = profileId;
        draft.analysis.targetSex = targetSex;
        draft.analysis.referenceSex = targetSex;
      });
      toast.success("Analysis created", "Run landmark detection in the editor, or place points manually.");
      // A profile photograph alone has nothing to detect: the editor opens on it and starts placing points.
      const profileOnly = staged.length > 0 && staged.every((entry) => entry.role === "side");
      navigate(
        profileOnly
          ? `/analysis/${analysisId}/editor?view=side&guide=1`
          : `/analysis/${analysisId}/editor${settings.analysis.autoDetectOnUpload ? "?autodetect=1" : ""}`,
      );
    } catch (error) {
      toast.error("Could not create the analysis", error instanceof Error ? error.message : undefined);
      setBusy(false);
      setProgress("");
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
                        {entry.face === "found" && <Badge tone="good">face found</Badge>}
                        {entry.face === "multiple" && <Badge tone="warn">more than one face</Badge>}
                        {entry.face === "none" && (
                          <Badge tone="warn" title="You can still place the points by hand in the editor.">
                            no face found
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
        onCapture={(file, mode) => addFiles([file], mode)}
      />
    </Page>
  );
}
