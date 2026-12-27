"""Engine-agnostic adapter layer for 3D face reconstruction workers.

Decouples the HTTP server (`app.py`) and serverless host (`modal_app.py`) from the underlying
3D engine so R&D engines (e.g. UVFaceFusion, CC BY-NC / GPL) can be replaced cleanly with a
commercial engine via `RECON3D_ENGINE=pkg.module:ClassName` without changing the app or API.
"""

from __future__ import annotations

import importlib
import json
import os
import subprocess
import sys
import time
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Dict, List, Mapping, Optional, Sequence, Tuple

ProgressCallback = Callable[[str, float, str], None]
SubprocessRunner = Callable[[Sequence[str], Path, Mapping[str, str]], Tuple[int, str, str]]
CudaProbe = Callable[[], Tuple[bool, Optional[str]]]

PEAK_VRAM_MARKER = "__UVFF_PEAK_VRAM_MB__="


@dataclass
class EngineHealth:
    """Structured readiness report emitted by `GET /health`."""

    engine: str
    ready: bool
    gpu_available: bool
    gpu_name: Optional[str] = None
    weights_ready: bool = False
    details: Dict[str, Any] = field(default_factory=dict)


@dataclass
class ReconResult:
    """Normalized output returned by any `ReconEngine.run(...)` implementation."""

    mesh_path: Path
    format: str
    engine_name: str
    duration_ms: float
    peak_vram_mb: Optional[float] = None
    colored: bool = False
    color_mode: Optional[str] = None
    direct_coverage_pct: Optional[float] = None
    vertex_count: Optional[int] = None
    face_count: Optional[int] = None
    stages: List[Dict[str, Any]] = field(default_factory=list)
    warnings: List[str] = field(default_factory=list)


class ReconEngine(ABC):
    """Portable interface implemented by any 3D reconstruction backend."""

    @property
    @abstractmethod
    def name(self) -> str:
        """Stable engine identifier exposed in `/health` and `X-Recon-Engine`."""

    @abstractmethod
    def health(self) -> EngineHealth:
        """Report GPU availability, weights presence, and readiness."""

    @abstractmethod
    def run(
        self,
        views_dir: Path,
        work_dir: Path,
        progress_cb: Optional[ProgressCallback] = None,
    ) -> ReconResult:
        """Reconstruct a 3D mesh from canonical PNG views inside `views_dir`."""


def default_cuda_probe() -> Tuple[bool, Optional[str]]:
    """Probe CUDA availability safely without failing on CPU-only hosts."""
    try:
        import torch  # type: ignore

        if torch.cuda.is_available():
            return True, str(torch.cuda.get_device_name(0))
        return False, None
    except Exception:
        return False, None


def default_subprocess_runner(
    cmd: Sequence[str],
    cwd: Path,
    env: Mapping[str, str],
) -> Tuple[int, str, str]:
    """Run one engine stage in an isolated subprocess (releases CUDA VRAM on exit)."""
    proc = subprocess.run(
        list(cmd),
        cwd=str(cwd),
        env=dict(env),
        capture_output=True,
        text=True,
    )
    return proc.returncode, proc.stdout or "", proc.stderr or ""


def extract_peak_vram_mb(stdout_text: str) -> Optional[float]:
    """Parse `__UVFF_PEAK_VRAM_MB__=<float>` emitted by the VRAM harness."""
    for line in reversed(stdout_text.splitlines()):
        if line.startswith(PEAK_VRAM_MARKER):
            raw = line[len(PEAK_VRAM_MARKER) :].strip()
            try:
                value = json.loads(raw)
                return float(value) if value is not None else None
            except (TypeError, ValueError):
                return None
    return None


def build_uvff_stage_env(base_env: Optional[Mapping[str, str]] = None) -> Dict[str, str]:
    """Build subprocess environment with unbuffered logs and PyTorch >=2.6 checkpoint compat."""
    env = dict(os.environ if base_env is None else base_env)
    env["PYTHONUNBUFFERED"] = "1"
    env["TORCH_FORCE_NO_WEIGHTS_ONLY_LOAD"] = "1"
    return env


