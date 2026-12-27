"""Lightweight synthetic unit tests for experiments/recon3d-poc (stdlib only, no GPU/PyTorch/weights)."""

from __future__ import annotations

import json
import math
import struct
import sys
import tempfile
import unittest
from pathlib import Path

POC_DIR = Path(__file__).resolve().parent.parent
if str(POC_DIR) not in sys.path:
    sys.path.insert(0, str(POC_DIR))

import compare_geometry as cg  # noqa: E402
import prepare_views as pv  # noqa: E402
import run_uvfacefusion as runner  # noqa: E402


def _write_ascii_ply(path: Path, vertices: list[tuple[float, float, float]]) -> None:
    lines = [
        "ply",
        "format ascii 1.0",
        f"element vertex {len(vertices)}",
        "property float x",
        "property float y",
        "property float z",
        "end_header",
    ]
    for x, y, z in vertices:
        lines.append(f"{x} {y} {z}")
    path.write_text("\n".join(lines) + "\n", encoding="ascii")


def _write_binary_le_ply(path: Path, vertices: list[tuple[float, float, float]]) -> None:
    header = (
        "ply\n"
        "format binary_little_endian 1.0\n"
        f"element vertex {len(vertices)}\n"
        "property float x\n"
        "property float y\n"
        "property float z\n"
        "end_header\n"
    ).encode("ascii")
    body = b"".join(struct.pack("<fff", x, y, z) for x, y, z in vertices)
    path.write_bytes(header + body)


