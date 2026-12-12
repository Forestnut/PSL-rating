import * as React from "react";
import { RotateCcw, RotateCw, ScanFace } from "lucide-react";
import { Modal } from "@/components/ui/Overlay";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Indicators";
import { Slider, SegmentedControl } from "@/components/ui/Controls";
import { SexChoice, type Sex } from "@/components/analysis/SexChoice";
import {
  ASPECT_VALUES,
  MAX_STRAIGHTEN_DEG,
  clampRect,
  dragRect,
  faceCrop,
  fullRect,
  inscribedBounds,
  normaliseTurns,
  orientedSize,
  pointsBox,
  type AspectChoice,
  type Handle,
  type Rect,
} from "@/lib/crop";
import { canvasToBlob, renderEdited, type DecodedImage } from "@/lib/image";
import { DETECTION_MAX_EDGE, detectLandmarks } from "@/lib/detection";
import { classifyFaceCheck, classifyFaceCheckError, faceCheckBlocksConfirm, type FaceStatus } from "@/lib/photoCheck";
import { useSettingsStore } from "@/store/settings";

export type { FaceStatus };

const PREVIEW_EDGE = 900;
const HANDLES: { handle: Handle; className: string; cursor: string }[] = [
  { handle: "nw", className: "-left-2 -top-2", cursor: "nwse-resize" },
  { handle: "n", className: "left-1/2 -top-2 -translate-x-1/2", cursor: "ns-resize" },
  { handle: "ne", className: "-right-2 -top-2", cursor: "nesw-resize" },
  { handle: "e", className: "-right-2 top-1/2 -translate-y-1/2", cursor: "ew-resize" },
  { handle: "se", className: "-bottom-2 -right-2", cursor: "nwse-resize" },
  { handle: "s", className: "left-1/2 -bottom-2 -translate-x-1/2", cursor: "ns-resize" },
  { handle: "sw", className: "-bottom-2 -left-2", cursor: "nesw-resize" },
  { handle: "w", className: "-left-2 top-1/2 -translate-y-1/2", cursor: "ew-resize" },
];

const ASPECT_OPTIONS = [
  { value: "4:5" as const, label: "4:5" },
  { value: "1:1" as const, label: "1:1" },
  { value: "free" as const, label: "Free" },
];

const STATUS_BADGE: Record<FaceStatus, { tone: "neutral" | "good" | "bad" | "warn"; text: string }> = {
  checking: { tone: "neutral", text: "Looking for a face…" },
  found: { tone: "good", text: "Face found" },
  multiple: { tone: "warn", text: "More than one face" },
  none: { tone: "bad", text: "No face found" },
  unavailable: { tone: "warn", text: "Face check unavailable" },
};

/**
 * Crop, turn and straighten a photograph before it is used, with a face check and, where the caller
 * needs it, the person's sex. Everything runs in the browser; the result is a new JPEG blob.
 */
