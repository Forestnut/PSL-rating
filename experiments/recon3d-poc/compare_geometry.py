#!/usr/bin/env python3
"""Honest 3D mesh geometry evaluation tool for UVFaceFusion PoC.

Never fabricates anatomical proportions from raw, unlabeled `.ply` files.
Splits every report into 4 strictly separated sections:
  1. Surface Mesh Comparison: bidirectional Chamfer / point-to-surface distances after
     alignment (Procrustes/Umeyama rigid vs similarity) computed EXCLUSIVELY over a common
     masked facial region so missing ears/neck or different mesh coverage never skew results.
  2. 3D Landmarks & Anatomical Proportions: computed ONLY when an explicit, reliable 3D
     landmark mapping is provided (vertex index map or landmark coordinate JSON); otherwise
     explicitly reported as `unavailable`.
  3. Repeatability: summarizes comparison of two independent scans of the same subject
     (same engine, different view sets) when `--mode repeatability`.
  4. Metric Scale vs Scale-Free Proportions: strictly separated, with explicit warning flags
     whenever similarity normalization prevents millimeter-level reporting.

Uses Python stdlib only (no Open3D/PyTorch/GPU required).
"""

from __future__ import annotations

import argparse
import json
import math
import struct
import sys
from pathlib import Path
from typing import Dict, Iterable, List, Optional, Sequence, Tuple

Vec3 = Tuple[float, float, float]


def read_ply_vertices(path: Path) -> List[Vec3]:
    """Minimal pure-Python reader for ASCII and binary_little_endian PLY vertex lists."""
    data = path.read_bytes()
    header_end = data.find(b"end_header\n")
    if header_end < 0:
        header_end = data.find(b"end_header\r\n")
        eol_len = 12
    else:
        eol_len = 11
    if header_end < 0:
        raise ValueError(f"Invalid PLY file (missing end_header): {path}")

    header_text = data[:header_end].decode("ascii", errors="strict")
    lines = header_text.splitlines()
    fmt = None
    vertex_count = 0
    in_vertex = False
    vertex_props: List[Tuple[str, str]] = []

    for line in lines:
        parts = line.strip().split()
        if not parts:
            continue
        if parts[0] == "format":
            fmt = parts[1]
        elif parts[0] == "element":
            in_vertex = parts[1] == "vertex"
            if in_vertex:
                vertex_count = int(parts[2])
        elif parts[0] == "property" and in_vertex:
            vertex_props.append((parts[1], parts[2]))

    if vertex_count <= 0:
        raise ValueError(f"PLY file has no vertices: {path}")

    body = data[header_end + eol_len :]
    prop_names = [name for _, name in vertex_props]
    try:
        ix, iy, iz = prop_names.index("x"), prop_names.index("y"), prop_names.index("z")
    except ValueError as exc:
        raise ValueError(f"PLY vertex section must contain x, y, z properties: {path}") from exc

    if fmt == "ascii":
        vertices: List[Vec3] = []
        for raw_line in body.decode("ascii").splitlines()[:vertex_count]:
            cols = raw_line.strip().split()
            if len(cols) <= max(ix, iy, iz):
                continue
            vertices.append((float(cols[ix]), float(cols[iy]), float(cols[iz])))
        return vertices

    if fmt == "binary_little_endian":
        type_map = {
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
        fmt_chars = ["<"]
        stride = 0
        for ptype, _ in vertex_props:
            if ptype not in type_map:
                raise ValueError(f"Unsupported PLY property type: {ptype}")
            ch, sz = type_map[ptype]
            fmt_chars.append(ch)
            stride += sz
        struct_fmt = "".join(fmt_chars)
        vertices = []
        for i in range(vertex_count):
            offset = i * stride
            vals = struct.unpack_from(struct_fmt, body, offset)
            vertices.append((float(vals[ix]), float(vals[iy]), float(vals[iz])))
        return vertices

    raise ValueError(f"Unsupported PLY format '{fmt}' in {path}")


def _mean(pts: Sequence[Vec3]) -> Vec3:
    n = float(len(pts))
    return (
        sum(p[0] for p in pts) / n,
        sum(p[1] for p in pts) / n,
        sum(p[2] for p in pts) / n,
    )


def _sub(a: Vec3, b: Vec3) -> Vec3:
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def _add(a: Vec3, b: Vec3) -> Vec3:
    return (a[0] + b[0], a[1] + b[1], a[2] + b[2])


def _dist(a: Vec3, b: Vec3) -> float:
    return math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2)


