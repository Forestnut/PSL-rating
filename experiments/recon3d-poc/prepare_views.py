#!/usr/bin/env python3
"""Prepare a 16-view PNG dataset matching the exact grignarder/UVFaceFusion input contract.

Contract verified directly against grignarder/UVFaceFusion (preprocess.py + infer.py):
  - Exactly 16 images (matching examples/example1/ and the online demo).
  - Center square crop, resized to 512x512 RGB.
  - Saved strictly as `.png` (00000.png .. 00015.png): upstream preprocess.py preserves the
    original extension in mv_image/, whereas infer.py:456 hardcodes `{image_name}.png`.
  - Sorted lexicographically so preprocess.py and infer.py pair image/uv/mask consistently.

Supports two input modes:
  1. `--images-dir <dir>`: validate and format an existing folder of 16 images.
  2. `--video <path>`: extract 16 frames from .mp4/.mov/.webm balancing sharpness,
     angular spread (when head-pose data/detector is available; uniform temporal fallback
     clearly noted in manifest.json), occlusion/expression stability flags, and
     near-duplicate rejection.

Core math/selection helpers use Python stdlib only so unit tests run without GPU, PyTorch,
OpenCV, or model weights.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import sys
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Callable, Iterable, List, Optional, Sequence, Tuple

OUTPUT_SIZE = 512
EXPECTED_VIEW_COUNT = 16
SUPPORTED_IMAGE_EXTS = (".png", ".jpg", ".jpeg", ".webp", ".bmp")
SUPPORTED_VIDEO_EXTS = (".mp4", ".mov", ".webm")


@dataclass(frozen=True)
class SquareCropBox:
    """Inclusive-exclusive crop region (x0, y0, x1, y1) inside an image."""

    x0: int
    y0: int
    x1: int
    y1: int

    @property
    def width(self) -> int:
        return self.x1 - self.x0

    @property
    def height(self) -> int:
        return self.y1 - self.y0


@dataclass(frozen=True)
class FrameCandidate:
    """Lightweight metadata for one candidate video frame."""

    index: int
    timestamp_s: float
    sharpness: float
    fingerprint: Tuple[float, ...]
    yaw_deg: Optional[float] = None
    pitch_deg: Optional[float] = None
    occlusion_score: Optional[float] = None  # 0.0 (clear) .. 1.0 (occluded)
    expression_instability: Optional[float] = None  # 0.0 (neutral) .. 1.0 (unstable)


@dataclass(frozen=True)
class SelectionResult:
    """Result of selecting target frames from a list of video candidates."""

    selected: List[FrameCandidate]
    rejected_duplicates: List[int]
    rejected_quality: List[int]
    pose_spread_used: bool
    warnings: List[str]


def compute_center_square_crop(width: int, height: int) -> SquareCropBox:
    """Mirror UVFaceFusion's center_crop_square(img) exactly."""
    if width <= 0 or height <= 0:
        raise ValueError(f"Invalid image dimensions: {width}x{height}")
    if height > width:
        y0 = (height - width) // 2
        return SquareCropBox(x0=0, y0=y0, x1=width, y1=y0 + width)
    x0 = (width - height) // 2
    return SquareCropBox(x0=x0, y0=0, x1=x0 + height, y1=height)


def mean_abs_diff(a: Sequence[float], b: Sequence[float]) -> float:
    """Normalized L1 distance between two equal-length grayscale fingerprints."""
    if len(a) != len(b) or not a:
        raise ValueError("Fingerprints must be non-empty and equal length")
    return sum(abs(x - y) for x, y in zip(a, b)) / len(a)


def is_near_duplicate(
    candidate_fp: Sequence[float],
    kept_fps: Sequence[Sequence[float]],
    threshold: float = 0.025,
) -> bool:
    """Return True if candidate_fp is closer than `threshold` (mean L1 on [0,1]) to any kept frame."""
    return any(mean_abs_diff(candidate_fp, fp) < threshold for fp in kept_fps)