export function PhotoPrep({
  open,
  image,
  title = "Prepare photo",
  confirmLabel = "Use photo",
  requireFace = false,
  sex,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  image: DecodedImage | null;
  title?: string;
  confirmLabel?: string;
  /** Block confirming when no face was found (still allowed when the check itself is unavailable). */
  requireFace?: boolean;
  /** Shows the sex question inside the dialog; `required` blocks confirming until it is answered. */
  sex?: { value: Sex | null; onChange: (value: Sex) => void; required?: boolean; suggested?: Sex | null };
  onCancel: () => void;
  onConfirm: (result: { blob: Blob; width: number; height: number; faceFound: boolean }) => void | Promise<void>;
}) {
  const detection = useSettingsStore((s) => s.settings.detection);
  const [quarter, setQuarter] = React.useState(0);
  const [angle, setAngle] = React.useState(0);
  const [aspectChoice, setAspectChoice] = React.useState<AspectChoice>("4:5");
  const [crop, setCrop] = React.useState<Rect | null>(null);
  const [status, setStatus] = React.useState<FaceStatus>("checking");
  const [warnings, setWarnings] = React.useState<string[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [resetKey, setResetKey] = React.useState(0);
  const [preview, setPreview] = React.useState<{ url: string; scale: number } | null>(null);
  const [editVersion, setEditVersion] = React.useState(0);
  const stageRef = React.useRef<HTMLDivElement | null>(null);
  const dragRef = React.useRef<{ handle: Handle; startX: number; startY: number; rect: Rect } | null>(null);
  const runRef = React.useRef(0);

  const aspect = ASPECT_VALUES[aspectChoice];
  const bitmap = image?.bitmap ?? null;
  const oriented = bitmap ? orientedSize(bitmap.width, bitmap.height, quarter) : null;
  const orientedWidth = oriented?.width;
  const orientedHeight = oriented?.height;
  const bounds = React.useMemo<Rect | null>(
    () => (orientedWidth && orientedHeight ? inscribedBounds(orientedWidth, orientedHeight, angle) : null),
    [orientedWidth, orientedHeight, angle],
  );

  const detectConfig = React.useMemo(
    () => ({
      modelUrls: detection.modelUrls.length ? detection.modelUrls : undefined,
      delegate: detection.delegate,
    }),
    [detection.modelUrls, detection.delegate],
  );

  // A fresh photograph starts from nothing.
  React.useEffect(() => {
    if (!open) return;
    setQuarter(0);
    setAngle(0);
    setAspectChoice("4:5");
    setCrop(null);
    setStatus("checking");
    setWarnings([]);
    setEditVersion(0);
    setResetKey((k) => k + 1);
  }, [open, image]);

  // The preview image: the turned and straightened photograph, with nothing cropped away.
  React.useEffect(() => {
    if (!open || !bitmap) return;
    let revoked = false;
    let url: string | null = null;
    const canvas = renderEdited(bitmap, { quarterTurns: quarter, angleDeg: angle, crop: null }, PREVIEW_EDGE);
    void canvasToBlob(canvas, "image/jpeg", 0.85).then((blob) => {
      if (revoked) return;
      url = URL.createObjectURL(blob);
      setPreview({ url, scale: canvas.width / (orientedSize(bitmap.width, bitmap.height, quarter).width || 1) });
    });
    return () => {
      revoked = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [open, bitmap, quarter, angle]);

  // Face check on the turned photograph: frames the face on open and after each 90° turn.
  React.useEffect(() => {
    if (!open || !bitmap) return;
    const run = ++runRef.current;
    setStatus("checking");
    setWarnings([]);
    const full = orientedSize(bitmap.width, bitmap.height, quarter);
    const fallback = fullRect({ x: 0, y: 0, ...full }, aspect);
    setCrop(fallback);
    const canvas = renderEdited(bitmap, { quarterTurns: quarter, angleDeg: 0, crop: null }, DETECTION_MAX_EDGE);
    const scale = canvas.width / full.width;
    detectLandmarks(canvas, "front", detectConfig)
      .then((result) => {
        if (run !== runRef.current) return;
        const check = classifyFaceCheck(result);
        const box = pointsBox(Object.values(result.points));
        setStatus(check.status);
        setWarnings(check.warnings);
        if (box) {
          const face = { x: box.x / scale, y: box.y / scale, width: box.width / scale, height: box.height / scale };
          setCrop(faceCrop(face, inscribedBounds(full.width, full.height, 0), aspect));
          if (check.status === "multiple") setEditVersion((v) => v + 1);
        }
      })
      .catch((error: unknown) => {
        if (run !== runRef.current) return;
        setStatus(classifyFaceCheckError(error));
        setWarnings([]);
      });
    // The aspect only matters for the first framing; later changes re-shape the crop directly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, bitmap, quarter, resetKey, detectConfig]);

  // After the user moves the crop or straightens, check again on what will actually be used.
  React.useEffect(() => {
    if (!open || !bitmap || editVersion === 0 || !crop) return;
    const run = ++runRef.current;
    const timer = window.setTimeout(() => {
      setStatus("checking");
      const canvas = renderEdited(bitmap, { quarterTurns: quarter, angleDeg: angle, crop }, DETECTION_MAX_EDGE);
      detectLandmarks(canvas, "front", detectConfig)
        .then((result) => {
          if (run !== runRef.current) return;
          const check = classifyFaceCheck(result);
          setStatus(check.status);
          setWarnings(check.warnings);
        })
        .catch((error: unknown) => {
          if (run !== runRef.current) return;
          setStatus(classifyFaceCheckError(error));
          setWarnings([]);
        });
    }, 700);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editVersion]);

  const touch = () => setEditVersion((v) => v + 1);

  const setAspect = (next: AspectChoice) => {
    setAspectChoice(next);
    if (bounds && crop) setCrop(clampRect(crop, bounds, ASPECT_VALUES[next]));
    touch();
  };

  const changeAngle = (next: number) => {
    setAngle(next);
    if (oriented && crop) setCrop(clampRect(crop, inscribedBounds(oriented.width, oriented.height, next), aspect));
    touch();
  };

  const turn = (direction: 1 | -1) => setQuarter((q) => normaliseTurns(q + direction));

  const reset = () => {
    setQuarter(0);
    setAngle(0);
    setAspectChoice("4:5");
    setResetKey((k) => k + 1);
  };

  const onPointerDown = (handle: Handle) => (event: React.PointerEvent) => {
    if (!crop) return;
    event.preventDefault();
    event.stopPropagation();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    dragRef.current = { handle, startX: event.clientX, startY: event.clientY, rect: crop };
  };
  const onPointerMove = (event: React.PointerEvent) => {
    const drag = dragRef.current;
    const stage = stageRef.current;
    if (!drag || !stage || !oriented || !bounds) return;
    const pixelsPerCss = oriented.width / stage.getBoundingClientRect().width;
    setCrop(
      dragRect(
        drag.rect,
        drag.handle,
        (event.clientX - drag.startX) * pixelsPerCss,
        (event.clientY - drag.startY) * pixelsPerCss,
        bounds,
        aspect,
      ),
    );
  };
  const onPointerUp = () => {
    if (!dragRef.current) return;
    dragRef.current = null;
    touch();
  };
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (!crop || !bounds || !oriented) return;
    const step = Math.round(oriented.width / (event.shiftKey ? 25 : 100));
    const delta: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const move = delta[event.key];
    if (!move) return;
    event.preventDefault();
    setCrop(dragRect(crop, "move", move[0], move[1], bounds, aspect));
    touch();
  };

  const sexMissing = Boolean(sex?.required && sex.value === null);
  const faceBlocks = faceCheckBlocksConfirm(status, requireFace);
  const canConfirm = Boolean(image && crop && !busy && status !== "checking" && !sexMissing && !faceBlocks);

  const confirm = async () => {
    if (!bitmap || !crop) return;
    setBusy(true);
    try {
      const canvas = renderEdited(bitmap, { quarterTurns: quarter, angleDeg: angle, crop });
      const blob = await canvasToBlob(canvas, "image/jpeg", 0.92);
      await onConfirm({
        blob,
        width: canvas.width,
        height: canvas.height,
        faceFound: status === "found" || status === "multiple",
      });
    } finally {
      setBusy(false);
    }
  };

  const badge = STATUS_BADGE[status];
  const pct = (value: number, total: number) => `${(value / total) * 100}%`;

  return (
    <Modal
      open={open}
      onClose={onCancel}
      size="xl"
      title={title}
      description="Crop, turn and straighten. The face check runs on this device."
      footer={
        <>
          <Button variant="ghost" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void confirm()} disabled={!canConfirm} loading={busy}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      {image && oriented && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-[1.4fr_1fr]">
          <div className="flex items-start justify-center rounded-xl bg-black/5 p-2">
            <div
              ref={stageRef}
              className="relative max-h-[60vh] w-full select-none overflow-hidden rounded-lg bg-[repeating-conic-gradient(rgba(128,128,128,.18)_0_25%,transparent_0_50%)] bg-[length:16px_16px]"
              style={{ aspectRatio: `${oriented.width} / ${oriented.height}`, touchAction: "none" }}
              data-testid="photo-prep-stage"
            >
              {preview && (
                <img
                  src={preview.url}
                  alt="Photo preview"
                  className="absolute inset-0 h-full w-full"
                  draggable={false}
                />
              )}
              {crop && (
                <>
                  {/* Darkened outside of the crop, built from four bars so the crop stays clear. */}
                  <div
                    className="pointer-events-none absolute inset-x-0 top-0 bg-black/55"
                    style={{ height: pct(crop.y, oriented.height) }}
                  />
                  <div
                    className="pointer-events-none absolute inset-x-0 bottom-0 bg-black/55"
                    style={{ height: pct(oriented.height - crop.y - crop.height, oriented.height) }}
                  />
                  <div
                    className="pointer-events-none absolute left-0 bg-black/55"
                    style={{
                      top: pct(crop.y, oriented.height),
                      height: pct(crop.height, oriented.height),
                      width: pct(crop.x, oriented.width),
                    }}
                  />
                  <div
                    className="pointer-events-none absolute right-0 bg-black/55"
                    style={{
                      top: pct(crop.y, oriented.height),
                      height: pct(crop.height, oriented.height),
                      width: pct(oriented.width - crop.x - crop.width, oriented.width),
                    }}
                  />
                  <div
                    role="group"
                    tabIndex={0}
                    aria-label="Crop area. Use the arrow keys to move it."
                    data-testid="photo-prep-crop"
                    onPointerDown={onPointerDown("move")}
                    onPointerMove={onPointerMove}
                    onPointerUp={onPointerUp}
                    onPointerCancel={onPointerUp}
                    onKeyDown={onKeyDown}
                    className="absolute cursor-move border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,.4)] focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    style={{
                      left: pct(crop.x, oriented.width),
                      top: pct(crop.y, oriented.height),
                      width: pct(crop.width, oriented.width),
                      height: pct(crop.height, oriented.height),
                    }}
                  >
                    {HANDLES.map(({ handle, className, cursor }) => (
                      <span
                        key={handle}
                        onPointerDown={onPointerDown(handle)}
                        onPointerMove={onPointerMove}
                        onPointerUp={onPointerUp}
                        onPointerCancel={onPointerUp}
                        className={`absolute h-5 w-5 rounded-full border-2 border-white bg-accent shadow ${className}`}
                        style={{ cursor }}
                        aria-hidden
                      />
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>

          <div className="space-y-4">
            <div className="flex items-center gap-2">
              <ScanFace className="h-4 w-4 text-muted" aria-hidden />
              <Badge tone={badge.tone}>{badge.text}</Badge>
            </div>
            {status === "none" && (
              <p className="text-[13px] leading-relaxed text-muted">
                {requireFace
                  ? "A clear, front-facing face is needed here. Try another photo, or turn and crop it."
                  : "You can still place the points by hand in the editor."}
              </p>
            )}
            {status === "multiple" && (
              <p className="text-[13px] leading-relaxed text-muted">
                {requireFace
                  ? "More than one face is visible. Crop so only one person is in the frame."
                  : "More than one face is visible — crop to a single face for the best result."}
              </p>
            )}
            {warnings.length > 0 && status !== "multiple" && (
              <ul className="space-y-1 text-xs leading-relaxed text-muted">
                {warnings.slice(0, 2).map((warning, index) => (
                  <li key={index}>{warning}</li>
                ))}
              </ul>
            )}

            <div className="space-y-1.5">
              <div className="text-sm font-medium text-ink">Shape</div>
              <SegmentedControl value={aspectChoice} options={ASPECT_OPTIONS} onChange={setAspect} size="sm" />
            </div>

            <div className="space-y-2">
              <div className="text-sm font-medium text-ink">Turn</div>
              <div className="flex gap-2">
                <Button size="sm" onClick={() => turn(-1)} leadingIcon={<RotateCcw className="h-4 w-4" />}>
                  Left
                </Button>
                <Button size="sm" onClick={() => turn(1)} leadingIcon={<RotateCw className="h-4 w-4" />}>
                  Right
                </Button>
              </div>
              <Slider
                label="Straighten"
                value={angle}
                min={-MAX_STRAIGHTEN_DEG}
                max={MAX_STRAIGHTEN_DEG}
                step={0.5}
                onChange={changeAngle}
                valueLabel={`${angle > 0 ? "+" : ""}${angle.toFixed(1)}°`}
              />
            </div>

            {sex && <SexChoice value={sex.value} suggested={sex.suggested} onChange={sex.onChange} />}

            <Button size="sm" variant="ghost" onClick={reset}>
              Reset
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
