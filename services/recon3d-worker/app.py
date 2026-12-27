"""Portable FastAPI server implementing the FaceLab Recon3DProvider async HTTP contract.

Runs identically on Modal (`modal_app.py`), Docker GPU VMs, RunPod, GCP, or local workstations
with zero cloud-vendor imports.
"""

from __future__ import annotations

import hmac
import io
import os
import re
import shutil
import threading
import time
import uuid
import zipfile
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Deque, Dict, List, Optional, Tuple

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from starlette.datastructures import UploadFile

try:
    from .engine import ReconEngine, ReconResult, create_engine_from_env
except ImportError:
    from engine import ReconEngine, ReconResult, create_engine_from_env

PNG_MAGIC = b"\x89PNG\r\n\x1a\n"
SUPPORTED_UPLOAD_IMAGE_EXTS = (".png",)
ALLOWED_ORIGINS_DEFAULT = (
    "https://facelab.vercel.app",
    "http://localhost:5173",
    "http://localhost:4173",
    "http://127.0.0.1:5173",
)
ALLOWED_ORIGIN_REGEX_DEFAULT = (
    r"^https://facelab-[a-z0-9-]+-forestnut-projects\.vercel\.app$|^https?://(localhost|127\.0\.0\.1)(:\d+)?$"
)


def _split_csv_env(raw: Optional[str], fallback: Tuple[str, ...]) -> Tuple[str, ...]:
    if not raw or not raw.strip():
        return fallback
    items = tuple(part.strip() for part in raw.split(",") if part.strip())
    return items or fallback


@dataclass
class WorkerConfig:
    """Environment-driven limits and security configuration for the GPU worker."""

    jobs_dir: Path = Path("/tmp/facelab-recon3d-jobs")
    expected_views: int = 16
    max_upload_bytes: int = 64 * 1024 * 1024
    max_single_view_bytes: int = 8 * 1024 * 1024
    max_jobs_per_hour: int = 20
    auth_token: Optional[str] = None
    job_ttl_seconds: int = 1800
    allowed_origins: Tuple[str, ...] = ALLOWED_ORIGINS_DEFAULT
    allowed_origin_regex: str = ALLOWED_ORIGIN_REGEX_DEFAULT

    @classmethod
    def from_env(cls, env: Optional[Dict[str, str]] = None) -> "WorkerConfig":
        src = os.environ if env is None else env
        token_raw = (src.get("RECON3D_WORKER_TOKEN") or "").strip()
        return cls(
            jobs_dir=Path(src.get("RECON3D_JOBS_DIR", "/tmp/facelab-recon3d-jobs")),
            expected_views=max(1, int(src.get("RECON3D_EXPECTED_VIEWS", "16"))),
            max_upload_bytes=max(1024, int(src.get("RECON3D_MAX_UPLOAD_BYTES", str(64 * 1024 * 1024)))),
            max_single_view_bytes=max(1024, int(src.get("RECON3D_MAX_VIEW_BYTES", str(8 * 1024 * 1024)))),
            max_jobs_per_hour=max(1, int(src.get("MAX_JOBS_PER_HOUR", "20"))),
            auth_token=token_raw or None,
            job_ttl_seconds=max(1, int(src.get("RECON3D_JOB_TTL_SECONDS", "1800"))),
            allowed_origins=_split_csv_env(src.get("RECON3D_CORS_ORIGINS"), ALLOWED_ORIGINS_DEFAULT),
            allowed_origin_regex=src.get("RECON3D_CORS_ORIGIN_REGEX", ALLOWED_ORIGIN_REGEX_DEFAULT),
        )