def select_video_candidates(
    candidates: Sequence[FrameCandidate],
    target_count: int = EXPECTED_VIEW_COUNT,
    min_sharpness: float = 15.0,
    max_occlusion: float = 0.35,
    max_expression_instability: float = 0.45,
    dup_threshold: float = 0.025,
) -> SelectionResult:
    """Select `target_count` sharp, diverse, non-duplicate frames from video candidates.

    When candidates carry `yaw_deg` estimates, bins frames evenly across the observed yaw range
    so multi-view angles are represented uniformly. Otherwise falls back to uniform temporal
    binning and records `pose_spread_used=False` honestly.
    """
    if target_count <= 0:
        raise ValueError("target_count must be positive")
    if not candidates:
        return SelectionResult([], [], [], False, ["No candidate frames provided."])

    warnings: List[str] = []
    rejected_quality: List[int] = []
    eligible: List[FrameCandidate] = []

    for cand in candidates:
        bad_sharp = cand.sharpness < min_sharpness
        bad_occ = cand.occlusion_score is not None and cand.occlusion_score > max_occlusion
        bad_expr = cand.expression_instability is not None and cand.expression_instability > max_expression_instability
        if bad_sharp or bad_occ or bad_expr:
            rejected_quality.append(cand.index)
        else:
            eligible.append(cand)

    if len(eligible) < target_count:
        warnings.append(
            f"Only {len(eligible)}/{target_count} frames passed strict quality filters; "
            "relaxing pool to include remaining frames ordered by sharpness."
        )
        # Keep eligible first, then add best remaining quality-filtered candidates to avoid silently failing.
        fallback_pool = [c for c in candidates if c.index in set(rejected_quality)]
        fallback_pool.sort(key=lambda c: c.sharpness, reverse=True)
        eligible = list(eligible) + fallback_pool

    has_pose = all(c.yaw_deg is not None and math.isfinite(c.yaw_deg) for c in eligible)
    if has_pose:
        ordered = sorted(eligible, key=lambda c: (float(c.yaw_deg or 0.0), float(c.pitch_deg or 0.0), -c.sharpness))
        min_yaw = float(ordered[0].yaw_deg or 0.0)
        max_yaw = float(ordered[-1].yaw_deg or 0.0)
        span = max_yaw - min_yaw
        use_pose_bins = span > 5.0
    else:
        ordered = sorted(eligible, key=lambda c: c.timestamp_s)
        min_yaw = 0.0
        span = 0.0
        use_pose_bins = False

    if not use_pose_bins:
        warnings.append(
            "Head-pose spread unavailable or too narrow; using uniform temporal bins instead of yaw bins."
        )

    def bin_index(cand: FrameCandidate) -> int:
        if use_pose_bins:
            norm = (float(cand.yaw_deg or 0.0) - min_yaw) / span
        else:
            t0 = ordered[0].timestamp_s
            t1 = ordered[-1].timestamp_s
            norm = (cand.timestamp_s - t0) / (t1 - t0) if t1 > t0 else 0.0
        return max(0, min(target_count - 1, int(norm * target_count)))

    def quality_key(cand: FrameCandidate) -> float:
        occ_pen = (cand.occlusion_score or 0.0) * 50.0
        expr_pen = (cand.expression_instability or 0.0) * 30.0
        return cand.sharpness - occ_pen - expr_pen

    bins: List[List[FrameCandidate]] = [[] for _ in range(target_count)]
    for cand in ordered:
        bins[bin_index(cand)].append(cand)

    selected: List[FrameCandidate] = []
    kept_fps: List[Tuple[float, ...]] = []
    rejected_duplicates: List[int] = []
    selected_ids = set()

    # Pass 1: pick the sharpest non-duplicate frame in each bin.
    for bucket in bins:
        for cand in sorted(bucket, key=quality_key, reverse=True):
            if is_near_duplicate(cand.fingerprint, kept_fps, threshold=dup_threshold):
                rejected_duplicates.append(cand.index)
                continue
            selected.append(cand)
            kept_fps.append(cand.fingerprint)
            selected_ids.add(cand.index)
            break

    # Pass 2: fill any empty bins from the sharpest remaining non-duplicate candidates.
    if len(selected) < target_count:
        remaining = sorted(
            (c for c in ordered if c.index not in selected_ids),
            key=quality_key,
            reverse=True,
        )
        for cand in remaining:
            if len(selected) >= target_count:
                break
            if is_near_duplicate(cand.fingerprint, kept_fps, threshold=dup_threshold):
                if cand.index not in rejected_duplicates:
                    rejected_duplicates.append(cand.index)
                continue
            selected.append(cand)
            kept_fps.append(cand.fingerprint)
            selected_ids.add(cand.index)

    if len(selected) < target_count:
        warnings.append(
            f"Selected {len(selected)}/{target_count} unique frames (input clip may be too short or static)."
        )

    # Sort deterministically by yaw (when pose spread was used) or timestamp.
    if use_pose_bins:
        selected.sort(key=lambda c: (float(c.yaw_deg or 0.0), c.timestamp_s))
    else:
        selected.sort(key=lambda c: c.timestamp_s)

    return SelectionResult(
        selected=selected,
        rejected_duplicates=sorted(set(rejected_duplicates)),
        rejected_quality=sorted(set(rejected_quality)),
        pose_spread_used=use_pose_bins,
        warnings=warnings,
    )