def build_uvff_harness_command(python_exe: str, script_path: Path, script_args: Sequence[str]) -> List[str]:
    """Wrap an upstream UVFaceFusion script so peak CUDA memory is measured without modifying it."""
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
        f"    print({PEAK_VRAM_MARKER!r} + json.dumps(peak_mb), flush=True)\n"
    )
    return [python_exe, "-c", harness, str(script_path), *script_args]


def _default_baker_script() -> Optional[Path]:
    candidate = Path(__file__).resolve().parents[2] / "experiments" / "recon3d-poc" / "bake_vertex_colors.py"
    return candidate if candidate.is_file() else None


class UVFaceFusionEngine(ReconEngine):
    """R&D adapter for `grignarder/UVFaceFusion` + multi-view vertex-color baking.

    Executes `preprocess.py` -> `infer.py` (separate subprocesses to free Pixel3DMM VRAM before
    VGGT-1B loads, with `TORCH_FORCE_NO_WEIGHTS_ONLY_LOAD=1` for PyTorch >=2.6) ->
    `bake_vertex_colors.py` (producing `result_colored.ply`, falling back cleanly to `result.ply`).
    """

    def __init__(
        self,
        repo_dir: Path,
        baker_script: Optional[Path] = None,
        python_exe: str = sys.executable,
        subprocess_runner: Optional[SubprocessRunner] = None,
        cuda_probe: Optional[CudaProbe] = None,
        base_env: Optional[Mapping[str, str]] = None,
    ) -> None:
        self.repo_dir = Path(repo_dir)
        self.baker_script = Path(baker_script) if baker_script is not None else _default_baker_script()
        self.python_exe = python_exe
        self._run_cmd = subprocess_runner or default_subprocess_runner
        self._cuda_probe = cuda_probe or default_cuda_probe
        self._base_env = dict(os.environ if base_env is None else base_env)

    @property
    def name(self) -> str:
        return "uvfacefusion"

    def _missing_weights(self) -> List[str]:
        required = (
            self.repo_dir / "pretrained_weights" / "vggt_weights.pt",
            self.repo_dir / "pretrained_weights" / "fusion_net.pth",
        )
        return [str(p.relative_to(self.repo_dir)) for p in required if not p.is_file()]

    def health(self) -> EngineHealth:
        gpu_available, gpu_name = self._cuda_probe()
        missing_weights = self._missing_weights()
        repo_ready = (self.repo_dir / "preprocess.py").is_file() and (self.repo_dir / "infer.py").is_file()
        weights_ready = len(missing_weights) == 0
        uv_ckpt = self._base_env.get("UV_CKPT_PATH")
        uv_ckpt_exists = bool(uv_ckpt and Path(uv_ckpt).is_file()) if uv_ckpt else None
        ready = repo_ready and weights_ready and (uv_ckpt_exists is not False)
        return EngineHealth(
            engine=self.name,
            ready=ready,
            gpu_available=gpu_available,
            gpu_name=gpu_name,
            weights_ready=weights_ready,
            details={
                "repo_ready": repo_ready,
                "missing_weights": missing_weights,
                "uv_ckpt_present": uv_ckpt_exists,
                "baker_available": bool(self.baker_script and self.baker_script.is_file()),
                "license_notice": "R&D only (UVFaceFusion/Pixel3DMM non-commercial licenses).",
            },
        )

    def run(
        self,
        views_dir: Path,
        work_dir: Path,
        progress_cb: Optional[ProgressCallback] = None,
    ) -> ReconResult:
        views_dir = Path(views_dir).resolve()
        work_dir = Path(work_dir).resolve()
        work_dir.mkdir(parents=True, exist_ok=True)
        stage_env = build_uvff_stage_env(self._base_env)
        total_start = time.perf_counter()
        stages: List[Dict[str, Any]] = []
        warnings: List[str] = []
        peak_vram_overall: Optional[float] = None

        def emit(stage: str, progress: float, message: str) -> None:
            if progress_cb is not None:
                progress_cb(stage, progress, message)

        # Stage 1: preprocess.py
        emit("preprocessing", 15.0, "Przygotowanie ujęć i śledzenie geometrii twarzy…")
        preprocess_cmd = build_uvff_harness_command(
            self.python_exe,
            self.repo_dir / "preprocess.py",
            ("--image_folder", str(views_dir), "--output_folder", str(work_dir)),
        )
        t0 = time.perf_counter()
        code, stdout, stderr = self._run_cmd(preprocess_cmd, self.repo_dir, stage_env)
        dur = round(time.perf_counter() - t0, 3)
        vram = extract_peak_vram_mb(stdout)
        if vram is not None:
            peak_vram_overall = max(peak_vram_overall or 0.0, vram)
        stages.append({"stage": "preprocessing", "exit_code": code, "duration_s": dur, "peak_vram_mb": vram})
        if code != 0:
            raise RuntimeError(f"preprocess.py failed (exit {code}): {(stderr or stdout).strip()[-800:]}")
        emit("preprocessing", 45.0, "Etap preprocess zakończony.")

        # Stage 2: infer.py
        emit("inferring", 50.0, "Rekonstrukcja siatki 3D twarzy (VGGT-1B + UVFaceFusion)…")
        infer_cmd = build_uvff_harness_command(
            self.python_exe,
            self.repo_dir / "infer.py",
            ("--BASE_PATHS", str(work_dir)),
        )
        t0 = time.perf_counter()
        code, stdout, stderr = self._run_cmd(infer_cmd, self.repo_dir, stage_env)
        dur = round(time.perf_counter() - t0, 3)
        vram = extract_peak_vram_mb(stdout)
        if vram is not None:
            peak_vram_overall = max(peak_vram_overall or 0.0, vram)
        stages.append({"stage": "inferring", "exit_code": code, "duration_s": dur, "peak_vram_mb": vram})
        if code != 0:
            raise RuntimeError(f"infer.py failed (exit {code}): {(stderr or stdout).strip()[-800:]}")

        raw_ply = work_dir / "result.ply"
        if not raw_ply.is_file():
            raise RuntimeError(f"infer.py exited 0 but did not produce {raw_ply}")
        emit("inferring", 80.0, "Siatka bazowa result.ply gotowa.")

        # Stage 3: bake_vertex_colors.py -> result_colored.ply (with clean fallback to result.ply)
        output_ply = raw_ply
        colored = False
        color_mode: Optional[str] = None
        direct_coverage_pct: Optional[float] = None
        vertex_count: Optional[int] = None
        face_count: Optional[int] = None

        if self.baker_script and self.baker_script.is_file():
            emit("coloring", 84.0, "Nakładanie kolorów z 16 widoków na siatkę 3D…")
            colored_ply = work_dir / "result_colored.ply"
            report_json = work_dir / "color_report.json"
            bake_cmd = [
                self.python_exe,
                str(self.baker_script),
                "--mesh",
                str(raw_ply),
                "--views-dir",
                str(views_dir),
                "--work-dir",
                str(work_dir),
                "--uvfacefusion-repo",
                str(self.repo_dir),
                "--output-ply",
                str(colored_ply),
                "--report-json",
                str(report_json),
            ]
            t0 = time.perf_counter()
            code, stdout, stderr = self._run_cmd(bake_cmd, work_dir, stage_env)
            dur = round(time.perf_counter() - t0, 3)
            stages.append({"stage": "coloring", "exit_code": code, "duration_s": dur, "peak_vram_mb": None})
            if code == 0 and colored_ply.is_file():
                output_ply = colored_ply
                colored = True
                if report_json.is_file():
                    try:
                        report = json.loads(report_json.read_text(encoding="utf-8"))
                        color_mode = report.get("mode_used")
                        direct_coverage_pct = report.get("direct_coverage_pct")
                        vertex_count = report.get("vertex_count")
                        face_count = report.get("face_count")
                    except (OSError, json.JSONDecodeError):
                        warnings.append("Could not parse color_report.json telemetry.")
                emit("coloring", 96.0, "Kolorowa siatka result_colored.ply gotowa.")
            else:
                warnings.append(
                    f"Vertex color baking failed (exit {code}); returning uncolored result.ply fallback."
                )
        else:
            warnings.append("bake_vertex_colors.py not found; returning uncolored result.ply.")

        total_ms = round((time.perf_counter() - total_start) * 1000.0, 1)
        return ReconResult(
            mesh_path=output_ply,
            format="ply",
            engine_name=self.name,
            duration_ms=total_ms,
            peak_vram_mb=peak_vram_overall,
            colored=colored,
            color_mode=color_mode,
            direct_coverage_pct=direct_coverage_pct,
            vertex_count=vertex_count,
            face_count=face_count,
            stages=stages,
            warnings=warnings,
        )