class TestPrepareViews(unittest.TestCase):
    def test_center_square_crop_landscape_portrait_square(self) -> None:
        land = pv.compute_center_square_crop(1280, 720)
        self.assertEqual((land.x0, land.y0, land.width, land.height), (280, 0, 720, 720))

        port = pv.compute_center_square_crop(720, 1280)
        self.assertEqual((port.x0, port.y0, port.width, port.height), (0, 280, 720, 720))

        sq = pv.compute_center_square_crop(512, 512)
        self.assertEqual((sq.x0, sq.y0, sq.width, sq.height), (0, 0, 512, 512))

    def test_png_contract_enforcement(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            for i in range(16):
                (d / pv.format_output_filename(i)).write_bytes(b"png")
            ok, issues = pv.validate_png_contract(d, expected_count=16)
            self.assertTrue(ok)
            self.assertEqual(issues, [])

            # Inject a .jpg to verify detection of upstream infer.py:456 contract mismatch
            (d / "00015.png").unlink()
            (d / "00015.jpg").write_bytes(b"jpg")
            ok, issues = pv.validate_png_contract(d, expected_count=16)
            self.assertFalse(ok)
            self.assertTrue(any("Non-PNG" in msg for msg in issues))

    def test_select_video_candidates_spread_and_duplicate_rejection(self) -> None:
        candidates = []
        for i in range(20):
            yaw = -45.0 + i * (90.0 / 19.0)
            fp = tuple((i * 0.04 + k * 0.01) % 1.0 for k in range(16))
            candidates.append(
                pv.FrameCandidate(
                    index=i,
                    timestamp_s=i * 0.25,
                    sharpness=80.0 + (i % 5) * 5.0,
                    fingerprint=fp,
                    yaw_deg=yaw,
                )
            )
        # Add an exact near-duplicate of frame 5 with lower sharpness
        dup = pv.FrameCandidate(
            index=99,
            timestamp_s=2.5,
            sharpness=40.0,
            fingerprint=candidates[5].fingerprint,
            yaw_deg=candidates[5].yaw_deg,
        )
        candidates.append(dup)
        # Add a blurry occluded frame
        candidates.append(
            pv.FrameCandidate(
                index=100,
                timestamp_s=3.0,
                sharpness=5.0,
                fingerprint=tuple(0.99 for _ in range(16)),
                yaw_deg=0.0,
                occlusion_score=0.9,
            )
        )

        res = pv.select_video_candidates(candidates, target_count=16)
        self.assertTrue(res.pose_spread_used)
        self.assertEqual(len(res.selected), 16)
        self.assertIn(100, res.rejected_quality)
        selected_ids = {c.index for c in res.selected}
        self.assertNotIn(99, selected_ids)

    def test_manifest_schema(self) -> None:
        names = [pv.format_output_filename(i) for i in range(16)]
        manifest = pv.build_manifest("images", "/tmp/raw", names, expected_count=16)
        self.assertTrue(manifest["complete"])
        self.assertEqual(manifest["contract"]["resolution"], [512, 512])
        self.assertEqual(manifest["contract"]["file_extension"], ".png")


class TestRunUVFaceFusion(unittest.TestCase):
    def _create_fake_repo(self, root: Path, with_weights: bool = True) -> None:
        for rel in runner.EXPECTED_UPSTREAM_SCRIPTS:
            p = root / rel
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text("# stub\n", encoding="utf-8")
        for rel in runner.EXPECTED_ASSETS:
            p = root / rel
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_bytes(b"asset")
        if with_weights:
            for rel in runner.EXPECTED_WEIGHTS:
                p = root / rel
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_bytes(b"weights")

    def test_preflight_detects_missing_weights_and_non_png_views(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp) / "repo"
            views = Path(tmp) / "views"
            views.mkdir(parents=True)
            self._create_fake_repo(repo, with_weights=False)
            for i in range(16):
                ext = ".jpg" if i == 3 else ".png"
                (views / f"{i:05d}{ext}").write_bytes(b"img")

            report = runner.run_preflight(repo, views_dir=views, stage="all", expected_views=16)
            self.assertFalse(report.ok)
            self.assertEqual(len(report.missing_weights), 2)
            self.assertTrue(any("Non-PNG" in msg for msg in report.view_issues))

    def test_dry_run_passes_with_complete_repo_and_16_pngs(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp) / "repo"
            views = Path(tmp) / "views"
            work = Path(tmp) / "work"
            tel_out = Path(tmp) / "telemetry.json"
            views.mkdir(parents=True)
            self._create_fake_repo(repo, with_weights=True)
            for i in range(16):
                (views / f"{i:05d}.png").write_bytes(b"png")

            rc = runner.main(
                [
                    "--uvfacefusion-repo",
                    str(repo),
                    "--views-dir",
                    str(views),
                    "--work-dir",
                    str(work),
                    "--dry-run",
                    "--telemetry-out",
                    str(tel_out),
                ]
            )
            self.assertEqual(rc, 0)
            payload = json.loads(tel_out.read_text(encoding="utf-8"))
            self.assertTrue(payload["preflight"]["ok"])
            self.assertEqual(len(payload["stages"]), 2)

    def test_oom_detection_and_vram_marker_parsing(self) -> None:
        self.assertTrue(runner.detect_cuda_oom("RuntimeError: CUDA out of memory. Tried to allocate 2.00 GiB"))
        self.assertFalse(runner.detect_cuda_oom("All done."))
        self.assertEqual(runner.extract_peak_vram_mb("log\n__UVFF_PEAK_VRAM_MB__=9412.5\n"), 9412.5)
        self.assertIsNone(runner.extract_peak_vram_mb("__UVFF_PEAK_VRAM_MB__=null\n"))

    def test_weights_only_workaround_env_and_stream_logs(self) -> None:
        env_default = runner.build_stage_env({"EXISTING": "1"}, strict_weights_only=False)
        self.assertEqual(env_default["PYTHONUNBUFFERED"], "1")
        self.assertEqual(env_default["TORCH_FORCE_NO_WEIGHTS_ONLY_LOAD"], "1")
        self.assertEqual(env_default["EXISTING"], "1")

        env_strict = runner.build_stage_env({"TORCH_FORCE_NO_WEIGHTS_ONLY_LOAD": "1"}, strict_weights_only=True)
        self.assertEqual(env_strict["PYTHONUNBUFFERED"], "1")
        self.assertNotIn("TORCH_FORCE_NO_WEIGHTS_ONLY_LOAD", env_strict)

        with tempfile.TemporaryDirectory() as tmp:
            stub = (
                "import os, sys\n"
                "print('ENV_VAL=' + os.environ.get('TORCH_FORCE_NO_WEIGHTS_ONLY_LOAD', 'unset'), flush=True)\n"
                "print('__UVFF_PEAK_VRAM_MB__=1234.5', flush=True)\n"
            )
            tel = runner.execute_stage(
                "preprocess",
                [sys.executable, "-c", stub],
                cwd=Path(tmp),
                stream_logs=True,
                strict_weights_only=False,
            )
            self.assertEqual(tel.exit_code, 0)
            self.assertEqual(tel.peak_vram_mb, 1234.5)
            self.assertFalse(tel.oom_detected)

        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp) / "repo"
            views = Path(tmp) / "views"
            views.mkdir(parents=True)
            self._create_fake_repo(repo, with_weights=True)
            for i in range(16):
                (views / f"{i:05d}.png").write_bytes(b"png")
            rep_default = runner.run_preflight(repo, views_dir=views, stage="all")
            self.assertTrue(rep_default.weights_only_workaround_enabled)
            self.assertTrue(any("TORCH_FORCE_NO_WEIGHTS_ONLY_LOAD=1" in n for n in rep_default.notes))
            rep_strict = runner.run_preflight(repo, views_dir=views, stage="all", strict_weights_only=True)
            self.assertFalse(rep_strict.weights_only_workaround_enabled)
            self.assertTrue(any("--strict-weights-only" in n for n in rep_strict.notes))


