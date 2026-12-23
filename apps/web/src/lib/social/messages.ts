/**
 * Client-side Messages & Groups store with a Supabase-ready repository interface.
 *
 * Works 100% offline/locally via `localStorage` ($0 budget, no remote migrations required) and
 * cleanly models 1:1 DMs, group chats, shareable FaceLab Scan Cards, and quick reactions.
 */

export type ReactionEmoji = "🔥" | "👏" | "💪";

export const QUICK_REACTIONS: readonly ReactionEmoji[] = ["🔥", "👏", "💪"];

export interface ScanCardPayload {
  analysisId: string;
  title: string;
  score: number | null;
  band?: string;
  dateIso: string;
  highlights: { label: string; value: string }[];
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  senderId: string;
  senderName: string;
  isOwn: boolean;
  text?: string;
  scanCard?: ScanCardPayload;
  createdAt: string;
  reactions: Partial<Record<ReactionEmoji, number>>;
  myReactions: ReactionEmoji[];
}

export interface Conversation {
  id: string;
  kind: "dm" | "group";
  name: string;
  handle?: string;
  memberCount: number;
  unreadCount: number;
  updatedAt: string;
  messages: ChatMessage[];
}

export interface MessagesRepository {
  load(): Conversation[];
  save(conversations: Conversation[]): void;
}

const STORAGE_KEY = "facelab.messages.v1";

function nowIso(offsetMs = 0): string {
  return new Date(Date.now() + offsetMs).toISOString();
}

export function createSeedConversations(): Conversation[] {
  return [
    {
      id: "grp-glowup-lab",
      kind: "group",
      name: "Glow-Up & Proportions",
      memberCount: 6,
      unreadCount: 1,
      updatedAt: nowIso(-18 * 60_000),
      messages: [
        {
          id: "m-seed-1",
          conversationId: "grp-glowup-lab",
          senderId: "u-marta",
          senderName: "Marta",
          isOwn: false,
          text: "Wrzuciłam swój nowy check-in 3D po 14 dniach rutyny — światło z okna robi ogromną różnicę!",
          createdAt: nowIso(-42 * 60_000),
          reactions: { "🔥": 2, "👏": 1 },
          myReactions: [],
        },
        {
          id: "m-seed-2",
          conversationId: "grp-glowup-lab",
          senderId: "u-kuba",
          senderName: "Kuba",
          isOwn: false,
          scanCard: {
            analysisId: "demo-kuba-1",
            title: "Check-in · Półprofil & przód",
            score: 78,
            band: "Wysoka harmonia",
            dateIso: nowIso(-20 * 60_000),
            highlights: [
              { label: "Symetria", value: "91%" },
              { label: "fWHR", value: "1.92" },
            ],
          },
          createdAt: nowIso(-18 * 60_000),
          reactions: { "💪": 3 },
          myReactions: ["💪"],
        },
      ],
    },
    {
      id: "dm-alex",
      kind: "dm",
      name: "Alex Nowak",
      handle: "alex_n",
      memberCount: 2,
      unreadCount: 0,
      updatedAt: nowIso(-2 * 3_600_000),
      messages: [
        {
          id: "m-seed-3",
          conversationId: "dm-alex",
          senderId: "u-alex",
          senderName: "Alex",
          isOwn: false,
          text: "Porównywałeś już wyniki z nowego skanu? Podeślij kartę jak będziesz gotowy.",
          createdAt: nowIso(-2 * 3_600_000),
          reactions: {},
          myReactions: [],
        },
      ],
    },
  ];
}

export function createLocalMessagesRepository(): MessagesRepository {
  return {
    load() {
      if (typeof window === "undefined") return createSeedConversations();
      try {
        const raw = window.localStorage.getItem(STORAGE_KEY);
        if (!raw) return createSeedConversations();
        const parsed = JSON.parse(raw) as unknown;
        if (!Array.isArray(parsed) || parsed.length === 0) return createSeedConversations();
        return parsed as Conversation[];
      } catch {
        return createSeedConversations();
      }
    },
    save(conversations: Conversation[]) {
      if (typeof window === "undefined") return;
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(conversations));
      } catch {
        /* ignore quota / private mode failures */
      }
    },
  };
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function appendTextMessage(
  conversations: readonly Conversation[],
  conversationId: string,
  text: string,
  senderName = "You",
): Conversation[] {
  const cleaned = text.trim();
  if (!cleaned) return [...conversations];
  const createdAt = new Date().toISOString();
  const msg: ChatMessage = {
    id: makeId("msg"),
    conversationId,
    senderId: "self",
    senderName,
    isOwn: true,
    text: cleaned,
    createdAt,
    reactions: {},
    myReactions: [],
  };
  return conversations
    .map((c) =>
      c.id === conversationId ? { ...c, unreadCount: 0, updatedAt: createdAt, messages: [...c.messages, msg] } : c,
    )
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}

export function appendScanCardMessage(
  conversations: readonly Conversation[],
  conversationId: string,
  scanCard: ScanCardPayload,
  note?: string,
  senderName = "You",
): Conversation[] {
  const createdAt = new Date().toISOString();
  const msg: ChatMessage = {
    id: makeId("card"),
    conversationId,
    senderId: "self",
    senderName,
    isOwn: true,
    text: note?.trim() || undefined,
    scanCard,
    createdAt,
    reactions: {},
    myReactions: [],
  };
  return conversations
    .map((c) =>
      c.id === conversationId ? { ...c, unreadCount: 0, updatedAt: createdAt, messages: [...c.messages, msg] } : c,
    )
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}

export function toggleMessageReaction(
  conversations: readonly Conversation[],
  conversationId: string,
  messageId: string,
  emoji: ReactionEmoji,
): Conversation[] {
  return conversations.map((c) => {
    if (c.id !== conversationId) return c;
    return {
      ...c,
      messages: c.messages.map((m) => {
        if (m.id !== messageId) return m;
        const already = m.myReactions.includes(emoji);
        const currentCount = m.reactions[emoji] ?? 0;
        const nextCount = Math.max(0, already ? currentCount - 1 : currentCount + 1);
        const nextReactions = { ...m.reactions };
        if (nextCount === 0) delete nextReactions[emoji];
        else nextReactions[emoji] = nextCount;
        const nextMine = already ? m.myReactions.filter((r) => r !== emoji) : [...m.myReactions, emoji];
        return { ...m, reactions: nextReactions, myReactions: nextMine };
      }),
    };
  });
}

export function createConversation(
  conversations: readonly Conversation[],
  input: { kind: "dm" | "group"; name: string; handle?: string },
): { list: Conversation[]; created: Conversation } {
  const createdAt = new Date().toISOString();
  const created: Conversation = {
    id: makeId(input.kind === "group" ? "grp" : "dm"),
    kind: input.kind,
    name: input.name.trim(),
    handle: input.handle?.trim().replace(/^@+/, "") || undefined,
    memberCount: input.kind === "group" ? 2 : 2,
    unreadCount: 0,
    updatedAt: createdAt,
    messages: [],
  };
  return { list: [created, ...conversations], created };
}