class MockReconEngine(ReconEngine):
    """Lightweight deterministic mock engine for CPU-only testing and API verification."""

    def __init__(self, name: str = "mock-recon", should_fail: Optional[str] = None) -> None:
        self._name = name
        self._should_fail = should_fail

    @property
    def name(self) -> str:
        return self._name

    def health(self) -> EngineHealth:
        return EngineHealth(
            engine=self._name,
            ready=self._should_fail is None,
            gpu_available=False,
            gpu_name=None,
            weights_ready=True,
            details={"mock": True},
        )

    def run(
        self,
        views_dir: Path,
        work_dir: Path,
        progress_cb: Optional[ProgressCallback] = None,
    ) -> ReconResult:
        if progress_cb:
            progress_cb("preprocessing", 25.0, "Mock preprocess…")
        if self._should_fail:
            raise RuntimeError(self._should_fail)
        if progress_cb:
            progress_cb("inferring", 65.0, "Mock 3D inference…")
        if progress_cb:
            progress_cb("coloring", 90.0, "Mock color baking…")

        work_dir.mkdir(parents=True, exist_ok=True)
        out = work_dir / "result_colored.ply"
        ply_text = "\n".join(
            [
                "ply",
                "format ascii 1.0",
                "element vertex 4",
                "property float x",
                "property float y",
                "property float z",
                "property uchar red",
                "property uchar green",
                "property uchar blue",
                "element face 2",
                "property list uchar int vertex_indices",
                "end_header",
                "-0.5 -0.6 0.0 230 185 160",
                "0.5 -0.6 0.0 230 185 160",
                "0.0 0.6 0.2 210 155 130",
                "0.0 0.0 -0.3 185 140 120",
                "3 0 1 2",
                "3 0 2 3",
                "",
            ]
        )
        out.write_text(ply_text, encoding="utf-8")
        return ReconResult(
            mesh_path=out,
            format="ply",
            engine_name=self._name,
            duration_ms=12.5,
            peak_vram_mb=0.0,
            colored=True,
            color_mode="mock",
            direct_coverage_pct=100.0,
            vertex_count=4,
            face_count=2,
            stages=[
                {"stage": "preprocessing", "exit_code": 0, "duration_s": 0.004, "peak_vram_mb": None},
                {"stage": "inferring", "exit_code": 0, "duration_s": 0.005, "peak_vram_mb": 0.0},
                {"stage": "coloring", "exit_code": 0, "duration_s": 0.003, "peak_vram_mb": None},
            ],
        )


