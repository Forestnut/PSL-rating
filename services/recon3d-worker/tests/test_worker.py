"""Unit tests for the portable FaceLab Recon3D GPU worker (no httpx, no Modal, no GPU)."""

from __future__ import annotations

import asyncio
import io
import json
import sys
import tempfile
import threading
import time
import unittest
import zipfile
from pathlib import Path
from typing import Any, Dict, List, Mapping, Optional, Sequence, Tuple

WORKER_DIR = Path(__file__).resolve().parents[1]
if str(WORKER_DIR) not in sys.path:
    sys.path.insert(0, str(WORKER_DIR))

from app import WorkerConfig, create_app  # noqa: E402
from engine import (  # noqa: E402
    EngineHealth,
    MockReconEngine,
    ProgressCallback,
    ReconEngine,
    ReconResult,
    UVFaceFusionEngine,
    create_engine_from_env,
)

# Minimal valid PNG bytes (magic header + dummy payload suffices for header validation).
FAKE_PNG = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x02\x00\x00\x00\x90wS\xde"


def _build_multipart(
    parts: List[Tuple[str, Optional[str], str, bytes]],
    boundary: str = "----facelabtestboundary",
) -> Tuple[bytes, str]:
    buf = io.BytesIO()
    for field_name, filename, content_type, data in parts:
        buf.write(f"--{boundary}\r\n".encode("ascii"))
        if filename is not None:
            buf.write(
                f'Content-Disposition: form-data; name="{field_name}"; filename="{filename}"\r\n'.encode("utf-8")
            )
            buf.write(f"Content-Type: {content_type}\r\n\r\n".encode("ascii"))
        else:
            buf.write(f'Content-Disposition: form-data; name="{field_name}"\r\n\r\n'.encode("utf-8"))
        buf.write(data)
        buf.write(b"\r\n")
    buf.write(f"--{boundary}--\r\n".encode("ascii"))
    return buf.getvalue(), f"multipart/form-data; boundary={boundary}"


def _build_zip_bytes(count: int = 16, payload: bytes = FAKE_PNG) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_STORED) as zf:
        for i in range(count):
            zf.writestr(f"{i:05d}.png", payload)
        zf.writestr("manifest.json", json.dumps({"schemaVersion": 1, "complete": count == 16}))
    return buf.getvalue()


def _asgi_request(
    asgi_app: Any,
    method: str,
    path: str,
    *,
    headers: Optional[Dict[str, str]] = None,
    body: bytes = b"",
) -> Tuple[int, Dict[str, str], bytes]:
    """Minimal pure-stdlib ASGI 3.0 HTTP caller (avoids needing httpx)."""

    async def _call() -> Tuple[int, Dict[str, str], bytes]:
        raw_headers = [(k.lower().encode("latin-1"), v.encode("latin-1")) for k, v in (headers or {}).items()]
        if body and not any(k == b"content-length" for k, _ in raw_headers):
            raw_headers.append((b"content-length", str(len(body)).encode("ascii")))
        scope = {
            "type": "http",
            "asgi": {"version": "3.0"},
            "http_version": "1.1",
            "method": method.upper(),
            "scheme": "http",
            "path": path,
            "raw_path": path.encode("ascii"),
            "query_string": b"",
            "headers": raw_headers,
            "client": ("127.0.0.1", 12345),
            "server": ("testserver", 80),
        }
        sent_body = False
        done_event = asyncio.Event()
        status_code = 500
        resp_headers: Dict[str, str] = {}
        chunks: List[bytes] = []

        async def receive() -> Dict[str, Any]:
            nonlocal sent_body
            if not sent_body:
                sent_body = True
                return {"type": "http.request", "body": body, "more_body": False}
            await done_event.wait()
            return {"type": "http.disconnect"}

        async def send(message: Dict[str, Any]) -> None:
            nonlocal status_code
            if message["type"] == "http.response.start":
                status_code = message["status"]
                for k, v in message.get("headers", []):
                    resp_headers[k.decode("latin-1").lower()] = v.decode("latin-1")
            elif message["type"] == "http.response.body":
                chunks.append(message.get("body", b""))
                if not message.get("more_body", False):
                    done_event.set()

        await asgi_app(scope, receive, send)
        return status_code, resp_headers, b"".join(chunks)

    return asyncio.run(_call())


