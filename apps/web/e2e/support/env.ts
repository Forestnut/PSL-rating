/**
 * Paths, pinned fixtures and environment switches of the browser harness.
 *
 * Nothing in here is a photograph of a user. Everything that is downloaded or generated lands in
 * `e2e/.cache` (ignored by git, safe to delete) and is verified against a pinned SHA-256.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";

export const E2E_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const REPO_ROOT = path.resolve(E2E_ROOT, "..");
export const CACHE_DIR = path.resolve(process.env.FACELAB_E2E_CACHE ?? path.join(E2E_ROOT, ".cache"));
/** Screenshots, console logs and benchmark output of the last run. Ignored by git. */
export const ARTIFACTS_DIR = path.resolve(process.env.FACELAB_E2E_ARTIFACTS ?? path.join(E2E_ROOT, ".artifacts"));

export interface RemoteFile {
  name: string;
  sha256: string;
  bytes: number;
  /** Tried in order; the first response with the right SHA-256 wins. */
  urls: string[];
}

/** The MediaPipe Face Landmarker model FaceLab is built around (float16, revision 1). */
export const MODEL: RemoteFile = {
  name: "face_landmarker.task",
  sha256: "64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff",
  bytes: 3_758_596,
  urls: [
    "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
  ],
};

/**
 * Synthetic subject: "Infinite, 3D Head Scan" by Lee Perry-Smith, CC BY 3.0 Unported, as shipped with
 * the three.js examples. It is a scan of one real person (bald, eyes closed), so it is fetched on
 * demand and never committed. Pinned to the three.js release that matches `THREE_VERSION`.
 */
const SCAN_REF = "r187";
const scanUrls = (file: string): string[] => [
  `https://raw.githubusercontent.com/mrdoob/three.js/${SCAN_REF}/examples/models/gltf/LeePerrySmith/${file}`,
  `https://api.github.com/repos/mrdoob/three.js/contents/examples/models/gltf/LeePerrySmith/${file}?ref=${SCAN_REF}`,
];

export const HEAD_SCAN: { mesh: RemoteFile; texture: RemoteFile; attribution: string } = {
  mesh: {
    name: "LeePerrySmith.glb",
    sha256: "402b8a8ac9f03232e6d64b5962929703a069daf99d3c49ac8eb0e48bedc9c576",
    bytes: 404_976,
    urls: scanUrls("LeePerrySmith.glb"),
  },
  texture: {
    name: "Map-COL.jpg",
    sha256: "e976d73b31407f8d0967412bf468019ed26a5d5a32cf5811aabff7e816458a65",
    bytes: 148_269,
    urls: scanUrls("Map-COL.jpg"),
  },
  attribution:
    "Infinite, 3D Head Scan by Lee Perry-Smith — CC BY 3.0 Unported — www.triplegangers.com / www.ir-ltd.net",
};

/** Renderer for the synthetic subject. Installed into the cache on demand, not a project dependency. */
export const THREE_VERSION = "0.187.0";
/** Fallback browser for Linux machines without Chrome (containers, CI). Opt-in, see `browser.ts`. */
export const SPARTICUZ_CHROMIUM_VERSION = "153.0.0";

/** Renders used by the synthetic suite: one head, known rotation, 1024 × 1024, neutral background. */
export const POSES = {
  front: { yaw: 0 },
  turn25: { yaw: 25 },
  threeQuarter: { yaw: 40 },
  turn60: { yaw: 60 },
  profile: { yaw: 90 },
} as const;
export type PoseName = keyof typeof POSES;

export interface Pose {
  yaw?: number;
  pitch?: number;
  roll?: number;
}

/** Camera and framing shared by every render; changing it invalidates cached images (see `RENDER_REVISION`). */
export const RENDER = { size: 1024, pitch: 10, targetY: 1.55, distance: 30, fov: 14, background: 0x868d96 } as const;
export const RENDER_REVISION = "1";

export const env = {
  /** Use an app that is already running instead of starting `vite preview`. */
  baseUrl: process.env.FACELAB_BASE_URL,
  port: process.env.FACELAB_E2E_PORT ? Number(process.env.FACELAB_E2E_PORT) : undefined,
  chrome: process.env.FACELAB_CHROME ?? process.env.CHROME_PATH ?? process.env.PUPPETEER_EXECUTABLE_PATH,
  /** `1` allows installing @sparticuz/chromium into the cache when no browser is found (Linux only). */
  installChromium: process.env.FACELAB_E2E_INSTALL_CHROMIUM === "1",
  /** `hardware` lets Chrome use the real GPU; the default is software rendering, which runs anywhere. */
  gpu: process.env.FACELAB_E2E_GPU === "hardware" ? ("hardware" as const) : ("software" as const),
  headful: process.env.FACELAB_E2E_HEADFUL === "1",
  modelPath: process.env.FACELAB_MODEL_PATH,
  assetsDir: process.env.FACELAB_E2E_ASSETS,
  /** Folder with real photographs and hand-placed reference landmarks; see `e2e/real/README.md`. */
  realPhotos: process.env.FACELAB_REAL_PHOTOS,
};
