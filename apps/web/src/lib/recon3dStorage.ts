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
}

interface Recon3dSchema extends DBSchema {
  models: {
    key: string;
    value: StoredRecon3dModel;
  };
}

const DB_NAME = "facelab-recon3d";
const DB_VERSION = 1;

let dbPromise: Promise<IDBPDatabase<Recon3dSchema>> | null = null;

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
  const promise = openReconDb();
  if (!promise) return;
  const db = await promise;
  await db.put("models", record);
}

export async function loadRecon3dModel(analysisId: string): Promise<StoredRecon3dModel | null> {
  if (!analysisId) return null;
  const promise = openReconDb();
  if (!promise) return null;
  try {
    const db = await promise;
    return (await db.get("models", analysisId)) ?? null;
  } catch {
    return null;
  }
}

export async function deleteRecon3dModel(analysisId: string): Promise<void> {
  if (!analysisId) return;
  const promise = openReconDb();
  if (!promise) return;
  try {
    const db = await promise;
    await db.delete("models", analysisId);
  } catch {
    /* ignore cleanup failures */
  }
}