class TestCompareGeometry(unittest.TestCase):
    def test_ply_readers_ascii_and_binary_le(self) -> None:
        verts = [(0.0, 0.0, 0.0), (1.0, 0.0, 0.0), (0.0, 2.0, 0.5)]
        with tempfile.TemporaryDirectory() as tmp:
            pa = Path(tmp) / "a.ply"
            pb = Path(tmp) / "b.ply"
            _write_ascii_ply(pa, verts)
            _write_binary_le_ply(pb, verts)
            self.assertEqual(cg.read_ply_vertices(pa), verts)
            read_b = cg.read_ply_vertices(pb)
            for va, vb in zip(verts, read_b):
                for ca, cb in zip(va, vb):
                    self.assertAlmostEqual(ca, cb, places=6)

    def test_rigid_vs_similarity_and_masked_outlier_exclusion(self) -> None:
        # Canonical 6-point "face" + 1 huge outlier representing missing ear/neck boundary
        face = [
            (-1.0, 0.0, 0.0),
            (1.0, 0.0, 0.0),
            (0.0, 1.0, 0.2),
            (0.0, -1.0, 0.1),
            (-0.5, 0.5, 0.3),
            (0.5, 0.5, 0.3),
        ]
        # Scale by 2x, rotate 90 deg around Z, translate by (3, -2, 1)
        scale = 2.0
        tx, ty, tz = 3.0, -2.0, 1.0
        transformed = [(-scale * y + tx, scale * x + ty, scale * z + tz) for x, y, z in face]

        mesh_a = face + [(50.0, 50.0, 50.0)]
        mesh_b = transformed + [(-50.0, -50.0, -50.0)]

        masked_report = cg.compare_meshes(
            mesh_a,
            mesh_b,
            mask_indices_a=[0, 1, 2, 3, 4, 5],
            mask_indices_b=[0, 1, 2, 3, 4, 5],
            mode="repeatability",
            units_are_metric_mm=False,
        )
        sec = masked_report["sections"]
        s1 = sec["1_surface_mesh_comparison"]
        s2 = sec["2_landmarks_and_anatomical_proportions"]
        s3 = sec["3_repeatability"]
        s4 = sec["4_metric_scale_vs_scale_free"]

        self.assertTrue(s1["common_mask_applied"])
        self.assertGreater(s1["rigid"]["distances"]["symmetric_chamfer"], 0.1)
        self.assertAlmostEqual(s1["similarity"]["scale_applied"], scale, places=4)
        self.assertLess(s1["similarity"]["distances"]["symmetric_chamfer"], 1e-4)

        # No landmark mapping passed -> MUST report unavailable
        self.assertEqual(s2["status"], "unavailable")
        self.assertEqual(s2["proportions"], {})

        # Repeatability evaluated cleanly
        self.assertEqual(s3["status"], "evaluated")

        # Metric mm strictly disallowed when uncalibrated
        self.assertFalse(s4["metric_mm_evaluation_allowed"])
        self.assertTrue(s4["scale_free_ratios_allowed"])

    def test_landmarks_computed_only_with_explicit_mapping(self) -> None:
        lm_a = {
            "zygion.l": (-1.0, 0.0, 0.0),
            "zygion.r": (1.0, 0.0, 0.0),
            "nasion": (0.0, 1.0, 0.0),
            "stomion": (0.0, 0.0, 0.0),
        }
        lm_b = {k: (v[0] * 2.5, v[1] * 2.5, v[2] * 2.5) for k, v in lm_a.items()}
        mesh_a = list(lm_a.values())
        mesh_b = list(lm_b.values())
        report = cg.compare_meshes(mesh_a, mesh_b, landmarks_a=lm_a, landmarks_b=lm_b)
        s2 = report["sections"]["2_landmarks_and_anatomical_proportions"]
        self.assertEqual(s2["status"], "computed")
        self.assertAlmostEqual(s2["proportions"]["fwhr_like_zyg_to_upper_face"]["abs_diff"], 0.0, places=5)
        self.assertTrue(s2["proportions"]["fwhr_like_zyg_to_upper_face"]["scale_free"])
        md = cg.render_markdown_report(report)
        self.assertIn("## 1. Surface Mesh Comparison", md)
        self.assertIn("## 2. 3D Landmarks & Anatomical Proportions", md)
        self.assertIn("## 3. Repeatability", md)
        self.assertIn("## 4. Metric Scale vs Scale-Free Proportions", md)


