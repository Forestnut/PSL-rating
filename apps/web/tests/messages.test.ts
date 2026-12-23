import { describe, expect, it } from "vitest";
import {
  QUICK_REACTIONS,
  appendScanCardMessage,
  appendTextMessage,
  createConversation,
  createSeedConversations,
  toggleMessageReaction,
} from "../src/lib/social/messages";

describe("messages & groups store", () => {
  it("creates group and 1:1 conversations at the top of the list", () => {
    const initial = createSeedConversations();
    const { list, created } = createConversation(initial, { kind: "group", name: "Jawline Crew" });
    expect(list[0]?.id).toBe(created.id);
    expect(created.kind).toBe("group");
    expect(created.name).toBe("Jawline Crew");
    expect(list.length).toBe(initial.length + 1);
  });

  it("appends text and FaceLab Scan Card messages and ignores blank text", () => {
    const initial = createSeedConversations();
    const targetId = initial[0]!.id;
    const afterBlank = appendTextMessage(initial, targetId, "   ");
    expect(afterBlank[0]!.messages.length).toBe(initial[0]!.messages.length);

    const afterText = appendTextMessage(initial, targetId, "Great progress!", "Jakub");
    const lastText = afterText.find((c) => c.id === targetId)?.messages.at(-1);
    expect(lastText?.text).toBe("Great progress!");
    expect(lastText?.isOwn).toBe(true);

    const afterCard = appendScanCardMessage(
      afterText,
      targetId,
      {
        analysisId: "scan-123",
        title: "Morning check-in",
        score: 82,
        band: "Strong harmony",
        dateIso: "2026-12-23T00:00:00.000Z",
        highlights: [{ label: "Symmetry", value: "93%" }],
      },
      "New scan!",
      "Jakub",
    );
    const lastCard = afterCard.find((c) => c.id === targetId)?.messages.at(-1);
    expect(lastCard?.scanCard?.analysisId).toBe("scan-123");
    expect(lastCard?.scanCard?.score).toBe(82);
    expect(lastCard?.text).toBe("New scan!");
  });

  it("toggles quick reactions cleanly (add and remove)", () => {
    expect(QUICK_REACTIONS).toEqual(["🔥", "👏", "💪"]);
    const initial = createSeedConversations();
    const conv = initial[0]!;
    const msg = conv.messages[0]!;
    const prevFire = msg.reactions["🔥"] ?? 0;

    const added = toggleMessageReaction(initial, conv.id, msg.id, "🔥");
    const msgAfterAdd = added.find((c) => c.id === conv.id)!.messages.find((m) => m.id === msg.id)!;
    expect(msgAfterAdd.reactions["🔥"]).toBe(prevFire + 1);
    expect(msgAfterAdd.myReactions).toContain("🔥");

    const removed = toggleMessageReaction(added, conv.id, msg.id, "🔥");
    const msgAfterRemove = removed.find((c) => c.id === conv.id)!.messages.find((m) => m.id === msg.id)!;
    expect(msgAfterRemove.reactions["🔥"]).toBe(prevFire);
    expect(msgAfterRemove.myReactions).not.toContain("🔥");
  });
});
