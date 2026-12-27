#!/usr/bin/env python3
"""Post-processing vertex-color baker for UVFaceFusion `result.ply`.

Takes an uncolored `result.ply` mesh produced by UVFaceFusion `infer.py` and projects RGB
colors from the 16 input PNG views onto mesh vertices with smooth angle-of-incidence
weighting (`max(0, dot(normal, view_dir)) ** p`), then fills any uncovered regions
(e.g. back of head) via neighbor-graph color diffusion.

Supports three projection modes (`--mode auto|camera|uv_map|orthographic`):
  1. `camera_projection`: explicit camera intrinsics/extrinsics (`cameras.json` or
     `intrinsics.npy` + `extrinsics.npy`), with lightweight z-buffer occlusion guard.
  2. `uv_map`: native UVFaceFusion `work_dir` path using `mv_image/*.png`, `uv/*_uv.npy`,
     optional `mask/*.npy`, and canonical vertex UVs (`assets/canonical_mesh_flame_uvs.npy`
     or PLY vertex UVs). Matches `UVFaceFusion/infer.py` UV splatting coordinates.
  3. `orthographic_fallback`: clean fallback using only `views_dir` PNGs (plus optional
     `manifest.json` yaw/pitch angles) projected orthographically onto the mesh.

Outputs:
  - Standard PLY (`result_colored.ply`) with `uchar red`, `uchar green`, `uchar blue`
    vertex attributes compatible with `apps/web/src/components/results/meshModelLoader.ts`.
  - JSON coverage report (`color_report.json`).

Uses Python stdlib (+ optional `PIL` / `numpy` / `cv2` fast paths when installed) so unit
tests run without GPU, PyTorch, OpenCV, or model weights.
"""

from __future__ import annotations

import argparse
import ast
import json
import math
import struct
import sys
import zlib
from collections import deque
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, Iterable, List, Optional, Sequence, Tuple

Vec3 = Tuple[float, float, float]
Vec2 = Tuple[float, float]
RgbU8 = Tuple[int, int, int]

SUPPORTED_IMAGE_EXTS = (".png", ".jpg", ".jpeg", ".webp", ".bmp")
FALLBACK_CLAY_RGB: RgbU8 = (210, 198, 188)

_PLY_TYPE_MAP = {
    "char": ("b", 1),
    "int8": ("b", 1),
    "uchar": ("B", 1),
    "uint8": ("B", 1),
    "short": ("h", 2),
    "int16": ("h", 2),
    "ushort": ("H", 2),
    "uint16": ("H", 2),
    "int": ("i", 4),
    "int32": ("i", 4),
    "uint": ("I", 4),
    "uint32": ("I", 4),
    "float": ("f", 4),
    "float32": ("f", 4),
    "double": ("d", 8),
    "float64": ("d", 8),
}


@dataclass
class PlyMesh:
    vertices: List[Vec3]
    faces: List[Tuple[int, int, int]]
    normals: Optional[List[Vec3]] = None
    uvs: Optional[List[Vec2]] = None


@dataclass
class RgbImage:
    width: int
    height: int
    # Packed RGB bytes (length == width * height * 3)
    data: bytes

    def sample_rgb01(self, x: float, y: float) -> Tuple[float, float, float]:
        """Bilinear sample in [0, 1] RGB at pixel coordinates (x, y)."""
        w, h = self.width, self.height
        if w <= 0 or h <= 0:
            return (0.0, 0.0, 0.0)
        cx = min(max(x, 0.0), float(w - 1))
        cy = min(max(y, 0.0), float(h - 1))
        x0 = int(math.floor(cx))
        y0 = int(math.floor(cy))
        x1 = min(x0 + 1, w - 1)
        y1 = min(y0 + 1, h - 1)
        fx = cx - x0
        fy = cy - y0
        buf = self.data
        stride = w * 3
        i00 = y0 * stride + x0 * 3
        i10 = y0 * stride + x1 * 3
        i01 = y1 * stride + x0 * 3
        i11 = y1 * stride + x1 * 3
        w00 = (1.0 - fx) * (1.0 - fy)
        w10 = fx * (1.0 - fy)
        w01 = (1.0 - fx) * fy
        w11 = fx * fy
        inv = 1.0 / 255.0
        r = (buf[i00] * w00 + buf[i10] * w10 + buf[i01] * w01 + buf[i11] * w11) * inv
        g = (buf[i00 + 1] * w00 + buf[i10 + 1] * w10 + buf[i01 + 1] * w01 + buf[i11 + 1] * w11) * inv
        b = (buf[i00 + 2] * w00 + buf[i10 + 2] * w10 + buf[i01 + 2] * w01 + buf[i11 + 2] * w11) * inv
        return (r, g, b)


@dataclass
class SimpleArray:
    """Minimal stdlib-parsed NPY container when numpy is unavailable."""

    shape: Tuple[int, ...]
    data: List[float]

    def at(self, *indices: int) -> float:
        offset = 0
        stride = 1
        for dim, idx in zip(reversed(self.shape), reversed(indices)):
            offset += idx * stride
            stride *= dim
        return self.data[offset]


@dataclass
class CameraSpec:
    image_path: Path
    k_mat: List[List[float]]  # 3x3
    r_mat: List[List[float]]  # 3x3 world -> cam
    t_vec: Vec3  # 3 world -> cam
    mask_path: Optional[Path] = None


# ---------------------------------------------------------------------------
# Vector math helpers (stdlib)
# ---------------------------------------------------------------------------


def _dot3(a: Vec3, b: Vec3) -> float:
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def _sub3(a: Vec3, b: Vec3) -> Vec3:
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def _cross3(a: Vec3, b: Vec3) -> Vec3:
    return (
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    )


def _norm3(v: Vec3) -> float:
    return math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2])


def _normalize3(v: Vec3, fallback: Vec3 = (0.0, 0.0, 1.0)) -> Vec3:
    length = _norm3(v)
    if length <= 1e-8 or not math.isfinite(length):
        return fallback
    return (v[0] / length, v[1] / length, v[2] / length)


def _mat3_mul_vec(m: Sequence[Sequence[float]], v: Vec3) -> Vec3:
    return (
        m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
        m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
        m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
    )


def _mat3_t_mul_vec(m: Sequence[Sequence[float]], v: Vec3) -> Vec3:
    return (
        m[0][0] * v[0] + m[1][0] * v[1] + m[2][0] * v[2],
        m[0][1] * v[0] + m[1][1] * v[1] + m[2][1] * v[2],
        m[0][2] * v[0] + m[1][2] * v[1] + m[2][2] * v[2],
    )


# ---------------------------------------------------------------------------
# PLY Reader / Writer
# ---------------------------------------------------------------------------