def format_output_filename(index: int) -> str:
    """Emit zero-padded .png names compatible with both preprocess.py and infer.py."""
    return f"{index:05d}.png"


def list_input_images(images_dir: Path) -> List[Path]:
    """Return sorted image files inside `images_dir`."""
    if not images_dir.is_dir():
        raise FileNotFoundError(f"Image directory does not exist: {images_dir}")
    files = sorted(
        p for p in images_dir.iterdir() if p.is_file() and p.suffix.lower() in SUPPORTED_IMAGE_EXTS
    )
    return files


def validate_png_contract(output_dir: Path, expected_count: int = EXPECTED_VIEW_COUNT) -> Tuple[bool, List[str]]:
    """Verify output_dir strictly matches the UVFaceFusion preprocess.py + infer.py contract."""
    issues: List[str] = []
    if not output_dir.is_dir():
        return False, [f"Output directory does not exist: {output_dir}"]
    entries = sorted(p for p in output_dir.iterdir() if p.is_file() and p.suffix.lower() in SUPPORTED_IMAGE_EXTS)
    if len(entries) != expected_count:
        issues.append(f"Expected {expected_count} images, found {len(entries)}.")
    non_png = [p.name for p in entries if p.suffix.lower() != ".png"]
    if non_png:
        issues.append(
            f"Non-PNG files found ({non_png[:5]}). infer.py:456 hardcodes .png extensions in mv_image/."
        )
    return len(issues) == 0, issues


def build_manifest(
    mode: str,
    source: str,
    output_files: Sequence[str],
    expected_count: int,
    extra: Optional[dict] = None,
) -> dict:
    """Build reproducible manifest.json payload documenting view preparation."""
    payload = {
        "schema_version": 1,
        "contract": {
            "target_repo": "grignarder/UVFaceFusion",
            "expected_count": expected_count,
            "resolution": [OUTPUT_SIZE, OUTPUT_SIZE],
            "crop": "center_square",
            "color_order": "RGB",
            "file_extension": ".png",
            "note": "infer.py:456 hardcodes .png in mv_image/; all outputs are emitted as PNG.",
        },
        "mode": mode,
        "source": source,
        "count": len(output_files),
        "files": list(output_files),
        "complete": len(output_files) == expected_count,
    }
    if extra:
        payload.update(extra)
    return payload


def _require_cv2_and_numpy():
    try:
        import cv2  # type: ignore
        import numpy as np  # type: ignore
    except ImportError as exc:
        raise RuntimeError(
            "Image/video I/O requires `opencv-python` and `numpy`. "
            "Install them in your local CUDA environment: pip install opencv-python numpy"
        ) from exc
    return cv2, np


