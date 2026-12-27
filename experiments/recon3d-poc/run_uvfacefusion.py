#!/usr/bin/env python3
"""Thin, faithful wrapper around upstream grignarder/UVFaceFusion scripts.

Runs the real upstream `preprocess.py` and `infer.py` as separate subprocesses (so Pixel3DMM
and pyfacer free CUDA VRAM before VGGT-1B loads), records per-stage wall-clock timing and
peak VRAM telemetry when CUDA is available, and fails clearly on missing weights, contract
mismatches (.jpg vs .png bug in upstream infer.py:456), or 12 GB VRAM OOM errors.

Does NOT alter or degrade the original UVFaceFusion algorithm.
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import time
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Iterable, List, Optional, Tuple

EXPECTED_UPSTREAM_SCRIPTS = ("preprocess.py", "infer.py", "models.py")
EXPECTED_WEIGHTS = (
    "pretrained_weights/vggt_weights.pt",
    "pretrained_weights/fusion_net.pth",
)
EXPECTED_ASSETS = (
    "assets/canonical_mesh_flame.ply",
    "assets/canonical_mesh_flame_uvs.npy",
)
REQUIRED_PIXEL3DMM_ENV_VARS = (
    "PIXEL3DMM_CODE_BASE",
    "PIXEL3DMM_PREPROCESSED_DATA",
    "PIXEL3DMM_TRACKING_OUTPUT",
)
SUPPORTED_IMAGE_EXTS = (".png", ".jpg", ".jpeg", ".webp", ".bmp")


@dataclass
class PreflightReport:
    """Static validation result before invoking upstream UVFaceFusion."""

    ok: bool
    missing_scripts: List[str]
    missing_weights: List[str]
    missing_assets: List[str]
    view_issues: List[str]
    notes: List[str]
    missing_env_vars: List[str] = None  # type: ignore[assignment]
    weights_only_workaround_enabled: bool = True

    def __post_init__(self) -> None:
        if self.missing_env_vars is None:
            self.missing_env_vars = []


def build_stage_env(base_env: Optional[dict] = None, strict_weights_only: bool = False) -> dict:
    """Build subprocess environment with unbuffered logs and PyTorch >=2.6 checkpoint compat."""
    env = dict(os.environ if base_env is None else base_env)
    env["PYTHONUNBUFFERED"] = "1"
    if strict_weights_only:
        env.pop("TORCH_FORCE_NO_WEIGHTS_ONLY_LOAD", None)
    else:
        env["TORCH_FORCE_NO_WEIGHTS_ONLY_LOAD"] = "1"
    return env


@dataclass
class StageTelemetry:
    """Timing and VRAM telemetry captured for one stage."""

    stage: str
    command: List[str]
    exit_code: int
    duration_s: float
    peak_vram_mb: Optional[float]
    oom_detected: bool
    error_summary: Optional[str] = None


def check_views_png_contract(views_dir: Path, expected_count: int = 16) -> List[str]:
    """Validate that input views satisfy both preprocess.py and infer.py (.png hardcoded)."""
    issues: List[str] = []
    if not views_dir.is_dir():
        return [f"Views directory not found: {views_dir}"]
    files = sorted(p for p in views_dir.iterdir() if p.is_file() and p.suffix.lower() in SUPPORTED_IMAGE_EXTS)
    if not files:
        return [f"No image files found in {views_dir}"]
    if len(files) != expected_count:
        issues.append(f"Found {len(files)} images; UVFaceFusion expects {expected_count} views.")
    non_png = [p.name for p in files if p.suffix.lower() != ".png"]
    if non_png:
        issues.append(
            f"Non-PNG files detected ({non_png[:5]}). Upstream infer.py:456 hardcodes .png in mv_image/. "
            "Run prepare_views.py first to convert all views to 512x512 PNG."
        )
    return issues


def check_pixel3dmm_env_vars(env: Optional[dict] = None) -> List[str]:
    """Return missing PIXEL3DMM_* environment variable names."""
    source = os.environ if env is None else env
    return [name for name in REQUIRED_PIXEL3DMM_ENV_VARS if not source.get(name)]


def run_preflight(
    repo_dir: Path,
    views_dir: Optional[Path] = None,
    stage: str = "all",
    expected_views: int = 16,
    env: Optional[dict] = None,
    strict_weights_only: bool = False,
) -> PreflightReport:
    """Check upstream repository layout, required weights, assets, env vars, and view contract."""
    missing_scripts: List[str] = []
    missing_weights: List[str] = []
    missing_assets: List[str] = []
    view_issues: List[str] = []
    notes: List[str] = []
    missing_env_vars: List[str] = []
    workaround_enabled = not strict_weights_only

    if not repo_dir.is_dir():
        return PreflightReport(
            ok=False,
            missing_scripts=list(EXPECTED_UPSTREAM_SCRIPTS),
            missing_weights=list(EXPECTED_WEIGHTS),
            missing_assets=list(EXPECTED_ASSETS),
            view_issues=[],
            notes=[f"UVFaceFusion repo directory does not exist: {repo_dir}"],
            missing_env_vars=check_pixel3dmm_env_vars(env) if stage in ("preprocess", "all") else [],
            weights_only_workaround_enabled=workaround_enabled,
        )

    for rel in EXPECTED_UPSTREAM_SCRIPTS:
        if not (repo_dir / rel).is_file():
            missing_scripts.append(rel)

    if stage in ("infer", "all"):
        for rel in EXPECTED_WEIGHTS:
            if not (repo_dir / rel).is_file():
                missing_weights.append(rel)
        for rel in EXPECTED_ASSETS:
            if not (repo_dir / rel).is_file():
                missing_assets.append(rel)

    if stage in ("preprocess", "all"):
        if views_dir is None:
            view_issues.append("--views-dir is required for stage 'preprocess' or 'all'.")
        else:
            view_issues.extend(check_views_png_contract(views_dir, expected_count=expected_views))
        missing_env_vars = check_pixel3dmm_env_vars(env)
        if missing_env_vars:
            notes.append(
                f"Missing Pixel3DMM env vars ({', '.join(missing_env_vars)}). "
                "Set them before running preprocess.py (see Dockerfile / README.md)."
            )
        notes.append(
            "Pixel3DMM UV predictor checkpoint (uv.ckpt / env_paths.CKPT_UV_PRED) is checked at runtime inside "
            "preprocess.py; HF mirror: alexnasa/pixel3dmm (uv.ckpt). FLAME2023 assets are NOT required."
        )

    if workaround_enabled:
        notes.append(
            "PyTorch >=2.6 compatibility: TORCH_FORCE_NO_WEIGHTS_ONLY_LOAD=1 is enabled by default for subprocesses "
            "to prevent UnpicklingError (omegaconf.dictconfig.DictConfig) when loading Pixel3DMM uv.ckpt "
            "(pass --strict-weights-only to disable)."
        )
    else:
        notes.append(
            "WARNING: --strict-weights-only is active; PyTorch >=2.6 will fail loading uv.ckpt with UnpicklingError "
            "unless allowlisted or running PyTorch <2.6."
        )

    if stage in ("infer", "all"):
        notes.append(
            "VRAM warning: infer.py runs VGGT-1B aggregator on (1, 16, 3, 518, 518) in a single pass. "
            "Measured on RTX 3060 12 GB (WSL2 Docker): fills 12056/12288 MiB and hangs (>10 min) in WDDM "
            "shared-memory thrashing (Kaggle T4 14.56 GB peak VRAM: 12190.97 MB). Use a 16-24 GB GPU for the baseline run."
        )

    ok = not (missing_scripts or missing_weights or missing_assets or view_issues)
    return PreflightReport(
        ok=ok,
        missing_scripts=missing_scripts,
        missing_weights=missing_weights,
        missing_assets=missing_assets,
        view_issues=view_issues,
        notes=notes,
        missing_env_vars=missing_env_vars,
        weights_only_workaround_enabled=workaround_enabled,
    )


def detect_cuda_oom(output_text: str) -> bool:
    """Detect common PyTorch / CUDA out-of-memory signatures."""
    low = output_text.lower()
    return (
        "cuda out of memory" in low
        or "outofmemoryerror" in low
        or "cublas_status_alloc_failed" in low
        or "cudamalloc failed" in low
    )


def format_oom_guidance() -> str:
    """Return actionable, honest RTX 3060 12 GB VRAM guidance without degrading UVFaceFusion."""
    return (
        "CUDA Out-Of-Memory detected on this GPU. Upstream UVFaceFusion runs VGGT-1B aggregator over all 16 "
        "518x518 views in a single batch inside infer.py. Measured on RTX 3060 12 GB (WSL2 Docker): fills "
        "12056/12288 MiB and stalls in WDDM shared-memory thrashing (native Linux 12 GB fails fast with OOM). "
        "Recommended non-destructive steps:\n"
        "  1) Run `--stage preprocess` and `--stage infer` as separate invocations so Pixel3DMM/pyfacer free VRAM.\n"
        "  2) Run the unmodified 16-view baseline on a 16-24 GB GPU (Kaggle, paid Colab L4/A100, or cloud worker;\n"
        "     note that free Colab blocks the keyword 'FaceFusion').\n"
        "  3) Only after capturing the baseline, evaluate reduced-view/bf16/chunking variants separately."
    )


def build_stage_command(
    stage: str,
    repo_dir: Path,
    views_dir: Optional[Path],
    work_dir: Path,
    python_exe: str = sys.executable,
    measure_vram: bool = True,
) -> List[str]:
    """Construct the exact command invoking upstream preprocess.py or infer.py."""
    if stage == "preprocess":
        if views_dir is None:
            raise ValueError("--views-dir is required for stage 'preprocess'")
        script_args = [
            str(repo_dir / "preprocess.py"),
            "--image_folder",
            str(views_dir.resolve()),
            "--output_folder",
            str(work_dir.resolve()),
        ]
    elif stage == "infer":
        script_args = [
            str(repo_dir / "infer.py"),
            "--BASE_PATHS",
            str(work_dir.resolve()),
        ]
    else:
        raise ValueError(f"Unsupported stage: {stage}")

    if not measure_vram:
        return [python_exe, *script_args]

    # Thin Python harness that runs the upstream script unchanged and prints peak VRAM marker.
    harness = (
        "import json, runpy, sys\n"
        "script, *argv = sys.argv[1:]\n"
        "sys.argv = [script, *argv]\n"
        "peak_mb = None\n"
        "try:\n"
        "    import torch\n"
        "    if torch.cuda.is_available():\n"
        "        torch.cuda.reset_peak_memory_stats()\n"
        "except Exception:\n"
        "    torch = None\n"
        "try:\n"
        "    runpy.run_path(script, run_name='__main__')\n"
        "finally:\n"
        "    if torch is not None and torch.cuda.is_available():\n"
        "        peak_mb = round(torch.cuda.max_memory_allocated() / (1024 * 1024), 2)\n"
        "    print('__UVFF_PEAK_VRAM_MB__=' + json.dumps(peak_mb), flush=True)\n"
    )
    return [python_exe, "-c", harness, *script_args]


def extract_peak_vram_mb(stdout_text: str) -> Optional[float]:
    """Parse peak VRAM telemetry emitted by the thin harness."""
    marker = "__UVFF_PEAK_VRAM_MB__="
    for line in reversed(stdout_text.splitlines()):
        if line.startswith(marker):
            raw = line[len(marker) :].strip()
            try:
                value = json.loads(raw)
                return float(value) if value is not None else None
            except (ValueError, TypeError):
                return None
    return None


def execute_stage(
    stage: str,
    cmd: List[str],
    cwd: Path,
    stream_logs: bool = False,
    strict_weights_only: bool = False,
    env: Optional[dict] = None,
) -> StageTelemetry:
    """Execute one upstream stage subprocess and collect timing/VRAM telemetry."""
    child_env = build_stage_env(env, strict_weights_only=strict_weights_only)
    start = time.perf_counter()
    if stream_logs:
        collected_lines: List[str] = []
        with subprocess.Popen(
            cmd,
            cwd=str(cwd),
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            bufsize=1,
            env=child_env,
        ) as proc_p:
            assert proc_p.stdout is not None
            for line in proc_p.stdout:
                collected_lines.append(line)
                sys.stdout.write(line)
                sys.stdout.flush()
            exit_code = proc_p.wait()
        stdout_text = "".join(collected_lines)
        combined = stdout_text
    else:
        proc = subprocess.run(
            cmd,
            cwd=str(cwd),
            capture_output=True,
            text=True,
            env=child_env,
        )
        exit_code = proc.returncode
        stdout_text = proc.stdout or ""
        combined = stdout_text + "\n" + (proc.stderr or "")
    duration = round(time.perf_counter() - start, 3)
    oom = detect_cuda_oom(combined)
    peak_vram = extract_peak_vram_mb(stdout_text)
    err_summary = None
    if exit_code != 0:
        err_summary = format_oom_guidance() if oom else combined.strip()[-1000:]
    return StageTelemetry(
        stage=stage,
        command=cmd,
        exit_code=exit_code,
        duration_s=duration,
        peak_vram_mb=peak_vram,
        oom_detected=oom,
        error_summary=err_summary,
    )


def parse_args(argv: Optional[Iterable[str]] = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Thin wrapper for grignarder/UVFaceFusion with timing/VRAM telemetry."
    )
    parser.add_argument("--uvfacefusion-repo", type=Path, required=True, help="Path to cloned UVFaceFusion repo.")
    parser.add_argument("--views-dir", type=Path, default=None, help="Directory with 16 prepared 512x512 PNG views.")
    parser.add_argument("--work-dir", type=Path, required=True, help="Preprocessed output dir (receives result.ply).")
    parser.add_argument("--stage", choices=("preprocess", "infer", "all"), default="all")
    parser.add_argument("--expected-views", type=int, default=16)
    parser.add_argument("--python-exe", type=str, default=sys.executable)
    parser.add_argument("--dry-run", action="store_true", help="Validate repo/weights/contract without running GPU.")
    parser.add_argument(
        "--stream-logs",
        action="store_true",
        help="Stream subprocess stdout/stderr live with PYTHONUNBUFFERED=1.",
    )
    parser.add_argument(
        "--strict-weights-only",
        action="store_true",
        help="Disable default TORCH_FORCE_NO_WEIGHTS_ONLY_LOAD=1 PyTorch >=2.6 compatibility workaround.",
    )
    parser.add_argument("--telemetry-out", type=Path, default=None, help="Optional JSON telemetry output path.")
    return parser.parse_args(list(argv) if argv is not None else None)


def main(argv: Optional[Iterable[str]] = None) -> int:
    args = parse_args(argv)
    preflight = run_preflight(
        repo_dir=args.uvfacefusion_repo,
        views_dir=args.views_dir,
        stage=args.stage,
        expected_views=args.expected_views,
        strict_weights_only=args.strict_weights_only,
    )

    stages_to_run = ["preprocess", "infer"] if args.stage == "all" else [args.stage]
    payload = {
        "schema_version": 1,
        "repo_dir": str(args.uvfacefusion_repo),
        "work_dir": str(args.work_dir),
        "stage": args.stage,
        "dry_run": args.dry_run,
        "stream_logs": args.stream_logs,
        "torch_force_no_weights_only_load": not args.strict_weights_only,
        "preflight": asdict(preflight),
        "stages": [],
    }

    if not preflight.ok:
        print("Preflight FAILED:", file=sys.stderr)
        print(json.dumps(asdict(preflight), indent=2), file=sys.stderr)
        if args.telemetry_out:
            args.telemetry_out.parent.mkdir(parents=True, exist_ok=True)
            args.telemetry_out.write_text(json.dumps(payload, indent=2), encoding="utf-8")
        return 2

    if args.dry_run:
        print("Preflight PASSED (dry-run; no GPU execution performed).")
        for st in stages_to_run:
            cmd = build_stage_command(st, args.uvfacefusion_repo, args.views_dir, args.work_dir, args.python_exe)
            payload["stages"].append({"stage": st, "planned_command": cmd})
        if args.telemetry_out:
            args.telemetry_out.parent.mkdir(parents=True, exist_ok=True)
            args.telemetry_out.write_text(json.dumps(payload, indent=2), encoding="utf-8")
        return 0

    args.work_dir.mkdir(parents=True, exist_ok=True)
    for st in stages_to_run:
        cmd = build_stage_command(st, args.uvfacefusion_repo, args.views_dir, args.work_dir, args.python_exe)
        print(f"Running stage: {st} ...")
        tel = execute_stage(
            st,
            cmd,
            cwd=args.uvfacefusion_repo,
            stream_logs=args.stream_logs,
            strict_weights_only=args.strict_weights_only,
        )
        payload["stages"].append(asdict(tel))
        print(f"  exit={tel.exit_code}, duration={tel.duration_s:.2f}s, peak_vram_mb={tel.peak_vram_mb}")
        if tel.exit_code != 0:
            if tel.error_summary:
                print(tel.error_summary, file=sys.stderr)
            if args.telemetry_out:
                args.telemetry_out.parent.mkdir(parents=True, exist_ok=True)
                args.telemetry_out.write_text(json.dumps(payload, indent=2), encoding="utf-8")
            return tel.exit_code

    result_ply = args.work_dir / "result.ply"
    payload["result_ply"] = str(result_ply)
    payload["result_ply_exists"] = result_ply.is_file()
    if args.telemetry_out:
        args.telemetry_out.parent.mkdir(parents=True, exist_ok=True)
        args.telemetry_out.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