class TestColabNotebook(unittest.TestCase):
    def test_notebook_json_structure_and_workflow_steps(self) -> None:
        nb_path = POC_DIR / "colab_uvfacefusion.ipynb"
        self.assertTrue(nb_path.is_file(), f"Missing notebook: {nb_path}")
        nb = json.loads(nb_path.read_text(encoding="utf-8"))

        self.assertEqual(nb.get("nbformat"), 4)
        self.assertIsInstance(nb.get("nbformat_minor"), int)
        self.assertIsInstance(nb.get("metadata"), dict)
        self.assertEqual(nb["metadata"].get("accelerator"), "GPU")

        cells = nb.get("cells")
        self.assertIsInstance(cells, list)
        self.assertGreaterEqual(len(cells), 6)

        ids = [cell.get("id") for cell in cells]
        self.assertEqual(len(ids), len(set(ids)), "Cell IDs must be unique")

        code_sources: list[str] = []
        for cell in cells:
            self.assertIn(cell.get("cell_type"), ("markdown", "code"))
            self.assertIsInstance(cell.get("metadata"), dict)
            self.assertIsInstance(cell.get("source"), list)
            if cell["cell_type"] == "code":
                self.assertIn("outputs", cell)
                self.assertIn("execution_count", cell)
                code_sources.append("".join(cell["source"]))

        combined = "\n".join(code_sources)
        for token in (
            "nvidia-smi",
            "nvdiffrast",
            "open3d",
            "facer",
            "pixel3dmm",
            "alexnasa/pixel3dmm",
            "uv.ckpt",
            "PIXEL3DMM_CODE_BASE",
            "PIXEL3DMM_PREPROCESSED_DATA",
            "PIXEL3DMM_TRACKING_OUTPUT",
            "pytorch-lightning",
            "hydra-core",
            "trimesh",
            "opencv-python-headless",
            "huggingface_hub",
            "libosmesa6",
            "build-essential",
            "vggt_weights.pt",
            "fusion_net.pth",
            "prepare_views.py",
            "run_uvfacefusion.py",
            "--stage",
            "telemetry.json",
            "result.ply",
            "files.download",
            "/kaggle/working/weights",
            "symlink",
            "TORCH_FORCE_NO_WEIGHTS_ONLY_LOAD",
            "--stream-logs",
            "/kaggle/input",
            "bake_vertex_colors.py",
            "result_colored.ply",
        ):
            self.assertIn(token, combined, f"Missing expected notebook token: {token}")


class TestDockerArtifacts(unittest.TestCase):
    def test_dockerfile_contains_required_apt_libs_and_env_vars(self) -> None:
        dockerfile = POC_DIR / "Dockerfile"
        self.assertTrue(dockerfile.is_file(), f"Missing Dockerfile: {dockerfile}")
        content = dockerfile.read_text(encoding="utf-8")
        for token in (
            "FROM pytorch/pytorch:2.5.1-cuda12.4-cudnn9-devel",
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
            "PIXEL3DMM_CODE_BASE",
            "PIXEL3DMM_PREPROCESSED_DATA",
            "PIXEL3DMM_TRACKING_OUTPUT",
            "nvdiffrast.git@v0.4.0",
        ):
            self.assertIn(token, content, f"Missing Dockerfile token: {token}")

    def test_requirements_poc_contains_verified_packages(self) -> None:
        req = POC_DIR / "requirements-poc.txt"
        self.assertTrue(req.is_file(), f"Missing requirements-poc.txt: {req}")
        lines = {
            line.strip()
            for line in req.read_text(encoding="utf-8").splitlines()
            if line.strip() and not line.strip().startswith("#")
        }
        for pkg in (
            "pytorch-lightning",
            "omegaconf",
            "hydra-core",
            "trimesh",
            "kornia",
            "environs",
            "loguru",
            "tyro",
            "yacs",
            "scikit-learn",
            "plyfile",
            "pandas",
            "libigl",
            "pyfacer",
            "open3d",
            "einops",
            "timm",
            "opencv-python-headless",
            "huggingface_hub",
        ):
            self.assertIn(pkg, lines, f"Missing package in requirements-poc.txt: {pkg}")

    def test_preflight_reports_missing_pixel3dmm_env_vars_and_vram_warning(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp) / "repo"
            views = Path(tmp) / "views"
            views.mkdir(parents=True)
            TestRunUVFaceFusion()._create_fake_repo(repo, with_weights=True)
            for i in range(16):
                (views / f"{i:05d}.png").write_bytes(b"png")

            report_missing = runner.run_preflight(repo, views_dir=views, stage="all", env={})
            self.assertTrue(report_missing.ok)
            self.assertEqual(set(report_missing.missing_env_vars), set(runner.REQUIRED_PIXEL3DMM_ENV_VARS))
            self.assertTrue(any("12056/12288" in note for note in report_missing.notes))

            full_env = {name: "/tmp/x" for name in runner.REQUIRED_PIXEL3DMM_ENV_VARS}
            report_ok = runner.run_preflight(repo, views_dir=views, stage="all", env=full_env)
            self.assertEqual(report_ok.missing_env_vars, [])


if __name__ == "__main__":
    unittest.main()
