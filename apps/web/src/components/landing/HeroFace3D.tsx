import * as React from "react";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { pickLocale, type Locale } from "@/lib/i18n";

export type HeroProbeId = "thirds" | "eyes" | "jaw";

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** Canonical symmetric low-poly facial landmarks (normalized around origin). */
const MESH_NODES: readonly Vec3[] = [
  // Centerline: 0..6
  { x: 0, y: -1.18, z: 0.14 }, // 0: hairline
  { x: 0, y: -0.78, z: 0.34 }, // 1: forehead mid
  { x: 0, y: -0.4, z: 0.44 }, // 2: glabella
  { x: 0, y: 0.04, z: 0.72 }, // 3: nose tip
  { x: 0, y: 0.22, z: 0.48 }, // 4: subnasale
  { x: 0, y: 0.52, z: 0.46 }, // 5: lips center
  { x: 0, y: 1.04, z: 0.38 }, // 6: chin

  // Left inner brow/eye/cheek/jaw: 7..14
  { x: -0.26, y: -0.44, z: 0.42 }, // 7: inner brow L
  { x: -0.58, y: -0.4, z: 0.3 }, // 8: outer brow L
  { x: -0.25, y: -0.2, z: 0.34 }, // 9: inner eye L
  { x: -0.54, y: -0.22, z: 0.28 }, // 10: outer eye L
  { x: -0.66, y: 0.08, z: 0.36 }, // 11: zygoma L
  { x: -0.82, y: -0.1, z: -0.04 }, // 12: temple L
  { x: -0.7, y: 0.56, z: -0.02 }, // 13: gonion L
  { x: -0.34, y: 0.88, z: 0.22 }, // 14: jaw mid L

  // Right inner brow/eye/cheek/jaw: 15..22
  { x: 0.26, y: -0.44, z: 0.42 }, // 15: inner brow R
  { x: 0.58, y: -0.4, z: 0.3 }, // 16: outer brow R
  { x: 0.25, y: -0.2, z: 0.34 }, // 17: inner eye R
  { x: 0.54, y: -0.22, z: 0.28 }, // 18: outer eye R
  { x: 0.66, y: 0.08, z: 0.36 }, // 19: zygoma R
  { x: 0.82, y: -0.1, z: -0.04 }, // 20: temple R
  { x: 0.7, y: 0.56, z: -0.02 }, // 21: gonion R
  { x: 0.34, y: 0.88, z: 0.22 }, // 22: jaw mid R

  // Crown & nose wings & mouth corners: 23..28
  { x: -0.54, y: -0.88, z: 0.08 }, // 23: crown L
  { x: 0.54, y: -0.88, z: 0.08 }, // 24: crown R
  { x: -0.2, y: 0.14, z: 0.44 }, // 25: alar L
  { x: 0.2, y: 0.14, z: 0.44 }, // 26: alar R
  { x: -0.3, y: 0.52, z: 0.34 }, // 27: mouth L
  { x: 0.3, y: 0.52, z: 0.34 }, // 28: mouth R
];

const TRIANGLES: readonly [number, number, number][] = [
  // Forehead
  [0, 23, 1],
  [0, 1, 24],
  [1, 23, 8],
  [1, 8, 7],
  [1, 7, 2],
  [1, 24, 16],
  [1, 16, 15],
  [1, 15, 2],
  [23, 12, 8],
  [24, 16, 20],
  // Eyes & temples
  [2, 7, 9],
  [7, 8, 10],
  [7, 10, 9],
  [8, 12, 10],
  [12, 11, 10],
  [2, 15, 17],
  [15, 16, 18],
  [15, 18, 17],
  [16, 20, 18],
  [20, 19, 18],
  // Nose bridge & wings
  [2, 9, 3],
  [2, 3, 17],
  [9, 25, 3],
  [17, 3, 26],
  [3, 25, 4],
  [3, 4, 26],
  // Cheeks
  [9, 10, 11],
  [9, 11, 25],
  [17, 18, 19],
  [17, 19, 26],
  [11, 12, 13],
  [19, 20, 21],
  // Lower face & jaw
  [25, 11, 27],
  [11, 13, 27],
  [25, 27, 4],
  [4, 27, 5],
  [26, 19, 28],
  [19, 21, 28],
  [26, 28, 4],
  [4, 28, 5],
  [27, 13, 14],
  [27, 14, 5],
  [5, 14, 6],
  [28, 21, 22],
  [28, 22, 5],
  [5, 22, 6],
];

const KEY_LANDMARKS = [0, 2, 3, 4, 6, 7, 8, 9, 10, 11, 13, 14, 15, 16, 17, 18, 19, 21, 22, 25, 26, 27, 28];

function rotatePoint(p: Vec3, yaw: number, pitch: number): Vec3 {
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const x1 = p.x * cy + p.z * sy;
  const z1 = -p.x * sy + p.z * cy;
  const cx = Math.cos(pitch);
  const sx = Math.sin(pitch);
  const y2 = p.y * cx - z1 * sx;
  const z2 = p.y * sx + z1 * cx;
  return { x: x1, y: y2, z: z2 };
}

