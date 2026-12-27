"""Synthetic unit tests for bake_vertex_colors.py (stdlib + optional PIL, no GPU/PyTorch/numpy required)."""

from __future__ import annotations

import json
import struct
import sys
import tempfile
import unittest
import zlib
from pathlib import Path

POC_DIR = Path(__file__).resolve().parent.parent
if str(POC_DIR) not in sys.path:
    sys.path.insert(0, str(POC_DIR))

import bake_vertex_colors as baker  # noqa: E402


def _write_solid_png(path: Path, width: int, height: int, rgb: tuple[int, int, int]) -> None:
    """Write a minimal valid 8-bit RGB PNG using stdlib only."""
    r, g, b = rgb
    raw_rows = b"".join(b"\x00" + bytes([r, g, b]) * width for _ in range(height))

    def _chunk(ctype: bytes, data: bytes) -> bytes:
        crc = zlib.crc32(ctype + data) & 0xFFFFFFFF
        return struct.pack(">I", len(data)) + ctype + data + struct.pack(">I", crc)

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    png = b"\x89PNG\r\n\x1a\n" + _chunk(b"IHDR", ihdr) + _chunk(b"IDAT", zlib.compress(raw_rows)) + _chunk(b"IEND", b"")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(png)


def _write_ascii_mesh_ply(
    path: Path,
    vertices: list[tuple[float, float, float]],
    faces: list[tuple[int, int, int]],
) -> None:
    lines = [
        "ply",
        "format ascii 1.0",
        f"element vertex {len(vertices)}",
        "property float x",
        "property float y",
        "property float z",
        f"element face {len(faces)}",
        "property list uchar int vertex_indices",
        "end_header",
    ]
    for x, y, z in vertices:
        lines.append(f"{x} {y} {z}")
    for a, b, c in faces:
        lines.append(f"3 {a} {b} {c}")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("\n".join(lines) + "\n", encoding="ascii")


def _read_colored_ply_binary(path: Path) -> tuple[list[tuple[int, int, int]], str]:
    raw = path.read_bytes()
    end = raw.find(b"end_header\n")
    assert end > 0
    header = raw[:end].decode("ascii")
    vcount = 0
    for line in header.splitlines():
        if line.startswith("element vertex "):
            vcount = int(line.split()[-1])
    body = raw[end + len(b"end_header\n") :]
    colors = []
    for i in range(vcount):
        _, _, _, r, g, b = struct.unpack_from("<fffBBB", body, i * 15)
        colors.append((r, g, b))
    return colors, header


def _build_prism_mesh() -> tuple[list[tuple[float, float, float]], list[tuple[int, int, int]]]:
    """Build a small front/left/right/back prism facing +Z, -X, +X, and -Z."""
    verts = [
        (-1.0, -1.0, 0.5),  # 0 front-left-bottom
        (1.0, -1.0, 0.5),  # 1 front-right-bottom
        (1.0, 1.0, 0.5),  # 2 front-right-top
        (-1.0, 1.0, 0.5),  # 3 front-left-top
        (-1.0, -1.0, -0.5),  # 4 back-left-bottom
        (1.0, -1.0, -0.5),  # 5 back-right-bottom
        (1.0, 1.0, -0.5),  # 6 back-right-top
        (-1.0, 1.0, -0.5),  # 7 back-left-top
    ]
    faces = [
        (0, 1, 2),
        (0, 2, 3),  # front (+Z)
        (4, 0, 3),
        (4, 3, 7),  # left (-X)
        (1, 5, 6),
        (1, 6, 2),  # right (+X)
        (5, 4, 7),
        (5, 7, 6),  # back (-Z)
    ]
    return verts, faces


