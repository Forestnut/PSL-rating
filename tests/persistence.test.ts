/**
 * Persistence: migration of old records, real IndexedDB upgrade, settings scoping, portable
 * export/import round-trip.
 *
 * These tests use `fake-indexeddb`, so they exercise the actual upgrade path rather than a mock of it.
 */
// `auto` installs the full set of IDB globals; each test then swaps in a fresh factory so no test
// can observe another's data.
import "fake-indexeddb/auto";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { openDB } from "idb";
import { beforeEach, describe, expect, it } from "vitest";
import { BUILT_IN_PROFILES, cloneProfile } from "../src/domain/scoring/profiles";
import {
  ANALYSIS_SCHEMA_VERSION,
  LOCAL_OWNER_ID,
  emptyAnalysis,
  type Analysis,
} from "../src/domain/analysis/types";
import {
  MigrationError,
  migrateAnalysis,
  migratePortableExport,
  repositories,
  resetDatabaseConnection,
  userSettingKey,
} from "../src/lib/persistence";
import { DATABASE_SCHEMA_VERSION } from "../src/lib/persistence/types";

const profile = cloneProfile(BUILT_IN_PROFILES[0]);

const freshDatabase = () => {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  (globalThis as unknown as { IDBKeyRange: typeof IDBKeyRange }).IDBKeyRange = IDBKeyRange;
  resetDatabaseConnection();
};

const legacyAnalysis = (id: string) => {
  const modern = emptyAnalysis(id, profile);
  // Strip everything v1 did not have, exactly like a record written before ownership existed.
  const legacy = { ...modern } as Partial<Analysis>;
  delete legacy.schemaVersion;
  delete legacy.ownerId;
  delete legacy.visibility;
  return legacy as unknown as Analysis;
};

beforeEach(freshDatabase);

describe("analysis record migration", () => {
  it("adopts v1 records into the local workspace", () => {
    const migrated = migrateAnalysis(legacyAnalysis("a1"));
    expect(migrated.ownerId).toBe(LOCAL_OWNER_ID);
    expect(migrated.visibility).toBe("private");
    expect(migrated.schemaVersion).toBe(ANALYSIS_SCHEMA_VERSION);
    expect(migrated.profile.id).toBe(profile.id);
  });

  it("is idempotent and never mutates its input", () => {
    const legacy = legacyAnalysis("a2");
    const once = migrateAnalysis(legacy);
    const twice = migrateAnalysis(once);
    expect(twice).toEqual(once);
    expect("ownerId" in legacy).toBe(false);
  });

  it("keeps an explicit owner and visibility", () => {
    const shared = { ...emptyAnalysis("a3", profile, "friend"), visibility: "shared" as const };
    const migrated = migrateAnalysis(shared);
    expect(migrated.ownerId).toBe("friend");
    expect(migrated.visibility).toBe("shared");
  });

  it("refuses a record with no scoring profile instead of inventing one", () => {
    const broken = { ...emptyAnalysis("a4", profile) } as Partial<Analysis>;
    delete broken.profile;
    expect(() => migrateAnalysis(broken)).toThrow(MigrationError);
  });

  it("repairs missing collections so downstream code cannot crash", () => {
    const raw = { ...legacyAnalysis("a5"), measurements: undefined, tags: undefined } as unknown;
    const migrated = migrateAnalysis(raw);
    expect(migrated.measurements).toEqual([]);
    expect(migrated.tags).toEqual([]);
  });
});

describe("portable export migration", () => {
  const v1 = {
    version: 1,
    exportedAt: 1_700_000_000_000,
    analyses: [legacyAnalysis("old-1")],
    profiles: [profile],
    chats: [],
    prompts: [],
    settings: { detection: { delegate: "CPU" } },
    images: [
      { id: "img-1", mimeType: "image/jpeg", width: 100, height: 120, createdAt: 5, data: "AAAA" },
    ],
  };

  it("upgrades a v1 file and describes itself", () => {
    const payload = migratePortableExport(v1);
    expect(payload.version).toBe(2);
    expect(payload.format).toBe("facelab.backup");
    expect(payload.schemaVersion).toBe(DATABASE_SCHEMA_VERSION);
    expect(payload.counts).toEqual({ analyses: 1, images: 1, profiles: 1, chats: 0, prompts: 0 });
    expect(payload.analyses[0].ownerId).toBe(LOCAL_OWNER_ID);
    expect(payload.settings[0]).toMatchObject({ key: "detection", scope: "app", ownerId: null });
  });

  it("skips unreadable records and reports them instead of failing the whole import", () => {
    const payload = migratePortableExport({
      ...v1,
      analyses: [legacyAnalysis("ok"), { id: "broken", name: "no profile" }],
    });
    expect(payload.analyses).toHaveLength(1);
    expect(payload.skipped).toEqual([
      { kind: "analysis", id: "broken", reason: expect.stringContaining("scoring profile") },
    ]);
  });

  it("rejects a backup from a newer format without touching it", () => {
    expect(() => migratePortableExport({ ...v1, version: 99 })).toThrow(/newer FaceLab/);
  });
});

