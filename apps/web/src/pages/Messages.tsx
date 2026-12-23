import * as React from "react";
import { Link, useSearchParams } from "react-router";
import { ArrowLeft, MessageCircle, Plus, ScanFace, Search, Send, Share2, Sparkles, Users, X } from "lucide-react";
import { Page } from "@/components/layout/Page";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Controls";
import { Glass } from "@/components/ui/Glass";
import { pickLocale, useLocale } from "@/lib/i18n";
import {
  QUICK_REACTIONS,
  appendScanCardMessage,
  appendTextMessage,
  createConversation,
  createLocalMessagesRepository,
  toggleMessageReaction,
  type ChatMessage,
  type Conversation,
  type ReactionEmoji,
  type ScanCardPayload,
} from "@/lib/social/messages";
import { cn } from "@/lib/utils";
import { useAnalysisLibrary } from "@/store/analysis";
import { useAuthStore } from "@/store/auth";

const formatShortTime = (iso: string, locale: "en" | "pl"): string => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString(locale === "pl" ? "pl-PL" : "en-US", { hour: "2-digit", minute: "2-digit" });
};

const formatShortDate = (iso: string, locale: "en" | "pl"): string => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(locale === "pl" ? "pl-PL" : "en-US", { day: "numeric", month: "short" });
};