def read_ply_mesh(path: Path) -> PlyMesh:
    """Read ASCII or binary_little_endian PLY vertices, faces, optional normals and UVs."""
    raw = path.read_bytes()
    header_end = raw.find(b"end_header\n")
    eol_len = 11
    if header_end < 0:
        header_end = raw.find(b"end_header\r\n")
        eol_len = 12
    if header_end < 0:
        raise ValueError(f"Invalid PLY file (missing end_header): {path}")

    header_text = raw[:header_end].decode("ascii", errors="strict")
    lines = header_text.splitlines()
    if not lines or lines[0].strip() != "ply":
        raise ValueError(f"Invalid PLY header: {path}")

    fmt: Optional[str] = None
    elements: List[Tuple[str, int, List[Tuple[str, ...]]]] = []
    cur_name: Optional[str] = None
    cur_count = 0
    cur_props: List[Tuple[str, ...]] = []

    for line in lines[1:]:
        parts = line.strip().split()
        if not parts or parts[0] in ("comment", "obj_info"):
            continue
        if parts[0] == "format":
            fmt = parts[1]
        elif parts[0] == "element":
            if cur_name is not None:
                elements.append((cur_name, cur_count, cur_props))
            cur_name = parts[1]
            cur_count = int(parts[2])
            cur_props = []
        elif parts[0] == "property" and cur_name is not None:
            cur_props.append(tuple(parts[1:]))
    if cur_name is not None:
        elements.append((cur_name, cur_count, cur_props))

    if fmt not in ("ascii", "binary_little_endian"):
        raise ValueError(f"Unsupported PLY format '{fmt}' in {path}")

    vertex_el = next((el for el in elements if el[0] == "vertex"), None)
    if vertex_el is None or vertex_el[1] <= 0:
        raise ValueError(f"PLY file has no vertices: {path}")

    v_props = vertex_el[2]
    v_prop_names = [p[-1].lower() for p in v_props]
    try:
        ix, iy, iz = v_prop_names.index("x"), v_prop_names.index("y"), v_prop_names.index("z")
    except ValueError as exc:
        raise ValueError(f"PLY vertex section must contain x, y, z properties: {path}") from exc

    inx = v_prop_names.index("nx") if "nx" in v_prop_names else -1
    iny = v_prop_names.index("ny") if "ny" in v_prop_names else -1
    inz = v_prop_names.index("nz") if "nz" in v_prop_names else -1
    has_normals = inx >= 0 and iny >= 0 and inz >= 0

    def _find_prop(candidates: Sequence[str]) -> int:
        for cand in candidates:
            if cand in v_prop_names:
                return v_prop_names.index(cand)
        return -1

    iu = _find_prop(("s", "u", "texture_u"))
    iv = _find_prop(("t", "v", "texture_v"))
    has_uvs = iu >= 0 and iv >= 0

    body = raw[header_end + eol_len :]
    vertices: List[Vec3] = []
    normals: Optional[List[Vec3]] = [] if has_normals else None
    uvs: Optional[List[Vec2]] = [] if has_uvs else None
    faces: List[Tuple[int, int, int]] = []

    if fmt == "ascii":
        body_lines = [ln.strip() for ln in body.decode("ascii").splitlines() if ln.strip()]
        cursor = 0
        for name, count, _ in elements:
            if name == "vertex":
                for _ in range(count):
                    if cursor >= len(body_lines):
                        raise ValueError(f"Truncated ASCII PLY vertex section: {path}")
                    cols = body_lines[cursor].split()
                    cursor += 1
                    vertices.append((float(cols[ix]), float(cols[iy]), float(cols[iz])))
                    if normals is not None:
                        normals.append((float(cols[inx]), float(cols[iny]), float(cols[inz])))
                    if uvs is not None:
                        uvs.append((float(cols[iu]), float(cols[iv])))
            elif name == "face":
                vcount = len(vertices)
                for _ in range(count):
                    if cursor >= len(body_lines):
                        break
                    cols = body_lines[cursor].split()
                    cursor += 1
                    n = int(cols[0])
                    if n >= 3 and len(cols) >= n + 1:
                        v0 = int(cols[1])
                        for k in range(2, n):
                            v1 = int(cols[k])
                            v2 = int(cols[k + 1])
                            if 0 <= v0 < vcount and 0 <= v1 < vcount and 0 <= v2 < vcount:
                                faces.append((v0, v1, v2))
            else:
                cursor += count
    else:
        offset = 0
        for name, count, props in elements:
            if name == "vertex":
                has_list = any(p[0] == "list" for p in props)
                if not has_list:
                    fmt_chars = ["<"]
                    stride = 0
                    for p in props:
                        ch, sz = _PLY_TYPE_MAP[p[0]]
                        fmt_chars.append(ch)
                        stride += sz
                    struct_fmt = "".join(fmt_chars)
                    for _ in range(count):
                        vals = struct.unpack_from(struct_fmt, body, offset)
                        offset += stride
                        vertices.append((float(vals[ix]), float(vals[iy]), float(vals[iz])))
                        if normals is not None:
                            normals.append((float(vals[inx]), float(vals[iny]), float(vals[inz])))
                        if uvs is not None:
                            uvs.append((float(vals[iu]), float(vals[iv])))
                else:
                    for _ in range(count):
                        row: List[float] = []
                        for p in props:
                            if p[0] == "list":
                                cch, csz = _PLY_TYPE_MAP[p[1]]
                                ech, esz = _PLY_TYPE_MAP[p[2]]
                                ln = struct.unpack_from("<" + cch, body, offset)[0]
                                offset += csz + ln * esz
                                row.append(0.0)
                            else:
                                ch, sz = _PLY_TYPE_MAP[p[0]]
                                row.append(float(struct.unpack_from("<" + ch, body, offset)[0]))
                                offset += sz
                        vertices.append((row[ix], row[iy], row[iz]))
                        if normals is not None:
                            normals.append((row[inx], row[iny], row[inz]))
                        if uvs is not None:
                            uvs.append((row[iu], row[iv]))
            elif name == "face":
                vcount = len(vertices)
                for _ in range(count):
                    for p in props:
                        if p[0] == "list":
                            cch, csz = _PLY_TYPE_MAP[p[1]]
                            ech, esz = _PLY_TYPE_MAP[p[2]]
                            ln = struct.unpack_from("<" + cch, body, offset)[0]
                            offset += csz
                            if ln >= 3 and p[3] in ("vertex_indices", "vertex_index"):
                                idx_vals = struct.unpack_from(f"<{ln}{ech}", body, offset)
                                v0 = int(idx_vals[0])
                                for k in range(2, ln):
                                    v1 = int(idx_vals[k - 1])
                                    v2 = int(idx_vals[k])
                                    if 0 <= v0 < vcount and 0 <= v1 < vcount and 0 <= v2 < vcount:
                                        faces.append((v0, v1, v2))
                            offset += ln * esz
                        else:
                            _, sz = _PLY_TYPE_MAP[p[0]]
                            offset += sz
            else:
                for _ in range(count):
                    for p in props:
                        if p[0] == "list":
                            cch, csz = _PLY_TYPE_MAP[p[1]]
                            _, esz = _PLY_TYPE_MAP[p[2]]
                            ln = struct.unpack_from("<" + cch, body, offset)[0]
                            offset += csz + ln * esz
                        else:
                            _, sz = _PLY_TYPE_MAP[p[0]]
                            offset += sz

    return PlyMesh(vertices=vertices, faces=faces, normals=normals, uvs=uvs)


def write_colored_ply(
    path: Path,
    vertices: Sequence[Vec3],
    faces: Sequence[Tuple[int, int, int]],
    colors_u8: Sequence[RgbU8],
    binary: bool = True,
) -> None:
    """Write standard PLY mesh with `uchar red/green/blue` vertex colors."""
    if len(vertices) != len(colors_u8):
        raise ValueError("vertices and colors_u8 must have identical length")
    path.parent.mkdir(parents=True, exist_ok=True)
    header_lines = [
        "ply",
        f"format {'binary_little_endian' if binary else 'ascii'} 1.0",
        "comment Baked vertex colors by experiments/recon3d-poc/bake_vertex_colors.py",
        f"element vertex {len(vertices)}",
        "property float x",
        "property float y",
        "property float z",
        "property uchar red",
        "property uchar green",
        "property uchar blue",
        f"element face {len(faces)}",
        "property list uchar int vertex_indices",
        "end_header",
    ]
    if binary:
        header = ("\n".join(header_lines) + "\n").encode("ascii")
        v_buf = bytearray(len(vertices) * 15)
        for i, ((x, y, z), (r, g, b)) in enumerate(zip(vertices, colors_u8)):
            struct.pack_into("<fffBBB", v_buf, i * 15, float(x), float(y), float(z), int(r), int(g), int(b))
        f_buf = bytearray(len(faces) * 13)
        for i, (a, b, c) in enumerate(faces):
            struct.pack_into("<Biii", f_buf, i * 13, 3, int(a), int(b), int(c))
        path.write_bytes(header + bytes(v_buf) + bytes(f_buf))
    else:
        lines = list(header_lines)
        for (x, y, z), (r, g, b) in zip(vertices, colors_u8):
            lines.append(f"{x:.6f} {y:.6f} {z:.6f} {int(r)} {int(g)} {int(b)}")
        for a, b, c in faces:
            lines.append(f"3 {int(a)} {int(b)} {int(c)}")
        path.write_text("\n".join(lines) + "\n", encoding="ascii")


def compute_vertex_normals(vertices: Sequence[Vec3], faces: Sequence[Tuple[int, int, int]]) -> List[Vec3]:
    """Compute smooth area-weighted unit vertex normals."""
    accum = [[0.0, 0.0, 0.0] for _ in range(len(vertices))]
    for a, b, c in faces:
        va, vb, vc = vertices[a], vertices[b], vertices[c]
        fn = _cross3(_sub3(vb, va), _sub3(vc, va))
        for idx in (a, b, c):
            accum[idx][0] += fn[0]
            accum[idx][1] += fn[1]
            accum[idx][2] += fn[2]
    return [_normalize3((nx, ny, nz), fallback=(0.0, 0.0, 1.0)) for nx, ny, nz in accum]


def build_adjacency(vertex_count: int, faces: Sequence[Tuple[int, int, int]]) -> List[List[int]]:
    sets: List[set[int]] = [set() for _ in range(vertex_count)]
    for a, b, c in faces:
        sets[a].add(b)
        sets[a].add(c)
        sets[b].add(a)
        sets[b].add(c)
        sets[c].add(a)
        sets[c].add(b)
    return [sorted(s) for s in sets]


# ---------------------------------------------------------------------------
# Pure-Python + optional PIL/cv2/numpy I/O helpers
# ---------------------------------------------------------------------------


def _paeth_predictor(a: int, b: int, c: int) -> int:
    p = a + b - c
    pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
    if pa <= pb and pa <= pc:
        return a
    if pb <= pc:
        return b
    return c


