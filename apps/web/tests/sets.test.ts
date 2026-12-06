import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  addPhotoToSet,
  createSet,
  describeSetsError,
  isSetsSchemaMissing,
  joinSet,
  listSetPhotos,
  voteInSet,
} from "../src/lib/sets";

/** A client whose every query records what was asked and answers with the next prepared reply. */
const fakeClient = (replies: Array<{ data?: unknown; error?: { message: string; code?: string } | null }>) => {
  const calls: Array<{ table?: string; steps: Array<[string, unknown[]]> }> = [];
  const next = () => replies.shift() ?? { data: null, error: null };
  const chain = (call: (typeof calls)[number]): unknown =>
    new Proxy(() => undefined, {
      get: (_target, property: string) => {
        if (property === "then") {
          const reply = next();
          return (resolve: (value: unknown) => void) => resolve({ error: null, ...reply });
        }
        return (...args: unknown[]) => {
          call.steps.push([property, args]);
          return chain(call);
        };
      },
    });
  const client = {
    from: (table: string) => {
      const call = { table, steps: [] as Array<[string, unknown[]]> };
      calls.push(call);
      return chain(call);
    },
    rpc: (name: string, args: unknown) => {
      const call = { table: `rpc:${name}`, steps: [["args", [args]]] as Array<[string, unknown[]]> };
      calls.push(call);
      return chain(call);
    },
  };
  return { client: client as unknown as SupabaseClient, calls };
};

describe("shared set errors", () => {
  it("recognises a database without the shared-set tables", () => {
    expect(
      isSetsSchemaMissing({
        code: "PGRST205",
        message: "Could not find the table 'public.rating_sets' in the schema cache",
      }),
    ).toBe(true);
    expect(isSetsSchemaMissing({ code: "42P01", message: 'relation "rating_sets" does not exist' })).toBe(true);
    expect(isSetsSchemaMissing({ message: "duplicate key" })).toBe(false);
    expect(isSetsSchemaMissing(null)).toBe(false);
  });

  it("explains an invalid invite, a refused vote and a missing sign-in", () => {
    expect(describeSetsError({ code: "P0002", message: "invite is invalid or expired" })).toMatch(
      /not valid, has expired/,
    );
    expect(
      describeSetsError({
        code: "42501",
        message: 'new row violates row-level security policy for table "comparisons"',
      }),
    ).toMatch(/only vote on faces of other people/);
    expect(describeSetsError({ code: "28000", message: "sign in first" })).toBe("Sign in first.");
    expect(describeSetsError({ message: "boom" })).toBe("boom");
  });
});

describe("shared set data access", () => {
  it("creates a set with a trimmed name and refuses an empty one without asking the database", async () => {
    const { client, calls } = fakeClient([{ data: { id: "s1" } }]);
    await expect(createSet(client, "   ")).rejects.toThrow(/name/);
    expect(calls).toHaveLength(0);
    expect(await createSet(client, "  Friends  ")).toBe("s1");
    expect(calls[0]!.steps[0]).toEqual(["insert", [{ name: "Friends" }]]);
  });

  it("joins with the code as typed, minus spaces, and turns a refusal into a readable error", async () => {
    const ok = fakeClient([{ data: "set-1" }]);
    expect(await joinSet(ok.client, " abc ")).toBe("set-1");
    expect(ok.calls[0]).toMatchObject({ table: "rpc:join_rating_set", steps: [["args", [{ p_code: "abc" }]]] });
    const bad = fakeClient([{ error: { code: "P0002", message: "invite is invalid or expired" } }]);
    await expect(joinSet(bad.client, "zzz")).rejects.toThrow(/not valid/);
    await expect(joinSet(ok.client, "  ")).rejects.toThrow(/invite code/);
  });

  it("marks a missing schema on the error so the screen can say so once", async () => {
    const { client } = fakeClient([{ error: { code: "PGRST205", message: "no table rating_sets" } }]);
    await expect(createSet(client, "x")).rejects.toMatchObject({ schemaMissing: true });
  });

  it("shows a photograph in a set only with the consent flag, and votes with the set id", async () => {
    const shown = fakeClient([{}]);
    await addPhotoToSet(shown.client, "s", "p");
    expect(shown.calls[0]).toMatchObject({ table: "set_photos" });
    expect(shown.calls[0]!.steps[0]).toEqual(["insert", [{ set_id: "s", photo_id: "p", consent_to_set: true }]]);
    const voted = fakeClient([{}]);
    await voteInSet(voted.client, "s", "w", "l");
    expect(voted.calls[0]!.steps[0]).toEqual(["insert", [{ set_id: "s", winner_id: "w", loser_id: "l" }]]);
  });

  it("lists the photographs of a set with their owners, and asks nothing more when the set is empty", async () => {
    const empty = fakeClient([{ data: [] }]);
    expect(await listSetPhotos(empty.client, "s")).toEqual([]);
    expect(empty.calls).toHaveLength(1);
    const full = fakeClient([
      { data: [{ photo_id: "p1" }] },
      { data: [{ id: "p1", sex: "female", storage_path: "u/p1.jpg", owner_id: "u" }] },
    ]);
    expect(await listSetPhotos(full.client, "s")).toEqual([
      { id: "p1", sex: "female", storagePath: "u/p1.jpg", ownerId: "u" },
    ]);
  });
});