function projectPoint(p: Vec3, w: number, h: number, scale: number): { x: number; y: number; z: number } {
  const fov = 3.2;
  const depth = fov / (fov - p.z * 0.65);
  return {
    x: w * 0.5 + p.x * scale * depth,
    y: h * 0.51 + p.y * scale * depth,
    z: p.z,
  };
}

function crossNormal(a: Vec3, b: Vec3, c: Vec3): Vec3 {
  const ux = b.x - a.x;
  const uy = b.y - a.y;
  const uz = b.z - a.z;
  const vx = c.x - a.x;
  const vy = c.y - a.y;
  const vz = c.z - a.z;
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz) || 1;
  return { x: nx / len, y: ny / len, z: nz / len };
}

const PROBE_SVG_STROKE = {
  stroke: "rgb(var(--accent))",
  strokeWidth: 2,
  fill: "none",
  strokeLinecap: "round" as const,
};

/** Pure SSR fallback + interactive Canvas2D 3D wireframe/clay preview. */
export function HeroFace3D({ probe, locale }: { probe: HeroProbeId; locale: Locale }) {
  const reduced = useReducedMotion();
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const rotRef = React.useRef({ yaw: 0.24, pitch: -0.05 });
  const dragRef = React.useRef<{ active: boolean; lastX: number; lastY: number }>({
    active: false,
    lastX: 0,
    lastY: 0,
  });
  const [canvasReady, setCanvasReady] = React.useState(false);

  React.useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    setCanvasReady(true);
    let raf = 0;
    const start = performance.now();

    const draw = (now: number) => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.max(240, Math.round(rect.width || 360));
      const height = Math.max(300, Math.round(rect.height || 450));
      if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
        canvas.width = width * dpr;
        canvas.height = height * dpr;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      // Subtle studio backdrop gradient
      const bg = ctx.createRadialGradient(width * 0.5, height * 0.44, 18, width * 0.5, height * 0.5, width * 0.85);
      bg.addColorStop(0, "rgba(42, 54, 72, 0.55)");
      bg.addColorStop(0.58, "rgba(17, 22, 30, 0.88)");
      bg.addColorStop(1, "rgba(9, 10, 14, 1)");
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, width, height);

      // Subtle orbital reference rings
      ctx.strokeStyle = "rgba(148, 163, 184, 0.14)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.ellipse(width * 0.5, height * 0.51, width * 0.36, height * 0.34, 0, 0, Math.PI * 2);
      ctx.stroke();

      const elapsed = (now - start) / 1000;
      const autoYaw = !reduced && !dragRef.current.active ? Math.sin(elapsed * 0.55) * 0.32 : 0;
      const autoPitch = !reduced && !dragRef.current.active ? Math.cos(elapsed * 0.38) * 0.045 : 0;
      const yaw = rotRef.current.yaw + autoYaw;
      const pitch = rotRef.current.pitch + autoPitch;

      const scale = Math.min(width * 0.36, height * 0.32);
      const rotated = MESH_NODES.map((n) => rotatePoint(n, yaw, pitch));
      const projected = rotated.map((n) => projectPoint(n, width, height, scale));

      const faces = TRIANGLES.map(([i, j, k]) => {
        const a = rotated[i]!;
        const b = rotated[j]!;
        const c = rotated[k]!;
        const z = (a.z + b.z + c.z) / 3;
        const n = crossNormal(a, b, c);
        const light = Math.max(0.08, n.x * 0.35 + n.y * -0.45 + Math.abs(n.z) * 0.82);
        return { i, j, k, z, light };
      }).sort((a, b) => a.z - b.z);

      for (const face of faces) {
        const p0 = projected[face.i]!;
        const p1 = projected[face.j]!;
        const p2 = projected[face.k]!;
        const shade = Math.round(28 + face.light * 74);
        const blueTint = Math.round(38 + face.light * 92);
        ctx.fillStyle = `rgba(${shade}, ${shade + 10}, ${blueTint}, 0.72)`;
        ctx.strokeStyle = `rgba(125, 211, 252, ${0.14 + face.light * 0.24})`;
        ctx.lineWidth = 0.85;
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }

      // Active anatomical probe overlay
      ctx.save();
      ctx.strokeStyle = "#38bdf8";
      ctx.fillStyle = "#38bdf8";
      ctx.lineWidth = 2.4;
      ctx.lineCap = "round";
      ctx.shadowColor = "rgba(56, 189, 248, 0.7)";
      ctx.shadowBlur = 10;

      if (probe === "thirds") {
        const levels = [0, 2, 4, 6];
        ctx.setLineDash([5, 5]);
        for (const idx of levels) {
          const p = projected[idx]!;
          ctx.beginPath();
          ctx.moveTo(width * 0.16, p.y);
          ctx.lineTo(width * 0.84, p.y);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(p.x, p.y, 3.2, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (probe === "eyes") {
        const chain = [10, 9, 17, 18];
        ctx.beginPath();
        chain.forEach((idx, pos) => {
          const p = projected[idx]!;
          if (pos === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        });
        ctx.stroke();
        for (const idx of chain) {
          const p = projected[idx]!;
          ctx.beginPath();
          ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (probe === "jaw") {
        const jaw = [12, 13, 14, 6, 22, 21, 20];
        ctx.beginPath();
        jaw.forEach((idx, pos) => {
          const p = projected[idx]!;
          if (pos === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        });
        ctx.stroke();
        for (const idx of [13, 6, 21]) {
          const p = projected[idx]!;
          ctx.beginPath();
          ctx.arc(p.x, p.y, 4.2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();

      // Subtle glowing landmark dots
      for (const idx of KEY_LANDMARKS) {
        const p = projected[idx]!;
        const r = p.z > 0.25 ? 2.4 : 1.7;
        ctx.fillStyle = p.z > 0.25 ? "rgba(224, 242, 254, 0.9)" : "rgba(148, 163, 184, 0.5)";
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.fill();
      }

      if (!reduced) {
        raf = window.requestAnimationFrame(draw);
      }
    };

    raf = window.requestAnimationFrame(draw);
    return () => window.cancelAnimationFrame(raf);
  }, [probe, reduced]);

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    dragRef.current = { active: true, lastX: e.clientX, lastY: e.clientY };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.lastX;
    const dy = e.clientY - dragRef.current.lastY;
    dragRef.current.lastX = e.clientX;
    dragRef.current.lastY = e.clientY;
    rotRef.current.yaw = Math.max(-0.75, Math.min(0.75, rotRef.current.yaw + dx * 0.008));
    rotRef.current.pitch = Math.max(-0.36, Math.min(0.36, rotRef.current.pitch + dy * 0.006));
  };

  const onPointerUp = () => {
    dragRef.current.active = false;
  };

  const ariaLabel = pickLocale(locale, {
    en: "Interactive 3D facial geometry mesh with measurement overlays",
    pl: "Interaktywna siatka geometrii twarzy 3D z liniami pomiarowymi",
  });

  return (
    <div className="relative h-full w-full select-none overflow-hidden rounded-2xl bg-[#090a0e]">
      {/* Accessible SVG preview rendered immediately (SSR + no-JS fallback) */}
      <svg viewBox="0 0 400 500" className={cnFallback(canvasReady)} role="img" aria-label={ariaLabel}>
        <defs>
          <radialGradient id="hero-studio-glow" cx="50%" cy="44%" r="58%">
            <stop offset="0" stopColor="#263348" />
            <stop offset="0.6" stopColor="#121720" />
            <stop offset="1" stopColor="#090a0e" />
          </radialGradient>
        </defs>
        <rect width="400" height="500" fill="url(#hero-studio-glow)" />
        <ellipse cx="200" cy="245" rx="146" ry="178" fill="none" stroke="rgba(148,163,184,0.16)" strokeWidth="1" />
        <path
          d="M200 76 L264 106 L296 196 L282 292 L242 368 L200 398 L158 368 L118 292 L104 196 L136 106 Z"
          fill="rgba(56, 76, 108, 0.38)"
          stroke="rgba(125, 211, 252, 0.35)"
          strokeWidth="1.5"
        />
        <path
          d="M200 76 L200 398 M136 106 L200 165 L264 106 M104 196 L160 205 L200 264 L240 205 L296 196 M118 292 L162 322 L200 315 L238 322 L282 292"
          fill="none"
          stroke="rgba(125, 211, 252, 0.22)"
          strokeWidth="1.1"
        />
        {probe === "thirds" &&
          [92, 180, 272, 396].map((y) => (
            <line key={y} x1="68" x2="332" y1={y} y2={y} {...PROBE_SVG_STROKE} strokeDasharray="5 5" />
          ))}
        {probe === "eyes" && (
          <>
            <line x1="122" x2="278" y1="204" y2="204" {...PROBE_SVG_STROKE} strokeWidth={2.8} />
            {[122, 174, 226, 278].map((x) => (
              <circle key={x} cx={x} cy="204" r="4" fill="rgb(var(--accent))" />
            ))}
          </>
        )}
        {probe === "jaw" && (
          <>
            <polyline points="118,292 158,368 200,398 242,368 282,292" {...PROBE_SVG_STROKE} strokeWidth={3} />
            {[
              [118, 292],
              [200, 398],
              [282, 292],
            ].map(([x, y]) => (
              <circle key={`${x}-${y}`} cx={x} cy={y} r="4.5" fill="rgb(var(--accent))" />
            ))}
          </>
        )}
      </svg>

      <canvas
        ref={canvasRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        aria-hidden
        className="absolute inset-0 h-full w-full cursor-grab touch-none active:cursor-grabbing"
      />

      <div className="pointer-events-none absolute bottom-3 left-3 inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/55 px-2.5 py-1 text-[11px] font-medium text-white backdrop-blur-md">
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden />
        {pickLocale(locale, { en: "Drag to rotate 3D mesh", pl: "Przeciągnij, aby obrócić 3D" })}
      </div>
    </div>
  );
}

function cnFallback(hidden: boolean): string {
  return hidden ? "h-full w-full opacity-0" : "h-full w-full";
}