function ScanCardBubble({ card, isOwn }: { card: ScanCardPayload; isOwn: boolean }) {
  const locale = useLocale();
  const L = <T,>(en: T, pl: T): T => pickLocale(locale, { en, pl });
  return (
    <div
      data-testid="shared-scan-card"
      className={cn(
        "mt-1 w-full max-w-[260px] overflow-hidden rounded-2xl border p-3.5 shadow-sm",
        isOwn
          ? "border-white/25 bg-white/15 text-canvas backdrop-blur-md"
          : "border-white/70 bg-panel/95 text-ink backdrop-blur-md",
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span
          className={cn(
            "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide",
            isOwn ? "bg-white/20 text-canvas" : "bg-accent/12 text-accent",
          )}
        >
          <ScanFace className="h-3 w-3" aria-hidden />
          FaceLab Card
        </span>
        <span className={cn("text-[11px]", isOwn ? "text-canvas/75" : "text-faint")}>
          {formatShortDate(card.dateIso, locale)}
        </span>
      </div>

      <div className="mt-2.5 flex items-end justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold leading-tight">{card.title}</div>
          {card.band && (
            <div className={cn("mt-0.5 truncate text-xs", isOwn ? "text-canvas/80" : "text-muted")}>{card.band}</div>
          )}
        </div>
        {card.score !== null && (
          <div className="numeric shrink-0 text-2xl font-bold leading-none">{Math.round(card.score)}</div>
        )}
      </div>

      {card.highlights.length > 0 && (
        <div className="mt-2.5 grid grid-cols-2 gap-1.5 border-t border-current/15 pt-2">
          {card.highlights.slice(0, 2).map((item) => (
            <div key={item.label} className="min-w-0">
              <div className={cn("truncate text-[10px]", isOwn ? "text-canvas/70" : "text-faint")}>{item.label}</div>
              <div className="numeric truncate text-xs font-semibold">{item.value}</div>
            </div>
          ))}
        </div>
      )}

      <div className="mt-2.5 text-[11px] font-medium opacity-85">
        {L("Shared via FaceLab", "Udostępniono przez FaceLab")}
      </div>
    </div>
  );
}

function MessageRow({
  message,
  isGroup,
  onReact,
}: {
  message: ChatMessage;
  isGroup: boolean;
  onReact: (emoji: ReactionEmoji) => void;
}) {
  const locale = useLocale();
  const hasReactions = Object.keys(message.reactions).length > 0;
  return (
    <div className={cn("flex min-w-0 flex-col gap-1", message.isOwn ? "items-end" : "items-start")}>
      {isGroup && !message.isOwn && (
        <span className="px-2 text-[11px] font-medium text-muted">{message.senderName}</span>
      )}
      <div
        className={cn(
          "max-w-[85%] rounded-[22px] px-3.5 py-2.5 shadow-sm sm:max-w-[75%]",
          message.isOwn ? "bg-ink text-canvas" : "border border-white/70 bg-panel/90 text-ink backdrop-blur-md",
        )}
      >
        {message.text && <p className="whitespace-pre-wrap break-words text-[15px] leading-snug">{message.text}</p>}
        {message.scanCard && <ScanCardBubble card={message.scanCard} isOwn={message.isOwn} />}
        <div className={cn("mt-1 text-right text-[10px]", message.isOwn ? "text-canvas/65" : "text-faint")}>
          {formatShortTime(message.createdAt, locale)}
        </div>
      </div>

      {/* Quick Reactions */}
      <div className={cn("flex flex-wrap items-center gap-1 px-1", message.isOwn ? "justify-end" : "justify-start")}>
        {QUICK_REACTIONS.map((emoji) => {
          const count = message.reactions[emoji] ?? 0;
          const active = message.myReactions.includes(emoji);
          if (!hasReactions && !active) {
            return (
              <button
                key={emoji}
                type="button"
                onClick={() => onReact(emoji)}
                aria-label={`${emoji}`}
                className="focusring rounded-full border border-transparent bg-panel/60 px-1.5 py-0.5 text-xs opacity-65 transition-all hover:border-line/70 hover:opacity-100"
              >
                {emoji}
              </button>
            );
          }
          return (
            <button
              key={emoji}
              type="button"
              aria-pressed={active}
              onClick={() => onReact(emoji)}
              className={cn(
                "focusring inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs transition-all",
                active
                  ? "border-accent/40 bg-accent/15 font-semibold text-accent"
                  : count > 0
                    ? "border-line/70 bg-panel/90 text-ink"
                    : "border-transparent bg-panel/50 opacity-55 hover:opacity-100",
              )}
            >
              <span>{emoji}</span>
              {count > 0 && <span className="numeric text-[11px]">{count}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export default function MessagesPage() {
  const locale = useLocale();
  const L = <T,>(en: T, pl: T): T => pickLocale(locale, { en, pl });
  const [searchParams, setSearchParams] = useSearchParams();
  const library = useAnalysisLibrary();
  const profile = useAuthStore((s) => s.profile);
  const myName = profile?.display_name || profile?.username || L("You", "Ty");

  const repoRef = React.useRef(createLocalMessagesRepository());
  const [conversations, setConversations] = React.useState<Conversation[]>(() => repoRef.current.load());
  const [activeId, setActiveId] = React.useState<string | null>(() => conversations[0]?.id ?? null);
  const [mobileShowThread, setMobileShowThread] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [draft, setDraft] = React.useState("");
  const [pickerOpen, setPickerOpen] = React.useState(false);
  const [newChatOpen, setNewChatOpen] = React.useState(false);
  const [newChatName, setNewChatName] = React.useState("");
  const [newChatKind, setNewChatKind] = React.useState<"group" | "dm">("group");

  const shareAnalysisId = searchParams.get("share");

  React.useEffect(() => {
    repoRef.current.save(conversations);
  }, [conversations]);

  React.useEffect(() => {
    if (shareAnalysisId) {
      setPickerOpen(true);
      if (activeId) setMobileShowThread(true);
    }
  }, [shareAnalysisId, activeId]);

  const filteredConversations = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter((c) => c.name.toLowerCase().includes(q) || (c.handle ?? "").toLowerCase().includes(q));
  }, [conversations, query]);

  const activeConversation = conversations.find((c) => c.id === activeId) ?? conversations[0] ?? null;

  const openConversation = (id: string) => {
    setActiveId(id);
    setMobileShowThread(true);
    setConversations((prev) => prev.map((c) => (c.id === id ? { ...c, unreadCount: 0 } : c)));
  };

  const handleSendText = (event: React.FormEvent) => {
    event.preventDefault();
    if (!activeConversation || !draft.trim()) return;
    setConversations((prev) => appendTextMessage(prev, activeConversation.id, draft, myName));
    setDraft("");
  };

  const handleShareScan = (analysisId: string, title: string, updatedAt: number) => {
    if (!activeConversation) return;
    const card: ScanCardPayload = {
      analysisId,
      title,
      score: null,
      band: L("Saved face scan", "Zapisany skan twarzy"),
      dateIso: new Date(updatedAt).toISOString(),
      highlights: [
        { label: L("Mode", "Tryb"), value: L("Local 3D", "Lokalne 3D") },
        { label: L("Privacy", "Prywatność"), value: L("On-device", "Na urządzeniu") },
      ],
    };
    setConversations((prev) => appendScanCardMessage(prev, activeConversation.id, card, draft, myName));
    setDraft("");
    setPickerOpen(false);
    if (shareAnalysisId) {
      const next = new URLSearchParams(searchParams);
      next.delete("share");
      setSearchParams(next, { replace: true });
    }
  };

  const handleCreateConversation = (event: React.FormEvent) => {
    event.preventDefault();
    if (!newChatName.trim()) return;
    const { list, created } = createConversation(conversations, {
      kind: newChatKind,
      name: newChatName,
    });
    setConversations(list);
    setActiveId(created.id);
    setMobileShowThread(true);
    setNewChatName("");
    setNewChatOpen(false);
  };

  return (
    <Page className="min-w-0 gap-4 overflow-x-hidden" data-testid="messages-page">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-title font-semibold tracking-tight text-ink">
            {L("Messages & Groups", "Wiadomości i Grupy")}
          </h1>
          <p className="mt-0.5 text-sm text-muted">
            {L(
              "Direct chats, private groups, and shareable FaceLab scan cards.",
              "Rozmowy 1:1, grupy znajomych i udostępnianie kart skanu FaceLab.",
            )}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            to="/groups"
            className="focusring inline-flex h-9 items-center gap-1.5 rounded-full border border-white/60 bg-panel/80 px-3.5 text-sm font-medium text-ink shadow-sm backdrop-blur-xl hover:bg-raised"
          >
            <Users className="h-4 w-4 text-accent" aria-hidden />
            {L("Groups", "Grupy")}
          </Link>
          <Button type="button" size="sm" onClick={() => setNewChatOpen((v) => !v)} className="h-9 rounded-full px-3.5">
            <Plus className="h-4 w-4" aria-hidden />
            {L("New", "Nowa")}
          </Button>
        </div>
      </div>

      {/* Inline New Conversation Creator */}
      {newChatOpen && (
        <Glass className="rounded-[24px] p-4">
          <form className="flex flex-wrap items-center gap-2.5" onSubmit={handleCreateConversation}>
            <div className="inline-flex rounded-full border border-line/70 bg-canvas/70 p-0.5">
              {(["group", "dm"] as const).map((kind) => (
                <button
                  key={kind}
                  type="button"
                  onClick={() => setNewChatKind(kind)}
                  className={cn(
                    "focusring rounded-full px-3 py-1 text-xs font-medium",
                    newChatKind === kind ? "bg-ink text-canvas" : "text-muted hover:text-ink",
                  )}
                >
                  {kind === "group" ? L("Group", "Grupa") : L("1:1 Chat", "Czat 1:1")}
                </button>
              ))}
            </div>
            <Input
              value={newChatName}
              onChange={(e) => setNewChatName(e.target.value)}
              placeholder={
                newChatKind === "group" ? L("Group name…", "Nazwa grupy…") : L("Person's name…", "Imię lub @nick…")
              }
              className="h-10 min-w-[180px] flex-1 rounded-full bg-panel/90 px-4"
            />
            <Button type="submit" size="sm" disabled={!newChatName.trim()} className="h-10 rounded-full px-4">
              {L("Create", "Utwórz")}
            </Button>
            <button
              type="button"
              onClick={() => setNewChatOpen(false)}
              className="focusring flex h-9 w-9 items-center justify-center rounded-full text-muted hover:bg-raised"
              aria-label={L("Cancel", "Anuluj")}
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          </form>
        </Glass>
      )}

      {/* 2-Column Desktop / List->Thread Mobile */}
      <div className="grid min-h-[520px] min-w-0 grid-cols-1 gap-4 lg:grid-cols-[320px_minmax(0,1fr)]">
        {/* Conversation List */}
        <Glass
          className={cn(
            "flex min-w-0 flex-col overflow-hidden rounded-[28px] p-3",
            mobileShowThread && "hidden lg:flex",
          )}
          data-testid="messages-list"
        >
          <div className="relative mb-2.5">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-faint"
              aria-hidden
            />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={L("Search chats…", "Szukaj rozmów…")}
              className="h-10 rounded-full bg-canvas/70 pl-9 text-sm"
            />
          </div>

          <div className="flex flex-1 flex-col gap-1 overflow-y-auto">
            {filteredConversations.map((conv) => {
              const last = conv.messages[conv.messages.length - 1];
              const active = activeConversation?.id === conv.id;
              return (
                <button
                  key={conv.id}
                  type="button"
                  onClick={() => openConversation(conv.id)}
                  className={cn(
                    "focusring flex min-w-0 items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition-all",
                    active ? "bg-accent/12 text-ink" : "hover:bg-panel/80",
                  )}
                >
                  <span
                    className={cn(
                      "flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-sm font-semibold",
                      conv.kind === "group" ? "bg-accent/15 text-accent" : "bg-raised text-ink",
                    )}
                  >
                    {conv.kind === "group" ? (
                      <Users className="h-5 w-5" aria-hidden />
                    ) : (
                      conv.name.slice(0, 2).toUpperCase()
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-semibold text-ink">{conv.name}</span>
                      <span className="shrink-0 text-[11px] text-faint">{formatShortTime(conv.updatedAt, locale)}</span>
                    </div>
                    <div className="mt-0.5 flex items-center justify-between gap-2">
                      <span className="truncate text-xs text-muted">
                        {last?.scanCard
                          ? `📊 ${last.scanCard.title}`
                          : last?.text || L("Start the conversation", "Rozpocznij rozmowę")}
                      </span>
                      {conv.unreadCount > 0 && (
                        <span className="flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-full bg-accent px-1.5 text-[10px] font-bold text-white">
                          {conv.unreadCount}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </Glass>

        {/* Active Thread */}
        <Glass
          className={cn(
            "flex min-h-[480px] min-w-0 flex-col overflow-hidden rounded-[28px]",
            !mobileShowThread && "hidden lg:flex",
          )}
          data-testid="messages-thread"
        >
          {activeConversation ? (
            <>
              <div className="flex items-center justify-between gap-3 border-b border-line/60 bg-panel/60 px-4 py-3 backdrop-blur-xl">
                <div className="flex min-w-0 items-center gap-2.5">
                  <button
                    type="button"
                    aria-label={L("Back to conversations", "Wróć do listy rozmów")}
                    onClick={() => setMobileShowThread(false)}
                    className="focusring flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-ink hover:bg-raised lg:hidden"
                  >
                    <ArrowLeft className="h-4 w-4" aria-hidden />
                  </button>
                  <span
                    className={cn(
                      "flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
                      activeConversation.kind === "group" ? "bg-accent/15 text-accent" : "bg-raised text-ink",
                    )}
                  >
                    {activeConversation.kind === "group" ? (
                      <Users className="h-4 w-4" aria-hidden />
                    ) : (
                      activeConversation.name.slice(0, 2).toUpperCase()
                    )}
                  </span>
                  <div className="min-w-0">
                    <h2 className="truncate text-[15px] font-semibold text-ink">{activeConversation.name}</h2>
                    <p className="truncate text-xs text-muted">
                      {activeConversation.kind === "group"
                        ? L(`${activeConversation.memberCount} members`, `${activeConversation.memberCount} osób`)
                        : activeConversation.handle
                          ? `@${activeConversation.handle}`
                          : L("Direct message", "Wiadomość prywatna")}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setPickerOpen((v) => !v)}
                  className="focusring inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-accent/30 bg-accent/10 px-3 text-xs font-semibold text-accent hover:bg-accent/15"
                >
                  <Share2 className="h-3.5 w-3.5" aria-hidden />
                  <span>{L("Share scan", "Udostępnij skan")}</span>
                </button>
              </div>

              {/* Scan Card Picker Drawer */}
              {pickerOpen && (
                <div className="border-b border-line/60 bg-accent/[0.04] p-3">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink">
                      <Sparkles className="h-3.5 w-3.5 text-accent" aria-hidden />
                      {L("Pick a saved scan to share", "Wybierz zapisany skan do wysłania")}
                    </span>
                    <button
                      type="button"
                      onClick={() => setPickerOpen(false)}
                      className="focusring rounded-full p-1 text-muted hover:bg-raised"
                      aria-label={L("Close", "Zamknij")}
                    >
                      <X className="h-3.5 w-3.5" aria-hidden />
                    </button>
                  </div>
                  {library.length === 0 ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line/60 bg-panel/80 px-3 py-2.5 text-xs text-muted">
                      <span>{L("No saved scans yet.", "Brak zapisanych skanów.")}</span>
                      <Link to="/new" className="font-semibold text-accent hover:underline">
                        {L("Start a 3D scan →", "Zrób skan 3D →")}
                      </Link>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {library.slice(0, 6).map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleShareScan(item.id, item.name, item.updatedAt)}
                          className={cn(
                            "focusring flex items-center justify-between gap-2 rounded-2xl border bg-panel/90 px-3 py-2 text-left transition-colors hover:border-accent/40",
                            shareAnalysisId === item.id ? "border-accent ring-1 ring-accent/40" : "border-line/70",
                          )}
                        >
                          <div className="min-w-0">
                            <div className="truncate text-xs font-semibold text-ink">{item.name}</div>
                            <div className="text-[11px] text-faint">
                              {formatShortDate(new Date(item.updatedAt).toISOString(), locale)}
                            </div>
                          </div>
                          <span className="shrink-0 rounded-full bg-accent/12 px-2 py-0.5 text-[11px] font-semibold text-accent">
                            {L("Send", "Wyślij")}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Messages Stream */}
              <div className="flex flex-1 flex-col gap-3 overflow-y-auto p-4">
                {activeConversation.messages.length === 0 ? (
                  <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center text-muted">
                    <MessageCircle className="h-8 w-8 text-faint" aria-hidden />
                    <p className="text-sm font-medium text-ink">
                      {L("Say hello or share a scan card.", "Przywitaj się lub udostępnij kartę skanu.")}
                    </p>
                  </div>
                ) : (
                  activeConversation.messages.map((msg) => (
                    <MessageRow
                      key={msg.id}
                      message={msg}
                      isGroup={activeConversation.kind === "group"}
                      onReact={(emoji) =>
                        setConversations((prev) => toggleMessageReaction(prev, activeConversation.id, msg.id, emoji))
                      }
                    />
                  ))
                )}
              </div>

              {/* Composer */}
              <form
                onSubmit={handleSendText}
                className="flex items-center gap-2 border-t border-line/60 bg-panel/70 p-3 backdrop-blur-xl"
              >
                <button
                  type="button"
                  onClick={() => setPickerOpen((v) => !v)}
                  aria-label={L("Share scan card", "Udostępnij kartę skanu")}
                  className="focusring flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-line/70 bg-panel text-accent hover:bg-raised"
                >
                  <ScanFace className="h-5 w-5" aria-hidden />
                </button>
                <Input
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder={L("Message…", "Napisz wiadomość…")}
                  className="h-10 min-w-0 flex-1 rounded-full bg-canvas/80 px-4 text-[15px]"
                />
                <Button
                  type="submit"
                  size="sm"
                  disabled={!draft.trim()}
                  className="h-10 w-10 shrink-0 rounded-full p-0"
                  aria-label={L("Send message", "Wyślij wiadomość")}
                >
                  <Send className="h-4 w-4" aria-hidden />
                </Button>
              </form>
            </>
          ) : null}
        </Glass>
      </div>
    </Page>
  );
}