class TestBakeVertexColors(unittest.TestCase):
    def test_camera_projection_blends_angle_weighted_colors_and_writes_rgb_ply(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            mesh_path = root / "result.ply"
            views_dir = root / "views"
            out_ply = root / "result_colored.ply"
            report_path = root / "color_report.json"

            # Simple front-facing quad + disconnected back vertex (covered only by diffusion/fallback)
            verts = [
                (-0.5, -0.5, 0.0),
                (0.5, -0.5, 0.0),
                (0.5, 0.5, 0.0),
                (-0.5, 0.5, 0.0),
            ]
            # OpenCV camera with R=I, t=(0,0,3) sits at (0,0,-3) looking toward +Z,
            # so front-facing quad winding produces normal (0, 0, -1).
            faces = [(0, 2, 1), (0, 3, 2)]
            _write_ascii_mesh_ply(mesh_path, verts, faces)

            _write_solid_png(views_dir / "00000.png", 32, 32, (240, 20, 20))  # front red
            _write_solid_png(views_dir / "00001.png", 32, 32, (20, 240, 20))  # angled green

            cameras = {
                "cameras": [
                    {
                        "image": "00000.png",
                        "K": [[32.0, 0.0, 16.0], [0.0, 32.0, 16.0], [0.0, 0.0, 1.0]],
                        "R": [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]],
                        "t": [0.0, 0.0, 3.0],
                    },
                    {
                        "image": "00001.png",
                        "K": [[32.0, 0.0, 16.0], [0.0, 32.0, 16.0], [0.0, 0.0, 1.0]],
                        "R": [[0.7071, 0.0, -0.7071], [0.0, 1.0, 0.0], [0.7071, 0.0, 0.7071]],
                        "t": [0.0, 0.0, 3.0],
                    },
                ]
            }
            cam_path = root / "cameras.json"
            cam_path.write_text(json.dumps(cameras), encoding="utf-8")

            report = baker.bake_mesh_vertex_colors(
                mesh_path=mesh_path,
                views_dir=views_dir,
                cameras_json=cam_path,
                output_ply=out_ply,
                report_json=report_path,
                mode="auto",
                angle_power=2.0,
            )

            self.assertEqual(report["mode_used"], "camera_projection")
            self.assertEqual(report["direct_covered_vertices"], 4)
            self.assertEqual(report["total_coverage_pct"], 100.0)
            self.assertTrue(out_ply.is_file())
            self.assertTrue(report_path.is_file())

            colors, header = _read_colored_ply_binary(out_ply)
            self.assertIn("property uchar red", header)
            self.assertIn("property uchar green", header)
            self.assertIn("property uchar blue", header)
            for r, g, b in colors:
                # Front view faces normal squarely (cos=1.0), angled view ~0.707 -> red > green >> blue
                self.assertGreater(r, g)
                self.assertGreater(g, b)

    def test_uv_map_mode_respects_mask_and_canonical_uvs(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            work_dir = root / "work"
            mv_dir = work_dir / "mv_image"
            uv_dir = work_dir / "uv"
            mask_dir = work_dir / "mask"
            mesh_path = root / "result.ply"
            uv_npy_path = root / "canonical_uvs.npy"

            verts = [
                (-1.0, -1.0, 0.0),
                (1.0, -1.0, 0.0),
                (1.0, 1.0, 0.0),
                (-1.0, 1.0, 0.0),
            ]
            faces = [(0, 1, 2), (0, 2, 3)]
            _write_ascii_mesh_ply(mesh_path, verts, faces)

            # Canonical UVs in [0, 1] (use grid-aligned coordinates so splat/sample stay deterministic)
            baker.save_npy_float32_stdlib(uv_npy_path, (4, 2), [0.25, 0.25, 0.75, 0.25, 0.75, 0.75, 0.25, 0.75])

            _write_solid_png(mv_dir / "00000.png", 16, 16, (30, 120, 230))
            uv_vals: list[float] = []
            mask_vals: list[float] = []
            for y in range(16):
                for x in range(16):
                    u = x / 15.0
                    v = y / 15.0
                    uv_vals.extend([u, v])
                    # Mask out upper-right quadrant (vertex 2 should become diffused from neighbors!)
                    mask_vals.append(0.0 if (u > 0.55 and v > 0.55) else 1.0)
            baker.save_npy_float32_stdlib(uv_dir / "00000_uv.npy", (16, 16, 2), uv_vals)
            baker.save_npy_float32_stdlib(mask_dir / "00000.npy", (16, 16), mask_vals)

            out_ply = root / "result_colored.ply"
            report = baker.bake_mesh_vertex_colors(
                mesh_path=mesh_path,
                work_dir=work_dir,
                canonical_uvs_path=uv_npy_path,
                output_ply=out_ply,
                mode="auto",
            )
            self.assertEqual(report["mode_used"], "uv_map")
            self.assertEqual(report["direct_covered_vertices"], 3)
            self.assertEqual(report["diffused_vertices"], 1)
            self.assertEqual(report["fallback_vertices"], 0)
            colors, _ = _read_colored_ply_binary(out_ply)
            self.assertEqual(len(colors), 4)
            # Every vertex (3 direct + 1 diffused) gets the blue color
            for r, g, b in colors:
                self.assertGreater(b, g)
                self.assertGreater(g, r)

    def test_orthographic_fallback_with_manifest_and_cli_roundtrip(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            mesh_path = root / "result.ply"
            views_dir = root / "views"
            out_ply = root / "result_colored.ply"
            report_path = root / "color_report.json"

            verts, faces = _build_prism_mesh()
            _write_ascii_mesh_ply(mesh_path, verts, faces)

            _write_solid_png(views_dir / "00000.png", 24, 24, (0, 220, 40))  # left (-48°) green
            _write_solid_png(views_dir / "00001.png", 24, 24, (220, 30, 30))  # front (0°) red
            _write_solid_png(views_dir / "00002.png", 24, 24, (30, 60, 230))  # right (+48°) blue

            manifest = {
                "schemaVersion": 1,
                "views": [
                    {"filename": "00000.png", "targetYawDeg": -48},
                    {"filename": "00001.png", "targetYawDeg": 0},
                    {"filename": "00002.png", "targetYawDeg": 48},
                ],
            }
            (views_dir / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")

            rc = baker.main(
                [
                    "--mesh",
                    str(mesh_path),
                    "--views-dir",
                    str(views_dir),
                    "--output-ply",
                    str(out_ply),
                    "--report-json",
                    str(report_path),
                ]
            )
            self.assertEqual(rc, 0)
            self.assertTrue(out_ply.is_file())
            report = json.loads(report_path.read_text(encoding="utf-8"))
            self.assertEqual(report["mode_used"], "orthographic_fallback")
            self.assertEqual(report["total_coverage_pct"], 100.0)
            self.assertGreater(report["direct_covered_vertices"], 0)

            colors, _ = _read_colored_ply_binary(out_ply)
            # Left vertices (x < 0) should lean greener than right vertices (x > 0), which lean bluer.
            left_avg_g = (colors[0][1] + colors[3][1]) / 2.0
            right_avg_g = (colors[1][1] + colors[2][1]) / 2.0
            left_avg_b = (colors[0][2] + colors[3][2]) / 2.0
            right_avg_b = (colors[1][2] + colors[2][2]) / 2.0
            self.assertGreater(left_avg_g, right_avg_g)
            self.assertGreater(right_avg_b, left_avg_b)


if __name__ == "__main__":
    unittest.main()