def _rms_radius(pts: Sequence[Vec3], center: Vec3) -> float:
    if not pts:
        return 0.0
    return math.sqrt(sum(_dist(p, center) ** 2 for p in pts) / len(pts))


def _mat3_mul_vec(m: Sequence[Sequence[float]], v: Vec3) -> Vec3:
    return (
        m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
        m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
        m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
    )


def _transpose3(m: Sequence[Sequence[float]]) -> List[List[float]]:
    return [[m[r][c] for r in range(3)] for c in range(3)]


def _mat3_mul(a: Sequence[Sequence[float]], b: Sequence[Sequence[float]]) -> List[List[float]]:
    return [[sum(a[i][k] * b[k][j] for k in range(3)) for j in range(3)] for i in range(3)]


def _det3(m: Sequence[Sequence[float]]) -> float:
    return (
        m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1])
        - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0])
        + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0])
    )


def _kabsch_rotation_3x3(src_centered: Sequence[Vec3], dst_centered: Sequence[Vec3]) -> List[List[float]]:
    """Compute optimal proper 3D rotation R minimizing sum ||R * src_i - dst_i||^2 via Horn quaternion/Jacobi."""
    # Build cross-covariance H = sum(src_i * dst_i^T)
    h = [[0.0] * 3 for _ in range(3)]
    for s, d in zip(src_centered, dst_centered):
        for r in range(3):
            for c in range(3):
                h[r][c] += s[r] * d[c]

    # Horn's symmetric 4x4 matrix N for exact optimal unit quaternion (no numpy needed).
    sxx, sxy, sxz = h[0]
    syx, syy, syz = h[1]
    szx, szy, szz = h[2]
    n_mat = [
        [sxx + syy + szz, syz - szy, szx - sxz, sxy - syx],
        [syz - szy, sxx - syy - szz, sxy + syx, szx + sxz],
        [szx - sxz, sxy + syx, -sxx + syy - szz, syz + szy],
        [sxy - syx, szx + sxz, syz + szy, -sxx - syy + szz],
    ]

    # Jacobi eigendecomposition of symmetric 4x4 matrix N.
    v_mat = [[1.0 if i == j else 0.0 for j in range(4)] for i in range(4)]
    for _ in range(40):
        p, q, max_off = 0, 1, 0.0
        for i in range(4):
            for j in range(i + 1, 4):
                val = abs(n_mat[i][j])
                if val > max_off:
                    max_off = val
                    p, q = i, j
        if max_off < 1e-12:
            break
        diff = n_mat[q][q] - n_mat[p][p]
        if abs(diff) < 1e-15:
            theta = math.pi / 4.0
        else:
            theta = 0.5 * math.atan2(2.0 * n_mat[p][q], diff)
        c, s = math.cos(theta), math.sin(theta)
        for i in range(4):
            if i != p and i != q:
                aip, aiq = n_mat[i][p], n_mat[i][q]
                n_mat[i][p] = n_mat[p][i] = c * aip - s * aiq
                n_mat[i][q] = n_mat[q][i] = s * aip + c * aiq
        app, aqq, apq = n_mat[p][p], n_mat[q][q], n_mat[p][q]
        n_mat[p][p] = c * c * app - 2.0 * s * c * apq + s * s * aqq
        n_mat[q][q] = s * s * app + 2.0 * s * c * apq + c * c * aqq
        n_mat[p][q] = n_mat[q][p] = 0.0
        for i in range(4):
            vip, viq = v_mat[i][p], v_mat[i][q]
            v_mat[i][p] = c * vip - s * viq
            v_mat[i][q] = s * vip + c * viq

    best_idx = max(range(4), key=lambda i: n_mat[i][i])
    w, x, y, z = (v_mat[0][best_idx], v_mat[1][best_idx], v_mat[2][best_idx], v_mat[3][best_idx])
    norm = math.sqrt(w * w + x * x + y * y + z * z) or 1.0
    w, x, y, z = w / norm, x / norm, y / norm, z / norm

    rot = [
        [1.0 - 2.0 * (y * y + z * z), 2.0 * (x * y - w * z), 2.0 * (x * z + w * y)],
        [2.0 * (x * y + w * z), 1.0 - 2.0 * (x * x + z * z), 2.0 * (y * z - w * x)],
        [2.0 * (x * z - w * y), 2.0 * (y * z + w * x), 1.0 - 2.0 * (x * x + y * y)],
    ]
    if _det3(rot) < 0:
        rot[2] = [-c for c in rot[2]]
    return rot