def _compute_fingerprint(gray_u8, cv2) -> Tuple[float, ...]:
    small = cv2.resize(gray_u8, (16, 16), interpolation=cv2.INTER_AREA)
    return tuple(float(v) / 255.0 for v in small.reshape(-1))


def _estimate_laplacian_sharpness(gray_u8, cv2) -> float:
    return float(cv2.Laplacian(gray_u8, cv2.CV_64F).var())


def _process_images_dir(
    images_dir: Path,
    output_dir: Path,
    expected_count: int,
) -> dict:
    cv2, _ = _require_cv2_and_numpy()
    files = list_input_images(images_dir)
    if len(files) != expected_count:
        raise ValueError(
            f"Expected {expected_count} images in {images_dir}, found {len(files)}. "
            "Provide the exact multi-view set or pass --expected-views to override for experiments."
        )

    output_dir.mkdir(parents=True, exist_ok=True)
    out_names: List[str] = []
    items_meta = []

    for idx, src_path in enumerate(files):
        img = cv2.imread(str(src_path), cv2.IMREAD_COLOR)
        if img is None:
            raise ValueError(f"Failed to read image: {src_path}")
        h, w = img.shape[:2]
        crop = compute_center_square_crop(w, h)
        cropped = img[crop.y0 : crop.y1, crop.x0 : crop.x1]
        resized = cv2.resize(cropped, (OUTPUT_SIZE, OUTPUT_SIZE), interpolation=cv2.INTER_LINEAR)
        gray = cv2.cvtColor(resized, cv2.COLOR_BGR2GRAY)
        sharpness = _estimate_laplacian_sharpness(gray, cv2)
        out_name = format_output_filename(idx)
        out_path = output_dir / out_name
        if not cv2.imwrite(str(out_path), resized):
            raise IOError(f"Failed to write output PNG: {out_path}")
        out_names.append(out_name)
        items_meta.append(
            {
                "output": out_name,
                "source": src_path.name,
                "source_size": [w, h],
                "crop_box": asdict(crop),
                "sharpness_laplacian_var": round(sharpness, 2),
                "converted_to_png": src_path.suffix.lower() != ".png",
            }
        )

    return build_manifest(
        mode="images",
        source=str(images_dir),
        output_files=out_names,
        expected_count=expected_count,
        extra={"items": items_meta},
    )