def _wait_for_terminal(asgi_app: Any, job_id: str, headers: Optional[Dict[str, str]] = None, timeout: float = 5.0) -> dict:
    deadline = time.time() + timeout
    while time.time() < deadline:
        code, _, raw = _asgi_request(asgi_app, "GET", f"/v1/jobs/{job_id}", headers=headers)
        assert code == 200, f"Unexpected status polling job: {code} {raw}"
        payload = json.loads(raw.decode("utf-8"))
        if payload["status"] in ("completed", "failed"):
            return payload
        time.sleep(0.02)
    raise AssertionError(f"Job {job_id} did not finish within {timeout}s")


class CustomCommercialStubEngine(ReconEngine):
    """Verifies swapping `ReconEngine` cleanly without modifying app.py."""

    @property
    def name(self) -> str:
        return "acme-commercial-3d"

    def health(self) -> EngineHealth:
        return EngineHealth(engine=self.name, ready=True, gpu_available=True, gpu_name="Stub-H100", weights_ready=True)

    def run(
        self,
        views_dir: Path,
        work_dir: Path,
        progress_cb: Optional[ProgressCallback] = None,
    ) -> ReconResult:
        if progress_cb:
            progress_cb("preprocessing", 20.0, "Custom prep")
            progress_cb("inferring", 60.0, "Custom infer")
            progress_cb("coloring", 90.0, "Custom color")
        out = work_dir / "custom.ply"
        out.write_text("ply\nformat ascii 1.0\nend_header\n", encoding="utf-8")
        return ReconResult(
            mesh_path=out,
            format="ply",
            engine_name=self.name,
            duration_ms=42.0,
            peak_vram_mb=2048.0,
            colored=True,
            color_mode="custom_pbr",
            direct_coverage_pct=99.5,
            vertex_count=100,
            face_count=180,
        )