def align_points(
    src: Sequence[Vec3],
    dst: Sequence[Vec3],
    allow_scale: bool,
) -> Tuple[List[Vec3], float, List[List[float]], Vec3]:
    """Align corresponding points `src` onto `dst` via rigid or similarity Procrustes."""
    if len(src) != len(dst) or len(src) < 3:
        raise ValueError("Alignment requires equal-length point sets with at least 3 points")
    cs = _mean(src)
    cd = _mean(dst)
    sc = [_sub(p, cs) for p in src]
    dc = [_sub(p, cd) for p in dst]
    rot = _kabsch_rotation_3x3(sc, dc)

    if allow_scale:
        rs = _rms_radius(sc, (0.0, 0.0, 0.0))
        rd = _rms_radius(dc, (0.0, 0.0, 0.0))
        scale = (rd / rs) if rs > 1e-12 else 1.0
    else:
        scale = 1.0

    transformed = []
    for p in sc:
        rp = _mat3_mul_vec(rot, p)
        transformed.append(_add((scale * rp[0], scale * rp[1], scale * rp[2]), cd))

    rcs = _mat3_mul_vec(rot, cs)
    t = (cd[0] - scale * rcs[0], cd[1] - scale * rcs[1], cd[2] - scale * rcs[2])
    return transformed, scale, rot, t


def bidirectional_chamfer(a: Sequence[Vec3], b: Sequence[Vec3]) -> Dict[str, float]:
    """Compute bidirectional nearest-neighbor surface distances (mean, symmetric Chamfer, RMSE, max)."""
    if not a or not b:
        raise ValueError("Cannot compute Chamfer distance on empty point sets")

    def one_way(src: Sequence[Vec3], ref: Sequence[Vec3]) -> List[float]:
        return [min(_dist(p, q) for q in ref) for p in src]

    d_ab = one_way(a, b)
    d_ba = one_way(b, a)
    all_d = d_ab + d_ba
    mean_ab = sum(d_ab) / len(d_ab)
    mean_ba = sum(d_ba) / len(d_ba)
    return {
        "mean_a_to_b": round(mean_ab, 6),
        "mean_b_to_a": round(mean_ba, 6),
        "symmetric_chamfer": round(0.5 * (mean_ab + mean_ba), 6),
        "rmse": round(math.sqrt(sum(d * d for d in all_d) / len(all_d)), 6),
        "max_distance": round(max(all_d), 6),
    }


def apply_vertex_mask(vertices: Sequence[Vec3], mask_indices: Optional[Sequence[int]]) -> List[Vec3]:
    """Select only vertices inside the common facial mask region."""
    if mask_indices is None:
        return list(vertices)
    out: List[Vec3] = []
    n = len(vertices)
    for idx in mask_indices:
        if 0 <= idx < n:
            out.append(vertices[idx])
    if len(out) < 3:
        raise ValueError("Common face mask leaves fewer than 3 valid vertices")
    return out


def _ratio(a: Vec3, b: Vec3, c: Vec3, d: Vec3) -> Optional[float]:
    denom = _dist(c, d)
    if denom <= 1e-9:
        return None
    return _dist(a, b) / denom