class SlidingWindowRateLimiter:
    """Thread-safe sliding 1-hour window limiter protecting free-tier GPU credits."""

    def __init__(self, max_events: int, window_seconds: float = 3600.0, clock: Callable[[], float] = time.time) -> None:
        self.max_events = max(1, max_events)
        self.window_seconds = window_seconds
        self._clock = clock
        self._events: Deque[float] = deque()
        self._lock = threading.Lock()

    def allow(self) -> Tuple[bool, int]:
        now = self._clock()
        cutoff = now - self.window_seconds
        with self._lock:
            while self._events and self._events[0] <= cutoff:
                self._events.popleft()
            if len(self._events) >= self.max_events:
                retry_after = max(1, int(self._events[0] + self.window_seconds - now + 0.999))
                return False, retry_after
            self._events.append(now)
            return True, 0


@dataclass
class JobRecord:
    """In-memory lifecycle state for one reconstruction job."""

    job_id: str
    job_dir: Path
    created_at: float
    expires_at: float
    status: str = "queued"
    progress: float = 0.0
    stage: str = "queued"
    message: str = "W kolejce na workerze GPU…"
    error: Optional[str] = None
    result: Optional[ReconResult] = None
    warnings: List[str] = field(default_factory=list)


def _iso_utc(ts: float) -> str:
    return datetime.fromtimestamp(ts, tz=timezone.utc).isoformat().replace("+00:00", "Z")


def _safe_zip_member_name(name: str) -> Optional[str]:
    norm = name.replace("\\", "/")
    if norm.startswith("/") or ".." in norm.split("/"):
        return None
    base = Path(norm).name
    if not base or base.startswith("."):
        return None
    return base


def _validate_png_bytes(data: bytes, label: str, max_single_bytes: int) -> None:
    if not data:
        raise HTTPException(status_code=400, detail=f"View '{label}' is empty.")
    if len(data) > max_single_bytes:
        raise HTTPException(status_code=413, detail=f"View '{label}' exceeds {max_single_bytes} byte limit.")
    if not data.startswith(PNG_MAGIC):
        raise HTTPException(status_code=400, detail=f"View '{label}' is not a valid PNG file.")


def _extract_views_from_zip(
    zip_bytes: bytes,
    expected_views: int,
    max_upload_bytes: int,
    max_single_view_bytes: int,
) -> Tuple[List[Tuple[str, bytes]], Optional[bytes]]:
    if len(zip_bytes) > max_upload_bytes:
        raise HTTPException(status_code=413, detail=f"ZIP archive exceeds {max_upload_bytes} byte limit.")
    try:
        zf = zipfile.ZipFile(io.BytesIO(zip_bytes), "r")
    except zipfile.BadZipFile as exc:
        raise HTTPException(status_code=400, detail=f"Invalid ZIP archive: {exc}") from exc

    with zf:
        total_uncompressed = 0
        image_entries: List[Tuple[str, bytes]] = []
        manifest_bytes: Optional[bytes] = None
        for info in zf.infolist():
            if info.is_dir():
                continue
            safe_name = _safe_zip_member_name(info.filename)
            if safe_name is None:
                continue
            total_uncompressed += info.file_size
            if total_uncompressed > max_upload_bytes * 2:
                raise HTTPException(status_code=413, detail="ZIP uncompressed size exceeds safety limit.")
            lower = safe_name.lower()
            if lower == "manifest.json":
                manifest_bytes = zf.read(info)
                continue
            if lower.endswith(SUPPORTED_UPLOAD_IMAGE_EXTS):
                data = zf.read(info)
                _validate_png_bytes(data, safe_name, max_single_view_bytes)
                image_entries.append((safe_name, data))

    image_entries.sort(key=lambda item: item[0])
    if len(image_entries) != expected_views:
        raise HTTPException(
            status_code=400,
            detail=f"Expected {expected_views} PNG views inside ZIP, found {len(image_entries)}.",
        )
    return image_entries, manifest_bytes