def _read_png_stdlib(path: Path) -> RgbImage:
    """Minimal pure-Python decoder for non-interlaced 8-bit RGB/RGBA/Grayscale PNGs."""
    raw = path.read_bytes()
    if raw[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError(f"Unsupported or invalid PNG file: {path}")
    pos = 8
    width = height = bit_depth = color_type = interlace = 0
    idat = bytearray()
    while pos + 8 <= len(raw):
        length = struct.unpack_from(">I", raw, pos)[0]
        ctype = raw[pos + 4 : pos + 8]
        data = raw[pos + 8 : pos + 8 + length]
        pos += 12 + length
        if ctype == b"IHDR":
            width, height, bit_depth, color_type, _, _, interlace = struct.unpack(">IIBBBBB", data)
        elif ctype == b"IDAT":
            idat.extend(data)
        elif ctype == b"IEND":
            break
    if bit_depth != 8 or interlace != 0 or color_type not in (0, 2, 6):
        raise ValueError(
            f"Unsupported PNG variant in {path} (bit_depth={bit_depth}, color_type={color_type}, interlace={interlace})"
        )
    bpp = {0: 1, 2: 3, 6: 4}[color_type]
    stride = width * bpp
    decompressed = zlib.decompress(bytes(idat))
    prev = bytearray(stride)
    out = bytearray(width * height * 3)
    src_off = 0
    for y in range(height):
        ftype = decompressed[src_off]
        src_off += 1
        row = bytearray(decompressed[src_off : src_off + stride])
        src_off += stride
        if ftype == 1:  # Sub
            for i in range(bpp, stride):
                row[i] = (row[i] + row[i - bpp]) & 0xFF
        elif ftype == 2:  # Up
            for i in range(stride):
                row[i] = (row[i] + prev[i]) & 0xFF
        elif ftype == 3:  # Average
            for i in range(stride):
                left = row[i - bpp] if i >= bpp else 0
                row[i] = (row[i] + ((left + prev[i]) >> 1)) & 0xFF
        elif ftype == 4:  # Paeth
            for i in range(stride):
                left = row[i - bpp] if i >= bpp else 0
                up = prev[i]
                up_left = prev[i - bpp] if i >= bpp else 0
                row[i] = (row[i] + _paeth_predictor(left, up, up_left)) & 0xFF
        prev = row
        dst_row = y * width * 3
        if color_type == 2:
            out[dst_row : dst_row + width * 3] = row
        elif color_type == 6:
            for x in range(width):
                out[dst_row + x * 3 : dst_row + x * 3 + 3] = row[x * 4 : x * 4 + 3]
        else:
            for x in range(width):
                val = row[x]
                out[dst_row + x * 3] = val
                out[dst_row + x * 3 + 1] = val
                out[dst_row + x * 3 + 2] = val
    return RgbImage(width=width, height=height, data=bytes(out))


def load_rgb_image(path: Path) -> RgbImage:
    """Load an image as packed 8-bit RGB bytes using PIL, cv2, or pure-Python PNG fallback."""
    try:
        from PIL import Image  # type: ignore

        with Image.open(path) as img:
            rgb = img.convert("RGB")
            w, h = rgb.size
            return RgbImage(width=w, height=h, data=rgb.tobytes())
    except ImportError:
        pass
    try:
        import cv2  # type: ignore

        bgr = cv2.imread(str(path), cv2.IMREAD_COLOR)
        if bgr is None:
            raise ValueError(f"Failed to read image with cv2: {path}")
        rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
        h, w = rgb.shape[:2]
        return RgbImage(width=w, height=h, data=rgb.tobytes())
    except ImportError:
        pass
    return _read_png_stdlib(path)


def save_npy_float32_stdlib(path: Path, shape: Tuple[int, ...], values: Sequence[float]) -> None:
    """Write a minimal v1.0 C-order little-endian float32 .npy file (useful in stdlib tests)."""
    path.parent.mkdir(parents=True, exist_ok=True)
    header_dict = f"{{'descr': '<f4', 'fortran_order': False, 'shape': {tuple(shape)!r}, }}"
    header_bytes = header_dict.encode("latin1")
    # Total prefix (10 bytes + header + newline) must be divisible by 64.
    pad_len = (64 - ((10 + len(header_bytes) + 1) % 64)) % 64
    padded = header_bytes + (b" " * pad_len) + b"\n"
    prefix = b"\x93NUMPY\x01\x00" + struct.pack("<H", len(padded)) + padded
    payload = struct.pack(f"<{len(values)}f", *[float(v) for v in values])
    path.write_bytes(prefix + payload)


def load_npy_simple(path: Path) -> SimpleArray:
    """Load standard C-order numeric .npy v1.0/v2.0 arrays as floats (uses numpy if installed)."""
    try:
        import numpy as np  # type: ignore

        arr = np.load(str(path))
        return SimpleArray(shape=tuple(int(d) for d in arr.shape), data=[float(x) for x in arr.reshape(-1)])
    except ImportError:
        pass

    raw = path.read_bytes()
    if raw[:6] != b"\x93NUMPY":
        raise ValueError(f"Invalid .npy magic header: {path}")
    major, minor = raw[6], raw[7]
    if major == 1:
        hlen = struct.unpack_from("<H", raw, 8)[0]
        header_off = 10
    elif major in (2, 3):
        hlen = struct.unpack_from("<I", raw, 8)[0]
        header_off = 12
    else:
        raise ValueError(f"Unsupported .npy version {major}.{minor}: {path}")
    meta = ast.literal_eval(raw[header_off : header_off + hlen].decode("latin1").strip())
    if meta.get("fortran_order"):
        raise ValueError(f"Fortran-order .npy requires numpy: {path}")
    descr = str(meta["descr"])
    shape = tuple(int(d) for d in meta["shape"])
    count = 1
    for d in shape:
        count *= d
    data_off = header_off + hlen
    dtype_map = {
        "<f4": "f",
        "|f4": "f",
        "<f8": "d",
        "|f8": "d",
        "<i4": "i",
        "<u1": "B",
        "|u1": "B",
        "|b1": "?",
        "<b1": "?",
    }
    if descr not in dtype_map:
        raise ValueError(f"Unsupported .npy dtype '{descr}' without numpy: {path}")
    fmt = f"<{count}{dtype_map[descr]}"
    vals = struct.unpack_from(fmt, raw, data_off)
    return SimpleArray(shape=shape, data=[float(v) for v in vals])


def _try_load_numpy_array(path: Path):
    try:
        import numpy as np  # type: ignore

        return np.load(str(path))
    except ImportError:
        return None


def _list_images(folder: Path) -> List[Path]:
    if not folder.is_dir():
        return []
    return sorted(p for p in folder.iterdir() if p.is_file() and p.suffix.lower() in SUPPORTED_IMAGE_EXTS)


def _load_manifest_poses(candidates: Sequence[Path]) -> Dict[str, Tuple[float, float]]:
    """Extract per-image (yaw_deg, pitch_deg) from Capture16 or prepare_views.py manifest.json."""
    poses: Dict[str, Tuple[float, float]] = {}
    for manifest_path in candidates:
        if not manifest_path.is_file():
            continue
        try:
            payload = json.loads(manifest_path.read_text(encoding="utf-8"))
        except Exception:
            continue
        # Capture16 schema
        for entry in payload.get("views", []) if isinstance(payload, dict) else []:
            fname = entry.get("filename")
            if not isinstance(fname, str):
                continue
            stem = Path(fname).stem
            measured = entry.get("measuredPose") or {}
            yaw = measured.get("yaw", entry.get("targetYawDeg"))
            pitch = measured.get("pitch", 0.0)
            if isinstance(yaw, (int, float)) and math.isfinite(yaw):
                p = float(pitch) if isinstance(pitch, (int, float)) and math.isfinite(pitch) else 0.0
                poses[stem] = (float(yaw), p)
        # prepare_views.py schema
        for entry in payload.get("items", []) if isinstance(payload, dict) else []:
            fname = entry.get("output")
            if not isinstance(fname, str):
                continue
            stem = Path(fname).stem
            yaw = entry.get("yaw_deg")
            pitch = entry.get("pitch_deg", 0.0)
            if isinstance(yaw, (int, float)) and math.isfinite(yaw):
                p = float(pitch) if isinstance(pitch, (int, float)) and math.isfinite(pitch) else 0.0
                poses[stem] = (float(yaw), p)
        if poses:
            break
    return poses


def _resolve_mask_path(work_dir: Optional[Path], stem: str) -> Optional[Path]:
    if work_dir is None:
        return None
    p = work_dir / "mask" / f"{stem}.npy"
    return p if p.is_file() else None


def _sample_mask(mask_arr: Optional[SimpleArray], x: float, y: float, img_w: int, img_h: int) -> float:
    if mask_arr is None or len(mask_arr.shape) != 2:
        return 1.0
    mh, mw = mask_arr.shape
    mx = min(mw - 1, max(0, int(round(x * (mw - 1) / max(1, img_w - 1)))))
    my = min(mh - 1, max(0, int(round(y * (mh - 1) / max(1, img_h - 1)))))
    return mask_arr.at(my, mx)


# ---------------------------------------------------------------------------
# Camera loading
# ---------------------------------------------------------------------------


def _parse_extrinsic(ext: Sequence[Sequence[float]]) -> Tuple[List[List[float]], Vec3]:
    if len(ext) not in (3, 4) or any(len(row) != 4 for row in ext):
        raise ValueError("Extrinsic matrix must be 3x4 or 4x4")
    r_mat = [[float(ext[r][c]) for c in range(3)] for r in range(3)]
    t_vec = (float(ext[0][3]), float(ext[1][3]), float(ext[2][3]))
    return r_mat, t_vec


def load_camera_specs(
    views_dir: Path,
    work_dir: Optional[Path],
    cameras_json: Optional[Path],
) -> List[CameraSpec]:
    """Load explicit camera parameters from cameras.json or extrinsics.npy/intrinsics.npy."""
    images = _list_images(views_dir)
    if not images and work_dir is not None:
        images = _list_images(work_dir / "mv_image")
    by_name = {p.name: p for p in images}
    by_stem = {p.stem: p for p in images}

    json_candidates: List[Path] = []
    if cameras_json is not None:
        json_candidates.append(cameras_json)
    if work_dir is not None:
        json_candidates.append(work_dir / "cameras.json")

    for jp in json_candidates:
        if not jp.is_file():
            continue
        raw = json.loads(jp.read_text(encoding="utf-8"))
        entries: List[Tuple[Optional[str], dict]] = []
        if isinstance(raw, list):
            for item in raw:
                if isinstance(item, dict):
                    entries.append((item.get("image") or item.get("filename"), item))
        elif isinstance(raw, dict):
            if isinstance(raw.get("cameras"), list):
                for item in raw["cameras"]:
                    entries.append((item.get("image") or item.get("filename"), item))
            elif isinstance(raw.get("views"), list):
                for item in raw["views"]:
                    entries.append((item.get("image") or item.get("filename"), item))
            else:
                for k, v in raw.items():
                    if isinstance(v, dict):
                        entries.append((k, v))

        specs: List[CameraSpec] = []
        for idx, (img_key, item) in enumerate(entries):
            img_path: Optional[Path] = None
            if isinstance(img_key, str):
                candidate = Path(img_key)
                if candidate.is_file():
                    img_path = candidate
                elif candidate.name in by_name:
                    img_path = by_name[candidate.name]
                elif candidate.stem in by_stem:
                    img_path = by_stem[candidate.stem]
                elif (views_dir / candidate.name).is_file():
                    img_path = views_dir / candidate.name
                elif work_dir is not None and (work_dir / "mv_image" / candidate.name).is_file():
                    img_path = work_dir / "mv_image" / candidate.name
            elif idx < len(images):
                img_path = images[idx]
            if img_path is None:
                continue

            k_raw = item.get("K") or item.get("intrinsic") or item.get("intrinsics")
            if k_raw is None:
                continue
            k_mat = [[float(k_raw[r][c]) for c in range(3)] for r in range(3)]

            if "extrinsic" in item or "extrinsics" in item:
                ext_raw = item.get("extrinsic") or item.get("extrinsics")
                r_mat, t_vec = _parse_extrinsic(ext_raw)
            elif "R" in item and "t" in item:
                r_raw = item["R"]
                t_raw = item["t"]
                r_mat = [[float(r_raw[r][c]) for c in range(3)] for r in range(3)]
                t_vec = (float(t_raw[0]), float(t_raw[1]), float(t_raw[2]))
            else:
                continue

            specs.append(
                CameraSpec(
                    image_path=img_path,
                    k_mat=k_mat,
                    r_mat=r_mat,
                    t_vec=t_vec,
                    mask_path=_resolve_mask_path(work_dir, img_path.stem),
                )
            )
        if specs:
            return specs

    # Check extrinsics.npy + intrinsics.npy inside work_dir
    if work_dir is not None:
        ext_npy = work_dir / "extrinsics.npy"
        int_npy = work_dir / "intrinsics.npy"
        if ext_npy.is_file() and int_npy.is_file() and images:
            ext_arr = load_npy_simple(ext_npy)
            int_arr = load_npy_simple(int_npy)
            if len(ext_arr.shape) == 3 and len(int_arr.shape) == 3 and ext_arr.shape[0] == int_arr.shape[0]:
                specs = []
                count = min(ext_arr.shape[0], len(images))
                for i in range(count):
                    k_mat = [[int_arr.at(i, r, c) for c in range(3)] for r in range(3)]
                    ext_rows = [[ext_arr.at(i, r, c) for c in range(4)] for r in range(ext_arr.shape[1])]
                    r_mat, t_vec = _parse_extrinsic(ext_rows)
                    specs.append(
                        CameraSpec(
                            image_path=images[i],
                            k_mat=k_mat,
                            r_mat=r_mat,
                            t_vec=t_vec,
                            mask_path=_resolve_mask_path(work_dir, images[i].stem),
                        )
                    )
                if specs:
                    return specs
    return []


# ---------------------------------------------------------------------------
# Color accumulation & hole diffusion
# ---------------------------------------------------------------------------


def _finalize_colors_with_diffusion(
    vertices: Sequence[Vec3],
    faces: Sequence[Tuple[int, int, int]],
    r_acc: Sequence[float],
    g_acc: Sequence[float],
    b_acc: Sequence[float],
    w_acc: Sequence[float],
    max_diffuse_iters: int = 24,
) -> Tuple[List[RgbU8], int, int, int]:
    """Normalize accumulated RGB, diffuse into uncovered neighbors, and apply fallback clay."""
    n = len(vertices)
    covered = [w > 1e-8 for w in w_acc]
    rgb_f: List[List[float]] = [
        [r_acc[i] / w_acc[i], g_acc[i] / w_acc[i], b_acc[i] / w_acc[i]] if covered[i] else [0.0, 0.0, 0.0]
        for i in range(n)
    ]
    direct_count = sum(1 for c in covered if c)
    diffused_count = 0

    if direct_count < n and direct_count > 0 and faces:
        adj = build_adjacency(n, faces)
        frontier = deque(i for i in range(n) if not covered[i])
        for _ in range(max_diffuse_iters):
            if not frontier:
                break
            updates: List[Tuple[int, float, float, float]] = []
            still_missing: deque[int] = deque()
            for idx in frontier:
                nbrs = [j for j in adj[idx] if covered[j]]
                if nbrs:
                    mr = sum(rgb_f[j][0] for j in nbrs) / len(nbrs)
                    mg = sum(rgb_f[j][1] for j in nbrs) / len(nbrs)
                    mb = sum(rgb_f[j][2] for j in nbrs) / len(nbrs)
                    updates.append((idx, mr, mg, mb))
                else:
                    still_missing.append(idx)
            if not updates:
                break
            for idx, mr, mg, mb in updates:
                rgb_f[idx][0] = mr
                rgb_f[idx][1] = mg
                rgb_f[idx][2] = mb
                covered[idx] = True
                diffused_count += 1
            frontier = still_missing

    fallback_count = n - direct_count - diffused_count
    out_u8: List[RgbU8] = []
    for i in range(n):
        if covered[i]:
            out_u8.append(
                (
                    min(255, max(0, int(round(rgb_f[i][0] * 255.0)))),
                    min(255, max(0, int(round(rgb_f[i][1] * 255.0)))),
                    min(255, max(0, int(round(rgb_f[i][2] * 255.0)))),
                )
            )
        else:
            out_u8.append(FALLBACK_CLAY_RGB)
    return out_u8, direct_count, diffused_count, fallback_count


def _build_report(
    mode_used: str,
    vertex_count: int,
    face_count: int,
    direct_count: int,
    diffused_count: int,
    fallback_count: int,
    view_contrib_counts: Sequence[int],
    per_view_stats: List[dict],
    angle_power: float,
    min_cos: float,
    warnings: List[str],
) -> dict:
    direct_pct = round(100.0 * direct_count / max(1, vertex_count), 2)
    total_pct = round(100.0 * (direct_count + diffused_count) / max(1, vertex_count), 2)
    mean_views = round(sum(view_contrib_counts) / max(1, direct_count), 2) if direct_count > 0 else 0.0
    return {
        "schema_version": 1,
        "mode_used": mode_used,
        "vertex_count": vertex_count,
        "face_count": face_count,
        "direct_covered_vertices": direct_count,
        "diffused_vertices": diffused_count,
        "fallback_vertices": fallback_count,
        "direct_coverage_pct": direct_pct,
        "total_coverage_pct": total_pct,
        "mean_contributing_views_per_vertex": mean_views,
        "angle_power": angle_power,
        "min_cos": min_cos,
        "per_view_contributions": per_view_stats,
        "warnings": warnings,
    }


def _yaw_pitch_to_basis(yaw_deg: float, pitch_deg: float) -> Tuple[Vec3, Vec3, Vec3]:
    """Return (view_dir, screen_right, screen_up) for a camera orbiting a +Z-facing head."""
    yr = math.radians(yaw_deg)
    pr = math.radians(pitch_deg)
    cy, sy = math.cos(yr), math.sin(yr)
    cp, sp = math.cos(pr), math.sin(pr)
    view_dir = _normalize3((sy * cp, sp, cy * cp))
    right = _normalize3((cy, 0.0, -sy))
    up = _normalize3((-sy * sp, cp, -cy * sp))
    return view_dir, right, up


# ---------------------------------------------------------------------------
# Baking engines
# ---------------------------------------------------------------------------


def bake_camera_projection(
    mesh: PlyMesh,
    normals: Sequence[Vec3],
    cameras: Sequence[CameraSpec],
    angle_power: float = 2.0,
    min_cos: float = 0.02,
    mask_threshold: float = 0.5,
) -> Tuple[List[RgbU8], dict]:
    """Project vertex RGB from explicit calibrated cameras with z-buffer occlusion guard."""
    n = len(mesh.vertices)
    r_acc = [0.0] * n
    g_acc = [0.0] * n
    b_acc = [0.0] * n
    w_acc = [0.0] * n
    contrib_counts = [0] * n
    per_view: List[dict] = []
    warnings: List[str] = []

    xs = [v[0] for v in mesh.vertices]
    ys = [v[1] for v in mesh.vertices]
    zs = [v[2] for v in mesh.vertices]
    diag = math.sqrt((max(xs) - min(xs)) ** 2 + (max(ys) - min(ys)) ** 2 + (max(zs) - min(zs)) ** 2)
    z_eps = max(0.025 * diag, 1e-3)

    for cam in cameras:
        img = load_rgb_image(cam.image_path)
        mask_arr = load_npy_simple(cam.mask_path) if cam.mask_path is not None else None
        cam_center = _mat3_t_mul_vec(cam.r_mat, (-cam.t_vec[0], -cam.t_vec[1], -cam.t_vec[2]))
        fx, fy = cam.k_mat[0][0], cam.k_mat[1][1]
        cx, cy = cam.k_mat[0][2], cam.k_mat[1][2]

        # Pass 1: lightweight per-pixel z-buffer (in image pixels)
        zbuf: Dict[Tuple[int, int], float] = {}
        projected: List[Optional[Tuple[float, float, float, float]]] = [None] * n
        for i, v in enumerate(mesh.vertices):
            xc, yc, zc = _mat3_mul_vec(cam.r_mat, v)
            xc += cam.t_vec[0]
            yc += cam.t_vec[1]
            zc += cam.t_vec[2]
            if zc <= 1e-6:
                continue
            u = fx * (xc / zc) + cx
            v_px = fy * (yc / zc) + cy
            if u < 0.0 or u > img.width - 1 or v_px < 0.0 or v_px > img.height - 1:
                continue
            view_dir = _normalize3(_sub3(cam_center, v))
            cos_theta = _dot3(normals[i], view_dir)
            if cos_theta < min_cos:
                continue
            key = (int(round(u)), int(round(v_px)))
            prev_z = zbuf.get(key)
            if prev_z is None or zc < prev_z:
                zbuf[key] = zc
            projected[i] = (u, v_px, zc, cos_theta)

        # Pass 2: accumulate angle-weighted visible RGB
        hit_count = 0
        for i, proj in enumerate(projected):
            if proj is None:
                continue
            u, v_px, zc, cos_theta = proj
            key = (int(round(u)), int(round(v_px)))
            if zc > zbuf.get(key, zc) + z_eps:
                continue
            if mask_arr is not None:
                if _sample_mask(mask_arr, u, v_px, img.width, img.height) < mask_threshold:
                    continue
            weight = cos_theta**angle_power
            rr, gg, bb = img.sample_rgb01(u, v_px)
            r_acc[i] += rr * weight
            g_acc[i] += gg * weight
            b_acc[i] += bb * weight
            w_acc[i] += weight
            contrib_counts[i] += 1
            hit_count += 1

        per_view.append({"image": cam.image_path.name, "covered_vertices": hit_count})

    colors_u8, direct, diffused, fallback = _finalize_colors_with_diffusion(
        mesh.vertices, mesh.faces, r_acc, g_acc, b_acc, w_acc
    )
    if direct < n:
        warnings.append(f"{n - direct} vertices were not directly visible in calibrated cameras (filled via diffusion).")
    report = _build_report(
        mode_used="camera_projection",
        vertex_count=n,
        face_count=len(mesh.faces),
        direct_count=direct,
        diffused_count=diffused,
        fallback_count=fallback,
        view_contrib_counts=contrib_counts,
        per_view_stats=per_view,
        angle_power=angle_power,
        min_cos=min_cos,
        warnings=warnings,
    )
    return colors_u8, report


def _bake_uv_map_numpy(
    mesh: PlyMesh,
    normals: Sequence[Vec3],
    vertex_uvs: Sequence[Vec2],
    mv_images: Sequence[Path],
    work_dir: Path,
    manifest_poses: Dict[str, Tuple[float, float]],
    angle_power: float,
    min_cos: float,
    mask_threshold: float,
    uv_size: int = 512,
) -> Tuple[List[RgbU8], dict]:
    import numpy as np  # type: ignore

    n = len(mesh.vertices)
    uv_v = np.clip(np.asarray(vertex_uvs, dtype=np.float32), 0.0, 1.0)
    norms_np = np.asarray(normals, dtype=np.float32)

    r_acc = np.zeros(n, dtype=np.float64)
    g_acc = np.zeros(n, dtype=np.float64)
    b_acc = np.zeros(n, dtype=np.float64)
    w_acc = np.zeros(n, dtype=np.float64)
    contrib_counts = [0] * n
    per_view: List[dict] = []
    warnings: List[str] = []

    # Sample coordinates in UV atlas matching UVFaceFusion/infer.py (align_corners=True, flip_v=False)
    vx = uv_v[:, 0] * (uv_size - 1)
    vy = uv_v[:, 1] * (uv_size - 1)
    vx0 = np.clip(np.floor(vx).astype(np.int64), 0, uv_size - 1)
    vy0 = np.clip(np.floor(vy).astype(np.int64), 0, uv_size - 1)
    vx1 = np.clip(vx0 + 1, 0, uv_size - 1)
    vy1 = np.clip(vy0 + 1, 0, uv_size - 1)
    vwx1 = vx - vx0.astype(np.float32)
    vwy1 = vy - vy0.astype(np.float32)
    vw00 = (1.0 - vwx1) * (1.0 - vwy1)
    vw01 = (1.0 - vwx1) * vwy1
    vw10 = vwx1 * (1.0 - vwy1)
    vw11 = vwx1 * vwy1
    vi00 = vy0 * uv_size + vx0
    vi01 = vy1 * uv_size + vx0
    vi10 = vy0 * uv_size + vx1
    vi11 = vy1 * uv_size + vx1

    for img_path in mv_images:
        stem = img_path.stem
        uv_path = work_dir / "uv" / f"{stem}_uv.npy"
        if not uv_path.is_file():
            warnings.append(f"Skipping {img_path.name}: missing {uv_path.name}")
            continue
        rgb_img = load_rgb_image(img_path)
        rgb_np = np.frombuffer(rgb_img.data, dtype=np.uint8).reshape(rgb_img.height, rgb_img.width, 3).astype(np.float32) / 255.0
        uv_map = np.load(str(uv_path)).astype(np.float32)
        if uv_map.shape[:2] != (rgb_img.height, rgb_img.width):
            warnings.append(f"Skipping {img_path.name}: UV map shape {uv_map.shape[:2]} != image {(rgb_img.height, rgb_img.width)}")
            continue

        mask_path = _resolve_mask_path(work_dir, stem)
        if mask_path is not None:
            mask_np = np.load(str(mask_path)).astype(np.float32)
            w_pix = (mask_np >= mask_threshold).astype(np.float32)
        else:
            w_pix = np.ones((rgb_img.height, rgb_img.width), dtype=np.float32)

        valid_uv = np.all(np.isfinite(uv_map[..., :2]), axis=-1) & (uv_map[..., 0] >= 0.0) & (uv_map[..., 0] <= 1.0) & (uv_map[..., 1] >= 0.0) & (uv_map[..., 1] <= 1.0)
        w_pix = w_pix * valid_uv.astype(np.float32)

        uv_c = np.clip(uv_map[..., :2], 0.0, 1.0)
        sx = uv_c[..., 0] * (uv_size - 1)
        sy = uv_c[..., 1] * (uv_size - 1)
        sx0 = np.floor(sx).astype(np.int64)
        sy0 = np.floor(sy).astype(np.int64)
        sx1 = np.clip(sx0 + 1, 0, uv_size - 1)
        sy1 = np.clip(sy0 + 1, 0, uv_size - 1)
        wx1 = sx - sx0.astype(np.float32)
        wy1 = sy - sy0.astype(np.float32)
        wx0 = 1.0 - wx1
        wy0 = 1.0 - wy1

        atlas_rgb = np.zeros((uv_size * uv_size, 3), dtype=np.float32)
        atlas_w = np.zeros(uv_size * uv_size, dtype=np.float32)
        rgb_flat = rgb_np.reshape(-1, 3)
        wf = w_pix.reshape(-1)
        x0f, x1f, y0f, y1f = sx0.reshape(-1), sx1.reshape(-1), sy0.reshape(-1), sy1.reshape(-1)
        for idx_flat, ww in (
            (y0f * uv_size + x0f, (wx0 * wy0).reshape(-1) * wf),
            (y1f * uv_size + x0f, (wx0 * wy1).reshape(-1) * wf),
            (y0f * uv_size + x1f, (wx1 * wy0).reshape(-1) * wf),
            (y1f * uv_size + x1f, (wx1 * wy1).reshape(-1) * wf),
        ):
            np.add.at(atlas_w, idx_flat, ww)
            np.add.at(atlas_rgb, idx_flat, rgb_flat * ww[:, None])

        # Bilinear sample atlas at each vertex UV
        sampled_w = (
            vw00 * atlas_w[vi00] + vw01 * atlas_w[vi01] + vw10 * atlas_w[vi10] + vw11 * atlas_w[vi11]
        )
        sampled_rgb = (
            vw00[:, None] * atlas_rgb[vi00]
            + vw01[:, None] * atlas_rgb[vi01]
            + vw10[:, None] * atlas_rgb[vi10]
            + vw11[:, None] * atlas_rgb[vi11]
        )
        valid_vert = sampled_w > 1e-4
        if not np.any(valid_vert):
            per_view.append({"image": img_path.name, "covered_vertices": 0})
            continue
        sampled_rgb[valid_vert] /= sampled_w[valid_vert, None]

        # Estimate view direction from manifest yaw/pitch or visible vertex mean normal.
        if stem in manifest_poses:
            yaw_d, pitch_d = manifest_poses[stem]
            vdir_t, _, _ = _yaw_pitch_to_basis(yaw_d, pitch_d)
            vdir = np.asarray(vdir_t, dtype=np.float32)
        else:
            mean_n = norms_np[valid_vert].mean(axis=0)
            norm_len = float(np.linalg.norm(mean_n))
            vdir = (mean_n / norm_len) if norm_len > 1e-6 else np.asarray([0.0, 0.0, 1.0], dtype=np.float32)

        cos_theta = norms_np @ vdir
        keep = valid_vert & (cos_theta >= min_cos)
        hit_idx = np.nonzero(keep)[0]
        weight = np.power(cos_theta[hit_idx], angle_power).astype(np.float64)
        # Mild boost by splat confidence clamped to [0.25, 1.0]
        conf = np.clip(sampled_w[hit_idx].astype(np.float64), 0.25, 1.0)
        final_w = weight * conf

        r_acc[hit_idx] += sampled_rgb[hit_idx, 0].astype(np.float64) * final_w
        g_acc[hit_idx] += sampled_rgb[hit_idx, 1].astype(np.float64) * final_w
        b_acc[hit_idx] += sampled_rgb[hit_idx, 2].astype(np.float64) * final_w
        w_acc[hit_idx] += final_w
        for idx in hit_idx.tolist():
            contrib_counts[idx] += 1
        per_view.append({"image": img_path.name, "covered_vertices": int(hit_idx.size)})

    colors_u8, direct, diffused, fallback = _finalize_colors_with_diffusion(
        mesh.vertices, mesh.faces, r_acc.tolist(), g_acc.tolist(), b_acc.tolist(), w_acc.tolist()
    )
    if direct < n:
        warnings.append(f"{n - direct} vertices were not directly visible in UV maps (filled via diffusion).")
    report = _build_report(
        mode_used="uv_map",
        vertex_count=n,
        face_count=len(mesh.faces),
        direct_count=direct,
        diffused_count=diffused,
        fallback_count=fallback,
        view_contrib_counts=contrib_counts,
        per_view_stats=per_view,
        angle_power=angle_power,
        min_cos=min_cos,
        warnings=warnings,
    )
    return colors_u8, report


def _bake_uv_map_stdlib(
    mesh: PlyMesh,
    normals: Sequence[Vec3],
    vertex_uvs: Sequence[Vec2],
    mv_images: Sequence[Path],
    work_dir: Path,
    manifest_poses: Dict[str, Tuple[float, float]],
    angle_power: float,
    min_cos: float,
    mask_threshold: float,
    uv_size: int = 128,
) -> Tuple[List[RgbU8], dict]:
    n = len(mesh.vertices)
    r_acc = [0.0] * n
    g_acc = [0.0] * n
    b_acc = [0.0] * n
    w_acc = [0.0] * n
    contrib_counts = [0] * n
    per_view: List[dict] = []
    warnings: List[str] = []

    for img_path in mv_images:
        stem = img_path.stem
        uv_path = work_dir / "uv" / f"{stem}_uv.npy"
        if not uv_path.is_file():
            warnings.append(f"Skipping {img_path.name}: missing {uv_path.name}")
            continue
        rgb_img = load_rgb_image(img_path)
        uv_arr = load_npy_simple(uv_path)
        if len(uv_arr.shape) != 3 or uv_arr.shape[0] != rgb_img.height or uv_arr.shape[1] != rgb_img.width:
            warnings.append(f"Skipping {img_path.name}: UV map shape mismatch")
            continue
        mask_path = _resolve_mask_path(work_dir, stem)
        mask_arr = load_npy_simple(mask_path) if mask_path is not None else None
        eff_uv_size = max(8, min(uv_size, rgb_img.width, rgb_img.height))

        atlas_r = [0.0] * (eff_uv_size * eff_uv_size)
        atlas_g = [0.0] * (eff_uv_size * eff_uv_size)
        atlas_b = [0.0] * (eff_uv_size * eff_uv_size)
        atlas_w = [0.0] * (eff_uv_size * eff_uv_size)
        inv = 1.0 / 255.0
        for y in range(rgb_img.height):
            for x in range(rgb_img.width):
                if mask_arr is not None and _sample_mask(mask_arr, x, y, rgb_img.width, rgb_img.height) < mask_threshold:
                    continue
                u = uv_arr.at(y, x, 0)
                v = uv_arr.at(y, x, 1)
                if not (math.isfinite(u) and math.isfinite(v) and 0.0 <= u <= 1.0 and 0.0 <= v <= 1.0):
                    continue
                sx = u * (eff_uv_size - 1)
                sy = v * (eff_uv_size - 1)
                x0 = min(eff_uv_size - 1, max(0, int(math.floor(sx))))
                y0 = min(eff_uv_size - 1, max(0, int(math.floor(sy))))
                x1 = min(eff_uv_size - 1, x0 + 1)
                y1 = min(eff_uv_size - 1, y0 + 1)
                wx1 = sx - x0
                wy1 = sy - y0
                wx0 = 1.0 - wx1
                wy0 = 1.0 - wy1
                p = (y * rgb_img.width + x) * 3
                rr = rgb_img.data[p] * inv
                gg = rgb_img.data[p + 1] * inv
                bb = rgb_img.data[p + 2] * inv
                for idx, ww in (
                    (y0 * eff_uv_size + x0, wx0 * wy0),
                    (y1 * eff_uv_size + x0, wx0 * wy1),
                    (y0 * eff_uv_size + x1, wx1 * wy0),
                    (y1 * eff_uv_size + x1, wx1 * wy1),
                ):
                    atlas_r[idx] += rr * ww
                    atlas_g[idx] += gg * ww
                    atlas_b[idx] += bb * ww
                    atlas_w[idx] += ww

        sampled: List[Optional[Tuple[float, float, float, float]]] = [None] * n
        visible_normals: List[Vec3] = []
        for i, (vu, vv) in enumerate(vertex_uvs):
            cu = min(max(vu, 0.0), 1.0) * (eff_uv_size - 1)
            cv = min(max(vv, 0.0), 1.0) * (eff_uv_size - 1)
            x0 = min(eff_uv_size - 1, max(0, int(math.floor(cu))))
            y0 = min(eff_uv_size - 1, max(0, int(math.floor(cv))))
            x1 = min(eff_uv_size - 1, x0 + 1)
            y1 = min(eff_uv_size - 1, y0 + 1)
            wx1 = cu - x0
            wy1 = cv - y0
            wx0 = 1.0 - wx1
            wy0 = 1.0 - wy1
            i00 = y0 * eff_uv_size + x0
            i01 = y1 * eff_uv_size + x0
            i10 = y0 * eff_uv_size + x1
            i11 = y1 * eff_uv_size + x1
            w00, w01, w10, w11 = wx0 * wy0, wx0 * wy1, wx1 * wy0, wx1 * wy1
            aw = w00 * atlas_w[i00] + w01 * atlas_w[i01] + w10 * atlas_w[i10] + w11 * atlas_w[i11]
            if aw > 1e-4:
                ar = (w00 * atlas_r[i00] + w01 * atlas_r[i01] + w10 * atlas_r[i10] + w11 * atlas_r[i11]) / aw
                ag = (w00 * atlas_g[i00] + w01 * atlas_g[i01] + w10 * atlas_g[i10] + w11 * atlas_g[i11]) / aw
                ab = (w00 * atlas_b[i00] + w01 * atlas_b[i01] + w10 * atlas_b[i10] + w11 * atlas_b[i11]) / aw
                sampled[i] = (ar, ag, ab, aw)
                visible_normals.append(normals[i])

        if not visible_normals:
            per_view.append({"image": img_path.name, "covered_vertices": 0})
            continue

        if stem in manifest_poses:
            vdir, _, _ = _yaw_pitch_to_basis(*manifest_poses[stem])
        else:
            mx = sum(nv[0] for nv in visible_normals) / len(visible_normals)
            my = sum(nv[1] for nv in visible_normals) / len(visible_normals)
            mz = sum(nv[2] for nv in visible_normals) / len(visible_normals)
            vdir = _normalize3((mx, my, mz))

        hit_count = 0
        for i, entry in enumerate(sampled):
            if entry is None:
                continue
            cos_theta = _dot3(normals[i], vdir)
            if cos_theta < min_cos:
                continue
            rr, gg, bb, aw = entry
            weight = (cos_theta**angle_power) * min(1.0, max(0.25, aw))
            r_acc[i] += rr * weight
            g_acc[i] += gg * weight
            b_acc[i] += bb * weight
            w_acc[i] += weight
            contrib_counts[i] += 1
            hit_count += 1
        per_view.append({"image": img_path.name, "covered_vertices": hit_count})

    colors_u8, direct, diffused, fallback = _finalize_colors_with_diffusion(
        mesh.vertices, mesh.faces, r_acc, g_acc, b_acc, w_acc
    )
    if direct < n:
        warnings.append(f"{n - direct} vertices were not directly visible in UV maps (filled via diffusion).")
    report = _build_report(
        mode_used="uv_map",
        vertex_count=n,
        face_count=len(mesh.faces),
        direct_count=direct,
        diffused_count=diffused,
        fallback_count=fallback,
        view_contrib_counts=contrib_counts,
        per_view_stats=per_view,
        angle_power=angle_power,
        min_cos=min_cos,
        warnings=warnings,
    )
    return colors_u8, report


def bake_uv_map(
    mesh: PlyMesh,
    normals: Sequence[Vec3],
    vertex_uvs: Sequence[Vec2],
    mv_images: Sequence[Path],
    work_dir: Path,
    manifest_poses: Dict[str, Tuple[float, float]],
    angle_power: float = 2.0,
    min_cos: float = 0.02,
    mask_threshold: float = 0.5,
) -> Tuple[List[RgbU8], dict]:
    if len(vertex_uvs) != len(mesh.vertices):
        raise ValueError(f"Canonical UV count ({len(vertex_uvs)}) does not match mesh vertices ({len(mesh.vertices)})")
    try:
        import numpy as _np  # noqa: F401

        return _bake_uv_map_numpy(
            mesh, normals, vertex_uvs, mv_images, work_dir, manifest_poses, angle_power, min_cos, mask_threshold
        )
    except ImportError:
        return _bake_uv_map_stdlib(
            mesh, normals, vertex_uvs, mv_images, work_dir, manifest_poses, angle_power, min_cos, mask_threshold
        )


def bake_orthographic_fallback(
    mesh: PlyMesh,
    normals: Sequence[Vec3],
    images: Sequence[Path],
    work_dir: Optional[Path],
    manifest_poses: Dict[str, Tuple[float, float]],
    yaw_min: float = -48.0,
    yaw_max: float = 48.0,
    angle_power: float = 2.0,
    min_cos: float = 0.02,
    mask_threshold: float = 0.5,
    margin: float = 0.08,
) -> Tuple[List[RgbU8], dict]:
    """Fallback multi-view orthographic projection weighted by view-angle normal alignment."""
    n = len(mesh.vertices)
    r_acc = [0.0] * n
    g_acc = [0.0] * n
    b_acc = [0.0] * n
    w_acc = [0.0] * n
    contrib_counts = [0] * n
    per_view: List[dict] = []
    warnings: List[str] = [
        "Using orthographic_fallback (no explicit camera matrices or UV maps available). "
        "Color alignment is approximate."
    ]

    xs = [v[0] for v in mesh.vertices]
    ys = [v[1] for v in mesh.vertices]
    zs = [v[2] for v in mesh.vertices]
    cx = (min(xs) + max(xs)) * 0.5
    cy = (min(ys) + max(ys)) * 0.5
    cz = (min(zs) + max(zs)) * 0.5
    half_extent = max(max(xs) - min(xs), max(ys) - min(ys), max(zs) - min(zs)) * 0.5
    if half_extent <= 1e-6:
        half_extent = 1.0
    z_eps = max(0.05 * half_extent, 1e-3)

    num_imgs = len(images)
    for idx, img_path in enumerate(images):
        stem = img_path.stem
        if stem in manifest_poses:
            yaw_deg, pitch_deg = manifest_poses[stem]
        elif num_imgs > 1:
            yaw_deg = yaw_min + (yaw_max - yaw_min) * (idx / (num_imgs - 1))
            pitch_deg = 0.0
        else:
            yaw_deg, pitch_deg = 0.0, 0.0

        img = load_rgb_image(img_path)
        mask_path = _resolve_mask_path(work_dir, stem)
        mask_arr = load_npy_simple(mask_path) if mask_path is not None else None
        view_dir, right_axis, up_axis = _yaw_pitch_to_basis(yaw_deg, pitch_deg)

        scale_px = (0.5 - margin) / half_extent
        zbuf: Dict[Tuple[int, int], float] = {}
        projected: List[Optional[Tuple[float, float, float, float]]] = [None] * n

        for i, v in enumerate(mesh.vertices):
            cos_theta = _dot3(normals[i], view_dir)
            if cos_theta < min_cos:
                continue
            rel = (v[0] - cx, v[1] - cy, v[2] - cz)
            px = (0.5 + _dot3(rel, right_axis) * scale_px) * (img.width - 1)
            py = (0.5 - _dot3(rel, up_axis) * scale_px) * (img.height - 1)
            if px < 0.0 or px > img.width - 1 or py < 0.0 or py > img.height - 1:
                continue
            depth = _dot3(rel, view_dir)  # larger = closer to camera
            key = (int(round(px)), int(round(py)))
            prev_d = zbuf.get(key)
            if prev_d is None or depth > prev_d:
                zbuf[key] = depth
            projected[i] = (px, py, depth, cos_theta)

        hit_count = 0
        for i, proj in enumerate(projected):
            if proj is None:
                continue
            px, py, depth, cos_theta = proj
            key = (int(round(px)), int(round(py)))
            if depth < zbuf.get(key, depth) - z_eps:
                continue
            if mask_arr is not None and _sample_mask(mask_arr, px, py, img.width, img.height) < mask_threshold:
                continue
            weight = cos_theta**angle_power
            rr, gg, bb = img.sample_rgb01(px, py)
            r_acc[i] += rr * weight
            g_acc[i] += gg * weight
            b_acc[i] += bb * weight
            w_acc[i] += weight
            contrib_counts[i] += 1
            hit_count += 1
        per_view.append({"image": img_path.name, "yaw_deg": round(yaw_deg, 1), "covered_vertices": hit_count})

    colors_u8, direct, diffused, fallback = _finalize_colors_with_diffusion(
        mesh.vertices, mesh.faces, r_acc, g_acc, b_acc, w_acc
    )
    if direct < n:
        warnings.append(f"{n - direct} vertices were not directly visible in orthographic views (filled via diffusion).")
    report = _build_report(
        mode_used="orthographic_fallback",
        vertex_count=n,
        face_count=len(mesh.faces),
        direct_count=direct,
        diffused_count=diffused,
        fallback_count=fallback,
        view_contrib_counts=contrib_counts,
        per_view_stats=per_view,
        angle_power=angle_power,
        min_cos=min_cos,
        warnings=warnings,
    )
    return colors_u8, report


# ---------------------------------------------------------------------------
# High-level orchestration & CLI
# ---------------------------------------------------------------------------


def _load_canonical_uvs(
    mesh: PlyMesh,
    canonical_uvs_path: Optional[Path],
    uvfacefusion_repo: Optional[Path],
) -> Optional[List[Vec2]]:
    if canonical_uvs_path is not None and canonical_uvs_path.is_file():
        arr = load_npy_simple(canonical_uvs_path)
        if len(arr.shape) == 2 and arr.shape[1] >= 2 and arr.shape[0] == len(mesh.vertices):
            return [(arr.at(i, 0), arr.at(i, 1)) for i in range(arr.shape[0])]
    if uvfacefusion_repo is not None:
        cand = uvfacefusion_repo / "assets" / "canonical_mesh_flame_uvs.npy"
        if cand.is_file():
            arr = load_npy_simple(cand)
            if len(arr.shape) == 2 and arr.shape[1] >= 2 and arr.shape[0] == len(mesh.vertices):
                return [(arr.at(i, 0), arr.at(i, 1)) for i in range(arr.shape[0])]
    if mesh.uvs is not None and len(mesh.uvs) == len(mesh.vertices):
        return mesh.uvs
    return None


def bake_mesh_vertex_colors(
    mesh_path: Path,
    views_dir: Optional[Path] = None,
    work_dir: Optional[Path] = None,
    output_ply: Optional[Path] = None,
    report_json: Optional[Path] = None,
    cameras_json: Optional[Path] = None,
    canonical_uvs_path: Optional[Path] = None,
    uvfacefusion_repo: Optional[Path] = None,
    mode: str = "auto",
    angle_power: float = 2.0,
    min_cos: float = 0.02,
    mask_threshold: float = 0.5,
    yaw_min: float = -48.0,
    yaw_max: float = 48.0,
    ascii_ply: bool = False,
) -> dict:
    """Bake multi-view vertex colors onto `mesh_path` and return the JSON coverage report."""
    mesh = read_ply_mesh(mesh_path)
    normals = mesh.normals if (mesh.normals and len(mesh.normals) == len(mesh.vertices)) else compute_vertex_normals(mesh.vertices, mesh.faces)

    effective_views_dir = views_dir
    if effective_views_dir is None and work_dir is not None and (work_dir / "mv_image").is_dir():
        effective_views_dir = work_dir / "mv_image"
    if effective_views_dir is None:
        raise ValueError("Provide --views-dir or --work-dir containing mv_image/ PNGs.")

    images = _list_images(effective_views_dir)
    if not images and work_dir is not None:
        images = _list_images(work_dir / "mv_image")
    if not images:
        raise FileNotFoundError(f"No input images found in {effective_views_dir}")

    manifest_candidates: List[Path] = []
    if views_dir is not None:
        manifest_candidates.append(views_dir / "manifest.json")
    if work_dir is not None:
        manifest_candidates.append(work_dir / "manifest.json")
    manifest_poses = _load_manifest_poses(manifest_candidates)

    chosen_mode = mode
    cameras = load_camera_specs(effective_views_dir, work_dir, cameras_json) if mode in ("auto", "camera") else []
    mv_images = _list_images(work_dir / "mv_image") if work_dir is not None else []
    uv_dir = (work_dir / "uv") if work_dir is not None else None
    uv_ready = bool(
        work_dir is not None
        and uv_dir is not None
        and uv_dir.is_dir()
        and mv_images
        and any((uv_dir / f"{p.stem}_uv.npy").is_file() for p in mv_images)
    )
    canonical_uvs = _load_canonical_uvs(mesh, canonical_uvs_path, uvfacefusion_repo) if mode in ("auto", "uv_map") else None

    if chosen_mode == "auto":
        if cameras:
            chosen_mode = "camera"
        elif uv_ready and canonical_uvs is not None:
            chosen_mode = "uv_map"
        else:
            chosen_mode = "orthographic"

    if chosen_mode == "camera":
        if not cameras:
            raise ValueError("Camera projection requested, but no valid camera matrices were found.")
        colors_u8, report = bake_camera_projection(
            mesh, normals, cameras, angle_power=angle_power, min_cos=min_cos, mask_threshold=mask_threshold
        )
    elif chosen_mode == "uv_map":
        if work_dir is None or not uv_ready or canonical_uvs is None:
            raise ValueError("UV-map baking requires work_dir/{mv_image,uv} and canonical vertex UVs.")
        colors_u8, report = bake_uv_map(
            mesh,
            normals,
            canonical_uvs,
            mv_images,
            work_dir,
            manifest_poses,
            angle_power=angle_power,
            min_cos=min_cos,
            mask_threshold=mask_threshold,
        )
    elif chosen_mode == "orthographic":
        colors_u8, report = bake_orthographic_fallback(
            mesh,
            normals,
            images,
            work_dir,
            manifest_poses,
            yaw_min=yaw_min,
            yaw_max=yaw_max,
            angle_power=angle_power,
            min_cos=min_cos,
            mask_threshold=mask_threshold,
        )
    else:
        raise ValueError(f"Unsupported bake mode: {chosen_mode}")

    out_ply = output_ply or (mesh_path.parent / "result_colored.ply")
    out_report = report_json or (out_ply.parent / "color_report.json")
    write_colored_ply(out_ply, mesh.vertices, mesh.faces, colors_u8, binary=not ascii_ply)
    report["mesh_input"] = str(mesh_path)
    report["mesh_output"] = str(out_ply)
    out_report.parent.mkdir(parents=True, exist_ok=True)
    out_report.write_text(json.dumps(report, indent=2), encoding="utf-8")
    return report


def parse_args(argv: Optional[Iterable[str]] = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Bake angle-weighted multi-view RGB vertex colors onto UVFaceFusion result.ply."
    )
    parser.add_argument("--mesh", type=Path, required=True, help="Input PLY mesh (e.g. result.ply).")
    parser.add_argument("--views-dir", type=Path, default=None, help="Directory with 16 PNG views.")
    parser.add_argument("--work-dir", type=Path, default=None, help="UVFaceFusion preprocessed work_dir.")
    parser.add_argument("--cameras-json", type=Path, default=None, help="Optional explicit camera intrinsics/extrinsics JSON.")
    parser.add_argument("--canonical-uvs", type=Path, default=None, help="Optional canonical vertex UVs (.npy).")
    parser.add_argument("--uvfacefusion-repo", type=Path, default=None, help="Optional path to cloned UVFaceFusion repo.")
    parser.add_argument("--output-ply", type=Path, default=None, help="Output colored PLY path (default: result_colored.ply).")
    parser.add_argument("--report-json", type=Path, default=None, help="Output coverage report JSON path.")
    parser.add_argument("--mode", choices=("auto", "camera", "uv_map", "orthographic"), default="auto")
    parser.add_argument("--angle-power", type=float, default=2.0, help="Exponent p in max(0, dot(n, v))^p blending weight.")
    parser.add_argument("--min-cos", type=float, default=0.02, help="Minimum dot(normal, view_dir) to accept a view sample.")
    parser.add_argument("--mask-threshold", type=float, default=0.5, help="Optional mask threshold when mask/*.npy exists.")
    parser.add_argument("--yaw-min", type=float, default=-48.0, help="Fallback orthographic minimum yaw (deg).")
    parser.add_argument("--yaw-max", type=float, default=48.0, help="Fallback orthographic maximum yaw (deg).")
    parser.add_argument("--ascii-ply", action="store_true", help="Write ASCII PLY instead of binary_little_endian.")
    return parser.parse_args(list(argv) if argv is not None else None)


def main(argv: Optional[Iterable[str]] = None) -> int:
    args = parse_args(argv)
    report = bake_mesh_vertex_colors(
        mesh_path=args.mesh,
        views_dir=args.views_dir,
        work_dir=args.work_dir,
        output_ply=args.output_ply,
        report_json=args.report_json,
        cameras_json=args.cameras_json,
        canonical_uvs_path=args.canonical_uvs,
        uvfacefusion_repo=args.uvfacefusion_repo,
        mode=args.mode,
        angle_power=args.angle_power,
        min_cos=args.min_cos,
        mask_threshold=args.mask_threshold,
        yaw_min=args.yaw_min,
        yaw_max=args.yaw_max,
        ascii_ply=args.ascii_ply,
    )
    print(
        f"Baked vertex colors ({report['mode_used']}): "
        f"{report['direct_covered_vertices']}/{report['vertex_count']} direct ({report['direct_coverage_pct']}%), "
        f"{report['diffused_vertices']} diffused -> {report['mesh_output']}"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