def compute_landmark_section(
    lm_a: Optional[Dict[str, Vec3]],
    lm_b: Optional[Dict[str, Vec3]],
    scale_normalized: bool,
) -> Dict[str, object]:
    """Compute anatomical 3D proportions strictly when explicit 3D landmark mappings exist."""
    if not lm_a or not lm_b:
        return {
            "status": "unavailable",
            "reason": (
                "No explicit 3D landmark mapping provided. Refusing to fabricate anatomical proportions "
                "from raw, unlabeled .ply vertex indices."
            ),
            "common_landmarks": 0,
            "proportions": {},
        }

    common = sorted(set(lm_a.keys()) & set(lm_b.keys()))
    if len(common) < 4:
        return {
            "status": "unavailable",
            "reason": f"Only {len(common)} common landmarks found (need >= 4).",
            "common_landmarks": len(common),
            "proportions": {},
        }

    # Named ratio pairs computed ONLY when all 4 landmark keys exist in both mappings.
    ratio_defs = {
        "fwhr_like_zyg_to_upper_face": ("zygion.l", "zygion.r", "nasion", "stomion"),
        "facial_index_nasion_menton_to_zyg": ("nasion", "menton", "zygion.l", "zygion.r"),
        "intercanthal_to_nasal_width": ("endocanthion.l", "endocanthion.r", "alare.l", "alare.r"),
        "mouth_to_bizygomatic": ("cheilion.l", "cheilion.r", "zygion.l", "zygion.r"),
    }
    proportions = {}
    for name, (p1, p2, p3, p4) in ratio_defs.items():
        if all(k in lm_a and k in lm_b for k in (p1, p2, p3, p4)):
            ra = _ratio(lm_a[p1], lm_a[p2], lm_a[p3], lm_a[p4])
            rb = _ratio(lm_b[p1], lm_b[p2], lm_b[p3], lm_b[p4])
            if ra is not None and rb is not None:
                proportions[name] = {
                    "mesh_a": round(ra, 5),
                    "mesh_b": round(rb, 5),
                    "abs_diff": round(abs(ra - rb), 5),
                    "scale_free": True,
                }

    return {
        "status": "computed" if proportions else "partial_no_named_ratios",
        "common_landmarks": len(common),
        "proportions": proportions,
        "scale_normalized": scale_normalized,
    }


def load_landmarks_json(path: Optional[Path], vertices: Sequence[Vec3]) -> Optional[Dict[str, Vec3]]:
    """Load either explicit {name: [x,y,z]} coordinates OR {name: vertex_index} mapping."""
    if path is None:
        return None
    raw = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(raw, dict):
        raise ValueError(f"Landmark mapping must be a JSON object: {path}")
    out: Dict[str, Vec3] = {}
    for name, val in raw.items():
        if isinstance(val, int) and 0 <= val < len(vertices):
            out[name] = vertices[val]
        elif isinstance(val, list) and len(val) == 3:
            out[name] = (float(val[0]), float(val[1]), float(val[2]))
    return out