describe("indexeddb adapter", () => {
  it("upgrades an existing v1 database in place", async () => {
    // Seed a database that looks exactly like the previous build wrote it.
    const legacyDb = await openDB("facelab", 1, {
      upgrade(db) {
        const store = db.createObjectStore("analyses", { keyPath: "id" });
        store.createIndex("by-updated", "updatedAt");
        db.createObjectStore("images", { keyPath: "id" });
        db.createObjectStore("profiles", { keyPath: "id" });
        db.createObjectStore("settings", { keyPath: "key" });
        const chats = db.createObjectStore("chats", { keyPath: "id" });
        chats.createIndex("by-updated", "updatedAt");
        db.createObjectStore("prompts", { keyPath: "id" });
      },
    });
    await legacyDb.put("analyses", legacyAnalysis("legacy"));
    await legacyDb.put("settings", { key: "detection", value: { delegate: "GPU" } });
    legacyDb.close();
    resetDatabaseConnection();

    const analyses = await repositories.analyses.list();
    expect(analyses).toHaveLength(1);
    expect(analyses[0].ownerId).toBe(LOCAL_OWNER_ID);
    expect(analyses[0].schemaVersion).toBe(ANALYSIS_SCHEMA_VERSION);

    const settings = await repositories.settings.all();
    expect(settings[0]).toMatchObject({ key: "detection", scope: "app", ownerId: null });

    const described = await repositories.data.describe();
    expect(described.schemaVersion).toBe(DATABASE_SCHEMA_VERSION);
    expect(described.counts.analyses).toBe(1);
  });

  it("filters analyses by owner", async () => {
    await repositories.analyses.save(emptyAnalysis("mine", profile));
    await repositories.analyses.save(emptyAnalysis("theirs", profile, "friend"));
    const mine = await repositories.analyses.list(LOCAL_OWNER_ID);
    expect(mine.map((analysis) => analysis.id)).toEqual(["mine"]);
    expect(await repositories.analyses.list()).toHaveLength(2);
  });

  it("separates installation settings from user settings", async () => {
    await repositories.settings.write("density", "compact");
    await repositories.settings.write("density", "comfortable", "user", "friend");
    expect(await repositories.settings.read<string>("density")).toBe("compact");
    expect(await repositories.settings.read<string>("density", "user", "friend")).toBe("comfortable");
    expect(await repositories.settings.read<string>("density", "user", "someone-else")).toBeUndefined();
    const records = await repositories.settings.all();
    expect(records.map((record) => record.key).sort()).toEqual(
      ["density", userSettingKey("friend", "density")].sort()
    );
  });

  it("round-trips a portable backup including images", async () => {
    const analysis = emptyAnalysis("roundtrip", profile);
    analysis.images = [
      {
        id: "image-1",
        blobId: "blob-1",
        role: "front",
        width: 2,
        height: 2,
        mimeType: "image/png",
        sizeBytes: 4,
        addedAt: 1,
        transform: { rotation: 0 },
      },
    ];
    await repositories.analyses.save(analysis);
    await repositories.images.put({
      id: "blob-1",
      blob: new Blob([new Uint8Array([1, 2, 3, 4])], { type: "image/png" }),
      mimeType: "image/png",
      width: 2,
      height: 2,
      createdAt: 1,
    });
    await repositories.settings.write("ui.density", "compact");

    const backup = await repositories.data.exportAll();
    expect(backup.owner.id).toBe(LOCAL_OWNER_ID);
    expect(backup.images[0].data.length).toBeGreaterThan(0);

    // Fresh browser profile: nothing exists.
    freshDatabase();
    const summary = await repositories.data.importAll(backup);
    expect(summary.analyses).toBe(1);
    expect(summary.images).toBe(1);
    expect(summary.skipped).toEqual([]);

    const restored = await repositories.analyses.load("roundtrip");
    expect(restored?.images[0].blobId).toBe("blob-1");
    const image = await repositories.images.get("blob-1");
    expect(image?.blob.size).toBe(4);
    expect(await repositories.settings.read<string>("ui.density")).toBe("compact");
  });

  it("removes the images belonging to a deleted analysis", async () => {
    const analysis = emptyAnalysis("doomed", profile);
    analysis.images = [
      {
        id: "image-2",
        blobId: "blob-2",
        role: "front",
        width: 1,
        height: 1,
        mimeType: "image/png",
        sizeBytes: 1,
        addedAt: 1,
        transform: { rotation: 0 },
      },
    ];
    await repositories.analyses.save(analysis);
    await repositories.images.put({
      id: "blob-2",
      blob: new Blob([new Uint8Array([9])], { type: "image/png" }),
      mimeType: "image/png",
      width: 1,
      height: 1,
      createdAt: 1,
    });
    await repositories.analyses.remove("doomed");
    expect(await repositories.analyses.load("doomed")).toBeUndefined();
    expect(await repositories.images.get("blob-2")).toBeUndefined();
  });
});