def _job_to_payload(job: JobRecord) -> Dict[str, Any]:
    telemetry: Optional[Dict[str, Any]] = None
    if job.result is not None:
        telemetry = {
            "engine": job.result.engine_name,
            "format": job.result.format,
            "duration_ms": job.result.duration_ms,
            "peak_vram_mb": job.result.peak_vram_mb,
            "colored": job.result.colored,
            "color_mode": job.result.color_mode,
            "direct_coverage_pct": job.result.direct_coverage_pct,
            "vertex_count": job.result.vertex_count,
            "face_count": job.result.face_count,
            "stages": job.result.stages,
            "warnings": job.result.warnings,
        }
    return {
        "job_id": job.job_id,
        "status": job.status,
        "progress": round(job.progress, 1),
        "stage": job.stage,
        "message": job.message,
        "telemetry": telemetry,
        "mesh_url": f"/v1/jobs/{job.job_id}/mesh" if job.status == "completed" else None,
        "poll_url": f"/v1/jobs/{job.job_id}",
        "error": job.error,
        "created_at": _iso_utc(job.created_at),
        "expires_at": _iso_utc(job.expires_at),
    }


def create_app(
    engine: Optional[ReconEngine] = None,
    config: Optional[WorkerConfig] = None,
    clock: Callable[[], float] = time.time,
    background_executor: Optional[ThreadPoolExecutor] = None,
) -> FastAPI:
    """Create a configured FastAPI worker application without cloud-vendor lock-in."""
    cfg = config or WorkerConfig.from_env()
    active_engine = engine or create_engine_from_env()
    cfg.jobs_dir.mkdir(parents=True, exist_ok=True)

    limiter = SlidingWindowRateLimiter(cfg.max_jobs_per_hour, window_seconds=3600.0, clock=clock)
    executor = background_executor or ThreadPoolExecutor(max_workers=1, thread_name_prefix="recon3d-gpu")
    jobs: Dict[str, JobRecord] = {}
    jobs_lock = threading.Lock()

    app = FastAPI(title="FaceLab Recon3D Worker", version="1.0.0")
    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(cfg.allowed_origins),
        allow_origin_regex=cfg.allowed_origin_regex,
        allow_credentials=False,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type"],
        expose_headers=[
            "X-Recon-Engine",
            "X-Recon-Format",
            "X-Recon-Colored",
            "X-Recon-Color-Mode",
            "X-Recon-Time-Ms",
            "X-Recon-Peak-Vram-Mb",
            "X-Recon-Direct-Coverage-Pct",
            "Retry-After",
            "Content-Disposition",
        ],
    )

    def cleanup_expired_jobs(now: Optional[float] = None) -> int:
        ts = clock() if now is None else now
        expired: List[JobRecord] = []
        with jobs_lock:
            expired_ids = [jid for jid, rec in jobs.items() if rec.expires_at <= ts]
            for jid in expired_ids:
                expired.append(jobs.pop(jid))
        for rec in expired:
            shutil.rmtree(rec.job_dir, ignore_errors=True)
        return len(expired)

    def verify_bearer(authorization: Optional[str] = Header(default=None)) -> None:
        if not cfg.auth_token:
            return
        if not authorization:
            raise HTTPException(status_code=401, detail="Missing Authorization Bearer token.")
        parts = authorization.strip().split(None, 1)
        if len(parts) != 2 or parts[0].lower() != "bearer":
            raise HTTPException(status_code=401, detail="Invalid Authorization header format.")
        if not hmac.compare_digest(parts[1].strip(), cfg.auth_token):
            raise HTTPException(status_code=401, detail="Invalid Bearer token.")

    def _run_job(job_id: str, views_dir: Path, work_dir: Path) -> None:
        def on_progress(stage: str, progress: float, message: str) -> None:
            with jobs_lock:
                rec = jobs.get(job_id)
                if rec is None:
                    return
                rec.status = stage
                rec.stage = stage
                rec.progress = max(0.0, min(99.0, progress))
                rec.message = message

        try:
            result = active_engine.run(views_dir, work_dir, progress_cb=on_progress)
            if not result.mesh_path.is_file():
                raise RuntimeError(f"Engine finished without writing mesh file {result.mesh_path}")
            with jobs_lock:
                rec = jobs.get(job_id)
                if rec is None:
                    return
                rec.result = result
                rec.status = "completed"
                rec.stage = "completed"
                rec.progress = 100.0
                rec.message = "Model 3D gotowy!"
        except Exception as exc:
            with jobs_lock:
                rec = jobs.get(job_id)
                if rec is None:
                    return
                rec.status = "failed"
                rec.stage = "failed"
                rec.error = str(exc)[:1000]
                rec.message = "Rekonstrukcja 3D nie powiodła się."

    @app.get("/health")
    async def health() -> Dict[str, Any]:
        cleanup_expired_jobs()
        eh = active_engine.health()
        with jobs_lock:
            active_count = sum(1 for rec in jobs.values() if rec.status not in ("completed", "failed"))
        return {
            "ok": True,
            "engine": eh.engine,
            "ready": eh.ready,
            "gpu_available": eh.gpu_available,
            "gpu_name": eh.gpu_name,
            "weights_ready": eh.weights_ready,
            "auth_required": bool(cfg.auth_token),
            "active_jobs": active_count,
            "max_jobs_per_hour": cfg.max_jobs_per_hour,
            "expected_views": cfg.expected_views,
            "job_ttl_seconds": cfg.job_ttl_seconds,
            "details": eh.details,
        }

    @app.post("/v1/reconstruct", status_code=202, dependencies=[Depends(verify_bearer)])
    async def reconstruct(request: Request) -> JSONResponse:
        cleanup_expired_jobs()
        allowed, retry_after = limiter.allow()
        if not allowed:
            return JSONResponse(
                status_code=429,
                content={"detail": f"Rate limit exceeded ({cfg.max_jobs_per_hour} jobs/hour)."},
                headers={"Retry-After": str(retry_after)},
            )

        content_type = (request.headers.get("content-type") or "").lower()
        image_entries: List[Tuple[str, bytes]] = []
        manifest_bytes: Optional[bytes] = None
        total_upload = 0

        if "application/zip" in content_type or "application/x-zip-compressed" in content_type:
            body = await request.body()
            image_entries, manifest_bytes = _extract_views_from_zip(
                body, cfg.expected_views, cfg.max_upload_bytes, cfg.max_single_view_bytes
            )
        elif "multipart/form-data" in content_type:
            form = await request.form()
            try:
                archive_item = form.get("archive") or form.get("zip")
                view_items: List[UploadFile] = [
                    item for item in form.getlist("views") if isinstance(item, UploadFile)
                ]
                manifest_item = form.get("manifest")

                if isinstance(archive_item, UploadFile):
                    zip_bytes = await archive_item.read()
                    image_entries, manifest_bytes = _extract_views_from_zip(
                        zip_bytes, cfg.expected_views, cfg.max_upload_bytes, cfg.max_single_view_bytes
                    )
                elif len(view_items) == 1 and (view_items[0].filename or "").lower().endswith(".zip"):
                    zip_bytes = await view_items[0].read()
                    image_entries, manifest_bytes = _extract_views_from_zip(
                        zip_bytes, cfg.expected_views, cfg.max_upload_bytes, cfg.max_single_view_bytes
                    )
                else:
                    if len(view_items) != cfg.expected_views:
                        raise HTTPException(
                            status_code=400,
                            detail=f"Expected {cfg.expected_views} PNG files in field 'views', received {len(view_items)}.",
                        )
                    for idx, upload in enumerate(view_items):
                        data = await upload.read()
                        total_upload += len(data)
                        if total_upload > cfg.max_upload_bytes:
                            raise HTTPException(status_code=413, detail="Total upload exceeds maximum allowed size.")
                        label = upload.filename or f"{idx:05d}.png"
                        _validate_png_bytes(data, label, cfg.max_single_view_bytes)
                        image_entries.append((label, data))
                    image_entries.sort(key=lambda item: item[0])

                if manifest_bytes is None and isinstance(manifest_item, UploadFile):
                    manifest_bytes = await manifest_item.read()
            finally:
                await form.close()
        else:
            raise HTTPException(
                status_code=400,
                detail="Send multipart/form-data (16 PNGs in 'views' or a '.zip' in 'archive') or application/zip.",
            )

        job_id = uuid.uuid4().hex
        job_dir = cfg.jobs_dir / job_id
        views_dir = job_dir / "views"
        work_dir = job_dir / "work"
        views_dir.mkdir(parents=True, exist_ok=True)
        work_dir.mkdir(parents=True, exist_ok=True)

        # Save canonically as 00000.png .. 00015.png for UVFaceFusion/engine contract stability.
        for idx, (_, png_bytes) in enumerate(image_entries):
            (views_dir / f"{idx:05d}.png").write_bytes(png_bytes)
        if manifest_bytes:
            (views_dir / "manifest.json").write_bytes(manifest_bytes)

        now = clock()
        rec = JobRecord(
            job_id=job_id,
            job_dir=job_dir,
            created_at=now,
            expires_at=now + cfg.job_ttl_seconds,
        )
        with jobs_lock:
            jobs[job_id] = rec
            accepted_payload = _job_to_payload(rec)

        executor.submit(_run_job, job_id, views_dir, work_dir)
        return JSONResponse(status_code=202, content=accepted_payload)

    @app.get("/v1/jobs/{job_id}", dependencies=[Depends(verify_bearer)])
    async def get_job(job_id: str) -> Dict[str, Any]:
        cleanup_expired_jobs()
        if not re.fullmatch(r"[a-f0-9]{12,64}", job_id):
            raise HTTPException(status_code=404, detail="Job not found.")
        with jobs_lock:
            rec = jobs.get(job_id)
        if rec is None:
            raise HTTPException(status_code=404, detail="Job not found or expired.")
        return _job_to_payload(rec)

    @app.get("/v1/jobs/{job_id}/mesh", dependencies=[Depends(verify_bearer)])
    async def get_job_mesh(job_id: str):
        cleanup_expired_jobs()
        if not re.fullmatch(r"[a-f0-9]{12,64}", job_id):
            raise HTTPException(status_code=404, detail="Job not found.")
        with jobs_lock:
            rec = jobs.get(job_id)
        if rec is None:
            raise HTTPException(status_code=404, detail="Job not found or expired.")
        if rec.status == "failed":
            raise HTTPException(status_code=409, detail=rec.error or "Job failed.")
        if rec.status != "completed" or rec.result is None:
            raise HTTPException(status_code=409, detail=f"Job is not completed yet (status={rec.status}).")
        if not rec.result.mesh_path.is_file():
            raise HTTPException(status_code=404, detail="Mesh file is no longer available.")

        filename = (
            f"result_colored.{rec.result.format}" if rec.result.colored else f"result.{rec.result.format}"
        )
        headers: Dict[str, str] = {
            "X-Recon-Engine": rec.result.engine_name,
            "X-Recon-Format": rec.result.format,
            "X-Recon-Colored": "true" if rec.result.colored else "false",
            "X-Recon-Time-Ms": str(rec.result.duration_ms),
            "Content-Disposition": f'attachment; filename="{filename}"',
        }
        if rec.result.peak_vram_mb is not None:
            headers["X-Recon-Peak-Vram-Mb"] = str(rec.result.peak_vram_mb)
        if rec.result.color_mode:
            headers["X-Recon-Color-Mode"] = rec.result.color_mode
        if rec.result.direct_coverage_pct is not None:
            headers["X-Recon-Direct-Coverage-Pct"] = str(rec.result.direct_coverage_pct)

        return FileResponse(
            path=rec.result.mesh_path,
            media_type="application/octet-stream",
            filename=filename,
            headers=headers,
        )

    app.state.cleanup_expired_jobs = cleanup_expired_jobs
    app.state.jobs = jobs
    app.state.engine = active_engine
    app.state.config = cfg
    return app


app = create_app()
