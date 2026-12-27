"""Thin Modal.com serverless GPU wrapper for the portable FaceLab Recon3D Worker.

All business logic stays in `app.py` and `engine.py` so migrating to another cloud or swapping
the 3D engine for a commercial alternative requires zero changes to the frontend or API contract.

Quickstart (3 commands):
  1. `modal setup`
  2. `modal run services/recon3d-worker/modal_app.py::download_weights`
  3. `modal deploy services/recon3d-worker/modal_app.py`
"""

from __future__ import annotations

import os
from pathlib import Path

import modal

APP_NAME = "facelab-recon3d-worker"
WEIGHTS_VOLUME_NAME = "facelab-recon3d-weights"
WEIGHTS_DIR = Path("/weights")
UVFF_REPO_DIR = Path("/workspace/UVFaceFusion")
PIXEL3DMM_REPO_DIR = Path("/workspace/pixel3dmm")
SERVICE_DIR = Path(__file__).resolve().parent
BAKER_SCRIPT_SRC = SERVICE_DIR.parents[1] / "experiments" / "recon3d-poc" / "bake_vertex_colors.py"

app = modal.App(APP_NAME)
weights_volume = modal.Volume.from_name(WEIGHTS_VOLUME_NAME, create_if_missing=True)

image = (
    modal.Image.from_registry("pytorch/pytorch:2.5.1-cuda12.4-cudnn9-devel", add_python="3.11")
    .apt_install(
        "git",
        "wget",
        "build-essential",
        "ninja-build",
        "libgl1",
        "libglib2.0-0",
        "libgomp1",
        "libegl1",
        "libopengl0",
        "libglx0",
        "libusb-1.0-0",
        "libosmesa6",
        "libx11-6",
        "libxext6",
        "libxrender1",
        "libxrandr2",
        "libxinerama1",
        "libxcursor1",
        "libxi6",
    )
    .pip_install_from_requirements(str(SERVICE_DIR / "requirements.txt"))
    .run_commands(
        'pip install --no-cache-dir --no-build-isolation "git+https://github.com/NVlabs/nvdiffrast.git@v0.4.0"',
        f"git clone --depth 1 https://github.com/grignarder/UVFaceFusion.git {UVFF_REPO_DIR}",
        f"git clone --depth 1 https://github.com/tobias-kirschstein/pixel3dmm.git {PIXEL3DMM_REPO_DIR}",
        "mkdir -p /workspace/data/preprocessed /workspace/data/tracking /workspace/services/recon3d-worker /workspace/experiments/recon3d-poc",
    )
    .env(
        {
            "PYTHONUNBUFFERED": "1",
            "TORCH_FORCE_NO_WEIGHTS_ONLY_LOAD": "1",
            "PIXEL3DMM_CODE_BASE": str(PIXEL3DMM_REPO_DIR),
            "PIXEL3DMM_PREPROCESSED_DATA": "/workspace/data/preprocessed",
            "PIXEL3DMM_TRACKING_OUTPUT": "/workspace/data/tracking",
            "UVFACEFUSION_REPO_DIR": str(UVFF_REPO_DIR),
            "RECON3D_BAKER_SCRIPT": "/workspace/experiments/recon3d-poc/bake_vertex_colors.py",
            "UV_CKPT_PATH": str(WEIGHTS_DIR / "uv.ckpt"),
            "RECON3D_ENGINE": "uvfacefusion",
        }
    )
    .add_local_file(str(SERVICE_DIR / "__init__.py"), "/workspace/services/recon3d-worker/__init__.py")
    .add_local_file(str(SERVICE_DIR / "engine.py"), "/workspace/services/recon3d-worker/engine.py")
    .add_local_file(str(SERVICE_DIR / "app.py"), "/workspace/services/recon3d-worker/app.py")
    .add_local_file(str(BAKER_SCRIPT_SRC), "/workspace/experiments/recon3d-poc/bake_vertex_colors.py")
)


def _link_persistent_weights() -> None:
    """Expose persisted weights from `/weights` at the paths expected by upstream scripts."""
    target_dir = UVFF_REPO_DIR / "pretrained_weights"
    target_dir.mkdir(parents=True, exist_ok=True)
    for name in ("vggt_weights.pt", "fusion_net.pth"):
        src = WEIGHTS_DIR / name
        dst = target_dir / name
        if src.is_file() and not dst.exists():
            dst.symlink_to(src)
    # Mirror Pixel3DMM checkpoint path if expected inside pretrained_weights.
    uv_src = WEIGHTS_DIR / "uv.ckpt"
    uv_dst = PIXEL3DMM_REPO_DIR / "pretrained_weights" / "uv.ckpt"
    if uv_src.is_file():
        uv_dst.parent.mkdir(parents=True, exist_ok=True)
        if not uv_dst.exists():
            uv_dst.symlink_to(uv_src)


@app.function(
    image=image,
    volumes={str(WEIGHTS_DIR): weights_volume},
    timeout=1800,
)
def download_weights(force: bool = False) -> dict:
    """Download `uv.ckpt` (HF `alexnasa/pixel3dmm`), `vggt_weights.pt`, and `fusion_net.pth` into Modal Volume."""
    from huggingface_hub import hf_hub_download

    WEIGHTS_DIR.mkdir(parents=True, exist_ok=True)
    results = {}

    def ensure_hf(repo_id: str, filename: str, local_name: str) -> None:
        dst = WEIGHTS_DIR / local_name
        if dst.is_file() and not force:
            results[local_name] = f"cached ({dst.stat().st_size} bytes)"
            return
        downloaded = hf_hub_download(
            repo_id=repo_id,
            filename=filename,
            local_dir=str(WEIGHTS_DIR),
            local_dir_use_symlinks=False,
        )
        src_path = Path(downloaded)
        if src_path.resolve() != dst.resolve():
            src_path.replace(dst)
        results[local_name] = f"downloaded ({dst.stat().st_size} bytes)"

    ensure_hf("alexnasa/pixel3dmm", "uv.ckpt", "uv.ckpt")

    # Upstream UVFaceFusion weight mirrors (override via env if hosting your own private mirror).
    vggt_repo = os.environ.get("UVFF_VGGT_HF_REPO", "grignarder/UVFaceFusion")
    vggt_file = os.environ.get("UVFF_VGGT_HF_FILE", "vggt_weights.pt")
    fusion_repo = os.environ.get("UVFF_FUSION_HF_REPO", "grignarder/UVFaceFusion")
    fusion_file = os.environ.get("UVFF_FUSION_HF_FILE", "fusion_net.pth")

    for repo_id, filename, local_name in (
        (vggt_repo, vggt_file, "vggt_weights.pt"),
        (fusion_repo, fusion_file, "fusion_net.pth"),
    ):
        try:
            ensure_hf(repo_id, filename, local_name)
        except Exception as exc:
            results[local_name] = (
                f"MISSING ({exc}). Upload {local_name} manually with: "
                f"modal volume put {WEIGHTS_VOLUME_NAME} ./{local_name} /{local_name}"
            )

    weights_volume.commit()
    return results


@app.function(
    image=image,
    gpu="L4",
    max_containers=1,
    scaledown_window=60,
    timeout=600,
    volumes={str(WEIGHTS_DIR): weights_volume},
)
@modal.concurrent(max_inputs=16)
@modal.asgi_app()
def web_app():
    """Serve the portable FastAPI Recon3D worker on a single L4 GPU with strict spend protection."""
    import sys

    if "/workspace/services/recon3d-worker" not in sys.path:
        sys.path.insert(0, "/workspace/services/recon3d-worker")
    _link_persistent_weights()

    from app import create_app

    return create_app()