def compare_meshes(
    mesh_a: Sequence[Vec3],
    mesh_b: Sequence[Vec3],
    mask_indices_a: Optional[Sequence[int]] = None,
    mask_indices_b: Optional[Sequence[int]] = None,
    landmarks_a: Optional[Dict[str, Vec3]] = None,
    landmarks_b: Optional[Dict[str, Vec3]] = None,
    mode: str = "cross-engine",
    units_are_metric_mm: bool = False,
    label_a: str = "mesh_a",
    label_b: str = "mesh_b",
) -> Dict[str, object]:
    """Generate the 4-section honest geometry comparison report."""
    sub_a = apply_vertex_mask(mesh_a, mask_indices_a)
    sub_b = apply_vertex_mask(mesh_b, mask_indices_b)
    has_common_mask = mask_indices_a is not None or mask_indices_b is not None

    can_correspond = len(sub_a) == len(sub_b) and len(sub_a) >= 3
    rigid_info: Dict[str, object]
    sim_info: Dict[str, object]
    scale_factor: Optional[float] = None

    if can_correspond:
        aligned_rigid, _, _, _ = align_points(sub_a, sub_b, allow_scale=False)
        rigid_info = {
            "alignment": "rigid_procrustes",
            "correspondence": "index_matched",
            "scale_applied": 1.0,
            "distances": bidirectional_chamfer(aligned_rigid, sub_b),
        }
        aligned_sim, scale_factor, _, _ = align_points(sub_a, sub_b, allow_scale=True)
        sim_info = {
            "alignment": "similarity_procrustes",
            "correspondence": "index_matched",
            "scale_applied": round(scale_factor, 6),
            "distances": bidirectional_chamfer(aligned_sim, sub_b),
        }
    else:
        # Center-only fallback when vertex counts differ without correspondence mapping.
        ca, cb = _mean(sub_a), _mean(sub_b)
        shifted_a = [_sub(p, ca) for p in sub_a]
        shifted_b = [_sub(p, cb) for p in sub_b]
        rigid_info = {
            "alignment": "centroid_only_unpaired",
            "correspondence": "none_different_vertex_counts",
            "scale_applied": 1.0,
            "distances": bidirectional_chamfer(shifted_a, shifted_b),
        }
        ra = _rms_radius(shifted_a, (0.0, 0.0, 0.0))
        rb = _rms_radius(shifted_b, (0.0, 0.0, 0.0))
        scale_factor = (rb / ra) if ra > 1e-12 else 1.0
        scaled_a = [(p[0] * scale_factor, p[1] * scale_factor, p[2] * scale_factor) for p in shifted_a]
        sim_info = {
            "alignment": "centroid_and_rms_scale_unpaired",
            "correspondence": "none_different_vertex_counts",
            "scale_applied": round(scale_factor, 6),
            "distances": bidirectional_chamfer(scaled_a, shifted_b),
        }

    # Section 1: Surface Mesh Comparison
    surface_section = {
        "mesh_a_vertices": len(mesh_a),
        "mesh_b_vertices": len(mesh_b),
        "masked_vertices_a": len(sub_a),
        "masked_vertices_b": len(sub_b),
        "common_mask_applied": has_common_mask,
        "mask_warning": (
            None
            if has_common_mask
            else "No common facial mask supplied; unmasked ears/neck/boundary coverage may bias Chamfer distances."
        ),
        "rigid": rigid_info,
        "similarity": sim_info,
    }

    # Section 2: 3D Landmarks & Anatomical Proportions
    landmarks_section = compute_landmark_section(landmarks_a, landmarks_b, scale_normalized=True)

    # Section 3: Repeatability
    if mode == "repeatability":
        repeatability_section: Dict[str, object] = {
            "status": "evaluated",
            "description": "Two independent scans of the same subject (same engine, different view sets).",
            "rigid_symmetric_chamfer": rigid_info["distances"]["symmetric_chamfer"],  # type: ignore[index]
            "similarity_symmetric_chamfer": sim_info["distances"]["symmetric_chamfer"],  # type: ignore[index]
        }
    else:
        repeatability_section = {
            "status": "not_applicable",
            "reason": "Run with `--mode repeatability` when comparing two independent scans from the same engine.",
        }

    # Section 4: Metric Scale vs Scale-Free Proportions
    scale_section = {
        "units_are_metric_mm": units_are_metric_mm,
        "similarity_scale_factor_a_to_b": round(scale_factor, 6) if scale_factor is not None else None,
        "metric_mm_evaluation_allowed": bool(units_are_metric_mm),
        "scale_free_ratios_allowed": True,
        "note": (
            "Meshes marked as metric mm: rigid Chamfer distances are in millimeters; similarity variant normalizes scale out."
            if units_are_metric_mm
            else "Meshes are NOT calibrated in metric mm (e.g. canonical UVFaceFusion/VGGT scale). "
            "Do NOT interpret surface distances as millimeters; evaluate scale-free proportions only."
        ),
    }

    return {
        "schema_version": 1,
        "mode": mode,
        "label_a": label_a,
        "label_b": label_b,
        "sections": {
            "1_surface_mesh_comparison": surface_section,
            "2_landmarks_and_anatomical_proportions": landmarks_section,
            "3_repeatability": repeatability_section,
            "4_metric_scale_vs_scale_free": scale_section,
        },
    }


def render_markdown_report(report: Dict[str, object]) -> str:
    """Render human-readable Markdown summary with the 4 mandatory honest sections."""
    sec = report["sections"]  # type: ignore[index]
    s1 = sec["1_surface_mesh_comparison"]
    s2 = sec["2_landmarks_and_anatomical_proportions"]
    s3 = sec["3_repeatability"]
    s4 = sec["4_metric_scale_vs_scale_free"]

    lines = [
        f"# Geometry Comparison Report: `{report['label_a']}` vs `{report['label_b']}`",
        "",
        f"- Mode: `{report['mode']}`",
        "",
        "## 1. Surface Mesh Comparison (Masked Face Region)",
        f"- Common mask applied: `{s1['common_mask_applied']}` ({s1['masked_vertices_a']} vs {s1['masked_vertices_b']} vertices)",
    ]
    if s1["mask_warning"]:
        lines.append(f"- **Warning:** {s1['mask_warning']}")
    lines.extend(
        [
            f"- **Rigid alignment (`{s1['rigid']['alignment']}`):** symmetric Chamfer = `{s1['rigid']['distances']['symmetric_chamfer']}`, RMSE = `{s1['rigid']['distances']['rmse']}`, max = `{s1['rigid']['distances']['max_distance']}`",
            f"- **Similarity alignment (`{s1['similarity']['alignment']}`, scale={s1['similarity']['scale_applied']}):** symmetric Chamfer = `{s1['similarity']['distances']['symmetric_chamfer']}`, RMSE = `{s1['similarity']['distances']['rmse']}`, max = `{s1['similarity']['distances']['max_distance']}`",
            "",
            "## 2. 3D Landmarks & Anatomical Proportions",
            f"- Status: `{s2['status']}` (common landmarks: `{s2['common_landmarks']}`)",
        ]
    )
    if s2["status"] == "unavailable":
        lines.append(f"- Reason: {s2['reason']}")
    elif s2["proportions"]:
        for name, vals in s2["proportions"].items():
            lines.append(f"- `{name}`: A=`{vals['mesh_a']}`, B=`{vals['mesh_b']}`, |diff|=`{vals['abs_diff']}`")
    lines.extend(
        [
            "",
            "## 3. Repeatability",
            f"- Status: `{s3['status']}`",
        ]
    )
    if s3["status"] == "evaluated":
        lines.append(
            f"- Rigid Chamfer = `{s3['rigid_symmetric_chamfer']}`, Similarity Chamfer = `{s3['similarity_symmetric_chamfer']}`"
        )
    else:
        lines.append(f"- Note: {s3['reason']}")
    lines.extend(
        [
            "",
            "## 4. Metric Scale vs Scale-Free Proportions",
            f"- Units are metric mm: `{s4['units_are_metric_mm']}`",
            f"- Metric mm evaluation allowed: `{s4['metric_mm_evaluation_allowed']}`",
            f"- Scale factor (A→B): `{s4['similarity_scale_factor_a_to_b']}`",
            f"- Note: {s4['note']}",
            "",
        ]
    )
    return "\n".join(lines)