def _process_video(
    video_path: Path,
    output_dir: Path,
    expected_count: int,
    sample_fps: float,
    min_sharpness: float,
    dup_threshold: float,
    pose_estimator: Optional[Callable] = None,
) -> dict:
    cv2, _ = _require_cv2_and_numpy()
    if not video_path.is_file():
        raise FileNotFoundError(f"Video file does not exist: {video_path}")
    if video_path.suffix.lower() not in SUPPORTED_VIDEO_EXTS:
        raise ValueError(f"Unsupported video format {video_path.suffix}; expected {SUPPORTED_VIDEO_EXTS}")

    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        raise RuntimeError(f"Failed to open video: {video_path}")

    fps = float(cap.get(cv2.CAP_PROP_FPS) or 30.0)
    stride = max(1, int(round(fps / max(0.5, sample_fps))))
    candidates: List[FrameCandidate] = []
    cached_frames = {}

    frame_idx = 0
    try:
        while True:
            ok, frame = cap.read()
            if not ok:
                break
            if frame_idx % stride == 0:
                h, w = frame.shape[:2]
                crop = compute_center_square_crop(w, h)
                cropped = frame[crop.y0 : crop.y1, crop.x0 : crop.x1]
                resized = cv2.resize(cropped, (OUTPUT_SIZE, OUTPUT_SIZE), interpolation=cv2.INTER_LINEAR)
                gray = cv2.cvtColor(resized, cv2.COLOR_BGR2GRAY)
                sharp = _estimate_laplacian_sharpness(gray, cv2)
                fp = _compute_fingerprint(gray, cv2)
                yaw_deg = pitch_deg = occ = expr = None
                if pose_estimator is not None:
                    yaw_deg, pitch_deg, occ, expr = pose_estimator(resized)
                cand = FrameCandidate(
                    index=frame_idx,
                    timestamp_s=round(frame_idx / fps, 3),
                    sharpness=sharp,
                    fingerprint=fp,
                    yaw_deg=yaw_deg,
                    pitch_deg=pitch_deg,
                    occlusion_score=occ,
                    expression_instability=expr,
                )
                candidates.append(cand)
                cached_frames[frame_idx] = (resized, crop, [w, h])
            frame_idx += 1
    finally:
        cap.release()

    selection = select_video_candidates(
        candidates,
        target_count=expected_count,
        min_sharpness=min_sharpness,
        dup_threshold=dup_threshold,
    )

    output_dir.mkdir(parents=True, exist_ok=True)
    out_names: List[str] = []
    items_meta = []
    for idx, cand in enumerate(selection.selected):
        resized, crop, src_size = cached_frames[cand.index]
        out_name = format_output_filename(idx)
        out_path = output_dir / out_name
        if not cv2.imwrite(str(out_path), resized):
            raise IOError(f"Failed to write extracted PNG: {out_path}")
        out_names.append(out_name)
        items_meta.append(
            {
                "output": out_name,
                "frame_index": cand.index,
                "timestamp_s": cand.timestamp_s,
                "source_size": src_size,
                "crop_box": asdict(crop),
                "sharpness_laplacian_var": round(cand.sharpness, 2),
                "yaw_deg": cand.yaw_deg,
                "pitch_deg": cand.pitch_deg,
                "occlusion_score": cand.occlusion_score,
                "expression_instability": cand.expression_instability,
            }
        )

    return build_manifest(
        mode="video",
        source=str(video_path),
        output_files=out_names,
        expected_count=expected_count,
        extra={
            "video_fps": round(fps, 3),
            "sampled_candidates": len(candidates),
            "pose_spread_used": selection.pose_spread_used,
            "rejected_duplicate_frames": selection.rejected_duplicates,
            "rejected_quality_frames": selection.rejected_quality,
            "warnings": selection.warnings,
            "items": items_meta,
        },
    )


def parse_args(argv: Optional[Iterable[str]] = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Prepare 16 square 512x512 PNG views matching the grignarder/UVFaceFusion contract."
    )
    src = parser.add_mutually_exclusive_group(required=True)
    src.add_argument("--images-dir", type=Path, help="Folder containing 16 input images.")
    src.add_argument("--video", type=Path, help="Short video file (.mp4/.mov/.webm).")
    parser.add_argument("--output-dir", type=Path, required=True, help="Output directory for 00000.png..00015.png.")
    parser.add_argument(
        "--expected-views",
        type=int,
        default=EXPECTED_VIEW_COUNT,
        help="Target view count (default: 16, matching UVFaceFusion).",
    )
    parser.add_argument("--sample-fps", type=float, default=4.0, help="Frame sampling rate in video mode.")
    parser.add_argument("--min-sharpness", type=float, default=15.0, help="Minimum Laplacian variance for video mode.")
    parser.add_argument("--dup-threshold", type=float, default=0.025, help="Near-duplicate mean L1 threshold.")
    parser.add_argument(
        "--manifest-out",
        type=Path,
        default=None,
        help="Manifest JSON path (default: <output-dir>/manifest.json).",
    )
    return parser.parse_args(list(argv) if argv is not None else None)


def main(argv: Optional[Iterable[str]] = None) -> int:
    args = parse_args(argv)
    if args.images_dir is not None:
        manifest = _process_images_dir(args.images_dir, args.output_dir, args.expected_views)
    else:
        manifest = _process_video(
            args.video,
            args.output_dir,
            args.expected_views,
            args.sample_fps,
            args.min_sharpness,
            args.dup_threshold,
        )

    manifest_path = args.manifest_out or (args.output_dir / "manifest.json")
    manifest_path.parent.mkdir(parents=True, exist_ok=True)
    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(f"Prepared {manifest['count']}/{args.expected_views} PNG views -> {args.output_dir}")
    print(f"Manifest written -> {manifest_path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
