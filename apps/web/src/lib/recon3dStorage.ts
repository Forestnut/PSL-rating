/**
 * Dedicated lightweight IndexedDB store for reconstructed 3D `.ply`/`.glb` models.
 *
 * Kept in its own database (`facelab-recon3d`) so existing `facelab` v2 schemas, backups, and
 * migrations remain completely untouched.
 */
import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import type { MeshModelFormat } from "@/components/results/meshModelLoader";

export interface StoredRecon3dModel {
  analysisId: string;
  format: MeshModelFormat;
  buffer: ArrayBuffer;
  engine: string;
  durationMs: number | null;
  peakVramMb: number | null;
  createdAt: number;
  fileName?: string;
  colored?: boolean;
  directCoveragePct?: number | null;
  colorMode?: string | null;
  vertexCount?: number | null;
  faceCount?: number | null;
}

export const SANDBOX_LATEST_MODEL_KEY = "__preview_sandbox_latest__";

interface Recon3dSchema extends DBSchema {
  models: {
    key: string;
    value: StoredRecon3dModel;
  };
}

const DB_NAME = "facelab-recon3d";
const DB_VERSION = 1;

let dbPromise: Promise<IDBPDatabase<Recon3dSchema>> | null = null;
const memoryFallback = new Map<string, StoredRecon3dModel>();

function openReconDb(): Promise<IDBPDatabase<Recon3dSchema>> | null {
  if (typeof indexedDB === "undefined") return null;
  if (!dbPromise) {
    dbPromise = openDB<Recon3dSchema>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains("models")) {
          db.createObjectStore("models", { keyPath: "analysisId" });
        }
      },
    });
  }
  return dbPromise;
}

export async function saveRecon3dModel(record: StoredRecon3dModel): Promise<void> {
  memoryFallback.set(record.analysisId, record);
  const promise = openReconDb();
  if (!promise) return;
  try {
    const db = await promise;
    await db.put("models", record);
  } catch {
    /* keep in-memory copy when IndexedDB is blocked */
  }
}

export async function loadRecon3dModel(analysisId: string): Promise<StoredRecon3dModel | null> {
  if (!analysisId) return null;
  const promise = openReconDb();
  if (!promise) return memoryFallback.get(analysisId) ?? null;
  try {
    const db = await promise;
    return (await db.get("models", analysisId)) ?? memoryFallback.get(analysisId) ?? null;
  } catch {
    return memoryFallback.get(analysisId) ?? null;
  }
}

export async function deleteRecon3dModel(analysisId: string): Promise<void> {
  if (!analysisId) return;
  memoryFallback.delete(analysisId);
  const promise = openReconDb();
  if (!promise) return;
  try {
    const db = await promise;
    await db.delete("models", analysisId);
  } catch {
    /* ignore cleanup failures */
  }
}

export async function saveSandboxHandoffModel(record: Omit<StoredRecon3dModel, "analysisId">): Promise<void> {
  await saveRecon3dModel({ ...record, analysisId: SANDBOX_LATEST_MODEL_KEY });
}

export async function loadSandboxHandoffModel(): Promise<StoredRecon3dModel | null> {
  return loadRecon3dModel(SANDBOX_LATEST_MODEL_KEY);
}

export async function clearSandboxHandoffModel(): Promise<void> {
  await deleteRecon3dModel(SANDBOX_LATEST_MODEL_KEY);
}