def parse_args(argv: Optional[Iterable[str]] = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Honest 4-section 3D face mesh comparison (never guesses anatomical landmarks)."
    )
    parser.add_argument("--mesh-a", type=Path, required=True)
    parser.add_argument("--mesh-b", type=Path, required=True)
    parser.add_argument("--mask-json", type=Path, default=None, help="JSON list of vertex indices or {a: [...], b: [...]}.")
    parser.add_argument("--landmarks-a", type=Path, default=None, help="Optional JSON landmark mapping for mesh A.")
    parser.add_argument("--landmarks-b", type=Path, default=None, help="Optional JSON landmark mapping for mesh B.")
    parser.add_argument("--mode", choices=("cross-engine", "repeatability"), default="cross-engine")
    parser.add_argument("--metric-mm", action="store_true", help="Declare both input meshes are calibrated in millimeters.")
    parser.add_argument("--report-json", type=Path, default=None)
    parser.add_argument("--report-md", type=Path, default=None)
    return parser.parse_args(list(argv) if argv is not None else None)


def main(argv: Optional[Iterable[str]] = None) -> int:
    args = parse_args(argv)
    mesh_a = read_ply_vertices(args.mesh_a)
    mesh_b = read_ply_vertices(args.mesh_b)

    mask_a: Optional[Sequence[int]] = None
    mask_b: Optional[Sequence[int]] = None
    if args.mask_json is not None:
        raw_mask = json.loads(args.mask_json.read_text(encoding="utf-8"))
        if isinstance(raw_mask, list):
            mask_a = mask_b = [int(i) for i in raw_mask]
        elif isinstance(raw_mask, dict):
            mask_a = [int(i) for i in raw_mask["a"]]
            mask_b = [int(i) for i in raw_mask["b"]]
        else:
            raise ValueError("--mask-json must be a JSON list or {'a': [...], 'b': [...]}")

    lm_a = load_landmarks_json(args.landmarks_a, mesh_a)
    lm_b = load_landmarks_json(args.landmarks_b, mesh_b)

    report = compare_meshes(
        mesh_a=mesh_a,
        mesh_b=mesh_b,
        mask_indices_a=mask_a,
        mask_indices_b=mask_b,
        landmarks_a=lm_a,
        landmarks_b=lm_b,
        mode=args.mode,
        units_are_metric_mm=args.metric_mm,
        label_a=args.mesh_a.name,
        label_b=args.mesh_b.name,
    )
    md = render_markdown_report(report)

    if args.report_json:
        args.report_json.parent.mkdir(parents=True, exist_ok=True)
        args.report_json.write_text(json.dumps(report, indent=2), encoding="utf-8")
    if args.report_md:
        args.report_md.parent.mkdir(parents=True, exist_ok=True)
        args.report_md.write_text(md, encoding="utf-8")

    print(md)
    return 0


if __name__ == "__main__":
    sys.exit(main())