def create_engine_from_env(env: Optional[Mapping[str, str]] = None) -> ReconEngine:
    """Instantiate the configured `ReconEngine` via `RECON3D_ENGINE`.

    Supported values:
    - `uvfacefusion` (default)
    - `mock`
    - `<module.path>:<ClassName>` for plugging in a future commercial engine cleanly.
    """
    source = os.environ if env is None else env
    spec = (source.get("RECON3D_ENGINE") or "uvfacefusion").strip()
    if spec == "mock":
        return MockReconEngine()
    if spec == "uvfacefusion":
        repo_dir = Path(source.get("UVFACEFUSION_REPO_DIR", "/workspace/UVFaceFusion"))
        baker_env = source.get("RECON3D_BAKER_SCRIPT")
        baker = Path(baker_env) if baker_env else None
        return UVFaceFusionEngine(repo_dir=repo_dir, baker_script=baker, base_env=source)
    if ":" in spec:
        module_name, cls_name = spec.split(":", 1)
        module = importlib.import_module(module_name)
        cls = getattr(module, cls_name)
        instance = cls()
        if not isinstance(instance, ReconEngine):
            raise TypeError(f"{spec} must return a ReconEngine subclass instance.")
        return instance
    raise ValueError(f"Unsupported RECON3D_ENGINE value: {spec!r}")