class TestPortableWorkerAPI(unittest.TestCase):
    def _make_16_png_multipart(self) -> Tuple[bytes, str]:
        parts = [("views", f"{i:05d}.png", "image/png", FAKE_PNG) for i in range(16)]
        return _build_multipart(parts)

    def test_health_and_cors_headers(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            cfg = WorkerConfig(jobs_dir=Path(tmp), max_jobs_per_hour=12, auth_token="secret-tok")
            app = create_app(engine=MockReconEngine(), config=cfg)

            for origin in (
                "https://facelab.vercel.app",
                "http://localhost:5173",
                "https://facelab-git-feat-test-123-forestnut-projects.vercel.app",
            ):
                code, headers, raw = _asgi_request(app, "GET", "/health", headers={"Origin": origin})
                self.assertEqual(code, 200)
                self.assertEqual(headers.get("access-control-allow-origin"), origin)
                data = json.loads(raw.decode("utf-8"))
                self.assertTrue(data["ok"])
                self.assertEqual(data["engine"], "mock-recon")
                self.assertTrue(data["auth_required"])
                self.assertEqual(data["max_jobs_per_hour"], 12)

    def test_multipart_16_png_lifecycle_and_mesh_download(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            cfg = WorkerConfig(jobs_dir=Path(tmp))
            app = create_app(engine=MockReconEngine(), config=cfg)

            body, ct = self._make_16_png_multipart()
            code, _, raw = _asgi_request(app, "POST", "/v1/reconstruct", headers={"Content-Type": ct}, body=body)
            self.assertEqual(code, 202)
            accepted = json.loads(raw.decode("utf-8"))
            job_id = accepted["job_id"]
            self.assertEqual(accepted["status"], "queued")

            finished = _wait_for_terminal(app, job_id)
            self.assertEqual(finished["status"], "completed")
            self.assertEqual(finished["progress"], 100.0)
            self.assertEqual(finished["mesh_url"], f"/v1/jobs/{job_id}/mesh")
            self.assertEqual(finished["telemetry"]["vertex_count"], 4)

            # Verify canonical filenames saved inside views dir
            views_dir = Path(tmp) / job_id / "views"
            saved_pngs = sorted(p.name for p in views_dir.glob("*.png"))
            self.assertEqual(saved_pngs, [f"{i:05d}.png" for i in range(16)])

            code, headers, mesh_bytes = _asgi_request(app, "GET", f"/v1/jobs/{job_id}/mesh")
            self.assertEqual(code, 200)
            self.assertTrue(mesh_bytes.startswith(b"ply\n"))
            self.assertEqual(headers.get("x-recon-engine"), "mock-recon")
            self.assertEqual(headers.get("x-recon-colored"), "true")
            self.assertEqual(headers.get("x-recon-format"), "ply")
            self.assertIn("result_colored.ply", headers.get("content-disposition", ""))

    def test_zip_upload_and_input_validation(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            cfg = WorkerConfig(jobs_dir=Path(tmp), max_single_view_bytes=128)
            app = create_app(engine=MockReconEngine(), config=cfg)

            # Valid raw application/zip upload
            zip_bytes = _build_zip_bytes(16)
            code, _, raw = _asgi_request(
                app, "POST", "/v1/reconstruct", headers={"Content-Type": "application/zip"}, body=zip_bytes
            )
            self.assertEqual(code, 202)
            finished = _wait_for_terminal(app, json.loads(raw.decode("utf-8"))["job_id"])
            self.assertEqual(finished["status"], "completed")

            # Wrong count (400)
            bad_count_body, bad_ct = _build_multipart([("views", "00000.png", "image/png", FAKE_PNG)])
            code, _, _ = _asgi_request(app, "POST", "/v1/reconstruct", headers={"Content-Type": bad_ct}, body=bad_count_body)
            self.assertEqual(code, 400)

            # Bad PNG magic (400)
            bad_png_body, bad_png_ct = _build_multipart(
                [("views", f"{i:05d}.png", "image/png", b"NOT_A_PNG") for i in range(16)]
            )
            code, _, _ = _asgi_request(app, "POST", "/v1/reconstruct", headers={"Content-Type": bad_png_ct}, body=bad_png_body)
            self.assertEqual(code, 400)

            # Oversized single view (413)
            big_body, big_ct = _build_multipart(
                [("views", f"{i:05d}.png", "image/png", FAKE_PNG + b"0" * 200) for i in range(16)]
            )
            code, _, _ = _asgi_request(app, "POST", "/v1/reconstruct", headers={"Content-Type": big_ct}, body=big_body)
            self.assertEqual(code, 413)

    def test_auth_rate_limiter_incomplete_409_and_ttl_cleanup(self) -> None:
        now = [1000.0]
        gate = threading.Event()

        class BlockingEngine(ReconEngine):
            @property
            def name(self) -> str:
                return "blocking-mock"

            def health(self) -> EngineHealth:
                return EngineHealth(engine=self.name, ready=True, gpu_available=False, weights_ready=True)

            def run(
                self,
                views_dir: Path,
                work_dir: Path,
                progress_cb: Optional[ProgressCallback] = None,
            ) -> ReconResult:
                if progress_cb:
                    progress_cb("inferring", 50.0, "Waiting…")
                gate.wait(timeout=2.0)
                out = work_dir / "result.ply"
                out.write_text("ply\nformat ascii 1.0\nend_header\n", encoding="utf-8")
                return ReconResult(mesh_path=out, format="ply", engine_name=self.name, duration_ms=10.0)

        with tempfile.TemporaryDirectory() as tmp:
            cfg = WorkerConfig(
                jobs_dir=Path(tmp),
                max_jobs_per_hour=1,
                auth_token="super-secret",
                job_ttl_seconds=1800,
            )
            app = create_app(engine=BlockingEngine(), config=cfg, clock=lambda: now[0])
            body, ct = self._make_16_png_multipart()

            # Missing/wrong Bearer token -> 401
            code, _, _ = _asgi_request(app, "POST", "/v1/reconstruct", headers={"Content-Type": ct}, body=body)
            self.assertEqual(code, 401)
            code, _, _ = _asgi_request(
                app,
                "POST",
                "/v1/reconstruct",
                headers={"Content-Type": ct, "Authorization": "Bearer wrong"},
                body=body,
            )
            self.assertEqual(code, 401)

            auth_hdr = {"Content-Type": ct, "Authorization": "Bearer super-secret"}
            code, _, raw = _asgi_request(app, "POST", "/v1/reconstruct", headers=auth_hdr, body=body)
            self.assertEqual(code, 202)
            job_id = json.loads(raw.decode("utf-8"))["job_id"]

            # Mesh download while still running -> 409
            code, _, _ = _asgi_request(
                app, "GET", f"/v1/jobs/{job_id}/mesh", headers={"Authorization": "Bearer super-secret"}
            )
            self.assertEqual(code, 409)

            # Second request within 1 hour -> 429 + Retry-After
            code, headers, _ = _asgi_request(app, "POST", "/v1/reconstruct", headers=auth_hdr, body=body)
            self.assertEqual(code, 429)
            self.assertIn("retry-after", headers)

            gate.set()
            finished = _wait_for_terminal(app, job_id, headers={"Authorization": "Bearer super-secret"})
            self.assertEqual(finished["status"], "completed")

            job_dir = Path(tmp) / job_id
            self.assertTrue(job_dir.is_dir())

            # Advance clock beyond 30 min TTL -> directory purged & 404
            now[0] += 1801.0
            removed = app.state.cleanup_expired_jobs()
            self.assertEqual(removed, 1)
            self.assertFalse(job_dir.exists())
            code, _, _ = _asgi_request(
                app, "GET", f"/v1/jobs/{job_id}", headers={"Authorization": "Bearer super-secret"}
            )
            self.assertEqual(code, 404)

    def test_failed_job_and_swappable_engine_adapter(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            # Failed job
            fail_app = create_app(
                engine=MockReconEngine(should_fail="Synthetic GPU error"),
                config=WorkerConfig(jobs_dir=Path(tmp) / "fail"),
            )
            body, ct = self._make_16_png_multipart()
            code, _, raw = _asgi_request(fail_app, "POST", "/v1/reconstruct", headers={"Content-Type": ct}, body=body)
            self.assertEqual(code, 202)
            job_id = json.loads(raw.decode("utf-8"))["job_id"]
            failed = _wait_for_terminal(fail_app, job_id)
            self.assertEqual(failed["status"], "failed")
            self.assertIn("Synthetic GPU error", failed["error"])

            # Swapped commercial engine adapter
            custom_app = create_app(
                engine=CustomCommercialStubEngine(),
                config=WorkerConfig(jobs_dir=Path(tmp) / "custom"),
            )
            code, _, raw = _asgi_request(custom_app, "GET", "/health")
            self.assertEqual(code, 200)
            self.assertEqual(json.loads(raw.decode("utf-8"))["engine"], "acme-commercial-3d")

            code, _, raw = _asgi_request(custom_app, "POST", "/v1/reconstruct", headers={"Content-Type": ct}, body=body)
            self.assertEqual(code, 202)
            cid = json.loads(raw.decode("utf-8"))["job_id"]
            done = _wait_for_terminal(custom_app, cid)
            self.assertEqual(done["status"], "completed")
            code, headers, _ = _asgi_request(custom_app, "GET", f"/v1/jobs/{cid}/mesh")
            self.assertEqual(code, 200)
            self.assertEqual(headers.get("x-recon-engine"), "acme-commercial-3d")
            self.assertEqual(headers.get("x-recon-direct-coverage-pct"), "99.5")

            # Env factory supports mock
            env_mock = create_engine_from_env({"RECON3D_ENGINE": "mock"})
            self.assertEqual(env_mock.name, "mock-recon")

    def test_uvfacefusion_engine_orchestration_and_color_fallback(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            repo_dir = root / "uvff"
            (repo_dir / "pretrained_weights").mkdir(parents=True)
            (repo_dir / "preprocess.py").write_text("# stub\n", encoding="utf-8")
            (repo_dir / "infer.py").write_text("# stub\n", encoding="utf-8")
            (repo_dir / "pretrained_weights" / "vggt_weights.pt").write_bytes(b"w")
            (repo_dir / "pretrained_weights" / "fusion_net.pth").write_bytes(b"w")
            baker = root / "bake_vertex_colors.py"
            baker.write_text("# stub\n", encoding="utf-8")
            views_dir = root / "views"
            views_dir.mkdir()
            work_dir = root / "work"

            calls: List[Tuple[List[str], Dict[str, str]]] = []
            progress_events: List[str] = []

            def fake_runner_ok(cmd: Sequence[str], cwd: Path, env: Mapping[str, str]) -> Tuple[int, str, str]:
                cmd_list = list(cmd)
                calls.append((cmd_list, dict(env)))
                joined = " ".join(cmd_list)
                if "preprocess.py" in joined:
                    return 0, "__UVFF_PEAK_VRAM_MB__=4012.5\n", ""
                if "infer.py" in joined:
                    (work_dir / "result.ply").write_text("ply\nformat ascii 1.0\nend_header\n", encoding="utf-8")
                    return 0, "__UVFF_PEAK_VRAM_MB__=12190.2\n", ""
                if "bake_vertex_colors.py" in joined:
                    (work_dir / "result_colored.ply").write_text("ply\nformat ascii 1.0\nend_header\n", encoding="utf-8")
                    (work_dir / "color_report.json").write_text(
                        json.dumps({"mode_used": "uv_map", "direct_coverage_pct": 88.4, "vertex_count": 6986, "face_count": 13632}),
                        encoding="utf-8",
                    )
                    return 0, "baked ok\n", ""
                raise AssertionError(f"Unexpected cmd: {joined}")

            engine = UVFaceFusionEngine(
                repo_dir=repo_dir,
                baker_script=baker,
                subprocess_runner=fake_runner_ok,
                cuda_probe=lambda: (True, "NVIDIA L4"),
            )
            h = engine.health()
            self.assertTrue(h.ready)
            self.assertEqual(h.gpu_name, "NVIDIA L4")

            res = engine.run(views_dir, work_dir, progress_cb=lambda s, _p, _m: progress_events.append(s))
            self.assertEqual(len(calls), 3)
            for _, env in calls:
                self.assertEqual(env.get("TORCH_FORCE_NO_WEIGHTS_ONLY_LOAD"), "1")
                self.assertEqual(env.get("PYTHONUNBUFFERED"), "1")
            self.assertTrue(res.colored)
            self.assertEqual(res.mesh_path.name, "result_colored.ply")
            self.assertEqual(res.peak_vram_mb, 12190.2)
            self.assertEqual(res.direct_coverage_pct, 88.4)
            self.assertIn("preprocessing", progress_events)
            self.assertIn("inferring", progress_events)
            self.assertIn("coloring", progress_events)

            # Fallback to result.ply when color baker fails
            def fake_runner_bake_fail(cmd: Sequence[str], cwd: Path, env: Mapping[str, str]) -> Tuple[int, str, str]:
                joined = " ".join(cmd)
                if "bake_vertex_colors.py" in joined:
                    return 1, "", "bake boom"
                return fake_runner_ok(cmd, cwd, env)

            work_dir_fb = root / "work_fb"
            work_dir_fb.mkdir()
            engine_fb = UVFaceFusionEngine(
                repo_dir=repo_dir,
                baker_script=baker,
                subprocess_runner=lambda c, cwd, e: (
                    (1, "", "bake boom")
                    if "bake_vertex_colors.py" in " ".join(c)
                    else (
                        (0, "__UVFF_PEAK_VRAM_MB__=1200.0\n", "")
                        if "preprocess.py" in " ".join(c)
                        else (
                            (work_dir_fb / "result.ply").write_text("ply\n", encoding="utf-8")
                            and (0, "__UVFF_PEAK_VRAM_MB__=9000.0\n", "")
                        )
                    )
                ),
            )
            res_fb = engine_fb.run(views_dir, work_dir_fb)
            self.assertFalse(res_fb.colored)
            self.assertEqual(res_fb.mesh_path.name, "result.ply")
            self.assertTrue(any("fallback" in w.lower() for w in res_fb.warnings))


if __name__ == "__main__":
    unittest.main()
