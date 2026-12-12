import * as React from "react";
import { Link } from "react-router";
import { ChevronDown, MessageSquarePlus, Send, Trash2, Eye, AlertTriangle } from "lucide-react";
import { useAnalysisLibrary } from "@/store/analysis";
import { useSettingsStore } from "@/store/settings";
import { useAI } from "@/hooks/useAI";
import { buildGrounding, suggestedPrompts } from "@/ai/grounding";
import { computeAnalysis } from "@facelab/domain/analysis/compute";
import { chatWithFaceGPT, fetchModels, AIError } from "@/ai/client";
import { PROVIDER_BY_ID, type ModelInfo } from "@facelab/ai/catalog";
import {
  deleteChat,
  listChats,
  listPrompts,
  saveChat,
  type ChatMessageRecord,
  type ChatRecord,
  type SavedPrompt,
} from "@/lib/persistence";
import { cn, formatRelative, uid } from "@/lib/utils";
import { Button, IconButton } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Indicators";
import { Callout, EmptyState, Panel, PanelHeader } from "@/components/ui/Surfaces";
import { Select } from "@/components/ui/Controls";
import { AIOffCard } from "@/components/analysis/AIOffCard";

const MessageBubble = ({ message }: { message: ChatMessageRecord }) => {
  const isUser = message.role === "user";
  return (
    <div className={cn("flex gap-2", isUser ? "justify-end" : "justify-start")}>
      {!isUser && (
        <span className="mt-1 h-5 w-5 shrink-0 rounded-full border border-ai/40 bg-ai/10 text-center text-2xs leading-[18px] text-ai">
          AI
        </span>
      )}
      <div className={cn("max-w-[78%] space-y-1", isUser && "text-right")}>
        <div
          className={cn(
            "whitespace-pre-wrap rounded-lg px-3 py-2 text-base leading-relaxed",
            isUser ? "bg-raised text-ink" : "border border-ai/25 bg-ai/[0.04] text-muted",
          )}
        >
          {message.content}
        </div>
        <div className={cn("flex items-center gap-1.5 text-2xs text-faint", isUser ? "justify-end" : "justify-start")}>
          {message.error && <span className="text-bad">error</span>}
          {!isUser && message.model && (
            <span>
              {message.provider} · {message.model}
            </span>
          )}
          <span>{formatRelative(message.at)}</span>
        </div>
      </div>
    </div>
  );
};

export default function FaceGPTPage() {
  const library = useAnalysisLibrary();
  const settings = useSettingsStore((s) => s.settings);
  const ai = useAI();

  const [chats, setChats] = React.useState<ChatRecord[]>([]);
  /** The folded list of conversations shown below `lg`; closed again when one of them is opened. */
  const foldRef = React.useRef<HTMLDetailsElement>(null);
  const [activeId, setActiveId] = React.useState<string | null>(null);
  const [messages, setMessages] = React.useState<ChatMessageRecord[]>([]);
  const [analysisId, setAnalysisId] = React.useState<string | null>(null);
  const [providerId, setProviderId] = React.useState<string>("");
  const [model, setModel] = React.useState<string>("");
  const [models, setModels] = React.useState<ModelInfo[]>([]);
  const [loadingModels, setLoadingModels] = React.useState(false);
  const [input, setInput] = React.useState("");
  const [sending, setSending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [showGrounding, setShowGrounding] = React.useState(false);
  const [prompts, setPrompts] = React.useState<SavedPrompt[]>([]);

  const activeAnalysis = library.find((analysis) => analysis.id === analysisId) ?? null;

  const grounding = React.useMemo(() => {
    if (!activeAnalysis)
      return "No analysis is selected. Answer only general questions and say that no measurements are loaded.";
    return buildGrounding(activeAnalysis, computeAnalysis(activeAnalysis));
  }, [activeAnalysis]);

  // Deep link from the metric detail panel: /facegpt?q=…
  React.useEffect(() => {
    const query = new URLSearchParams(window.location.search).get("q");
    if (query) setInput(query);
  }, []);

  // Load chats and saved prompts.
  React.useEffect(() => {
    if (!settings.privacy.rememberChats) return;
    void listChats().then((next) => {
      const sorted = next.sort((a, b) => b.updatedAt - a.updatedAt);
      setChats(sorted);
      if (sorted[0]) {
        setActiveId(sorted[0].id);
        setMessages(sorted[0].messages);
        setAnalysisId(sorted[0].analysisId);
        if (sorted[0].provider) setProviderId(sorted[0].provider);
        if (sorted[0].model) setModel(sorted[0].model);
      }
    });
    void listPrompts().then((next) => setPrompts(next.slice(0, 4)));
  }, [settings.privacy.rememberChats]);

  // Initial analysis + provider selection.
  React.useEffect(() => {
    if (!analysisId && library.length > 0) setAnalysisId(library[0].id);
  }, [library, analysisId]);

  React.useEffect(() => {
    if (providerId) return;
    const binding = ai.bindingFor("facegpt");
    if (binding) {
      setProviderId(binding.providerId);
      setModel(binding.model);
    }
  }, [ai, providerId]);

  // Load the model list for the selected provider.
  React.useEffect(() => {
    if (!providerId) return;
    let cancelled = false;
    setLoadingModels(true);
    void fetchModels(providerId)
      .then((result) => {
        if (cancelled) return;
        setModels(result.models);
        if (!model || !result.models.some((item) => item.id === model)) {
          setModel(result.models[0]?.id ?? PROVIDER_BY_ID[providerId]?.suggestedModels[0] ?? "");
        }
      })
      .catch(() => {
        if (!cancelled) setModels((PROVIDER_BY_ID[providerId]?.suggestedModels ?? []).map((id) => ({ id, label: id })));
      })
      .finally(() => {
        if (!cancelled) setLoadingModels(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [providerId]);

  const persist = async (nextMessages: ChatMessageRecord[], title?: string) => {
    if (!settings.privacy.rememberChats) return;
    const id = activeId ?? uid("chat");
    const record: ChatRecord = {
      id,
      title:
        title ??
        chats.find((chat) => chat.id === id)?.title ??
        nextMessages.find((m) => m.role === "user")?.content.slice(0, 60) ??
        "New conversation",
      createdAt: chats.find((chat) => chat.id === id)?.createdAt ?? Date.now(),
      updatedAt: Date.now(),
      analysisId,
      provider: providerId || null,
      model: model || null,
      messages: nextMessages,
    };
    await saveChat(record);
    setChats((current) =>
      [record, ...current.filter((chat) => chat.id !== id)].sort((a, b) => b.updatedAt - a.updatedAt),
    );
    if (!activeId) setActiveId(id);
  };

  const send = async () => {
    const text = input.trim();
    if (!text || sending) return;
    if (!providerId || !model) {
      setError("Choose a provider and model first. Configure one in Settings → Advanced → AI providers.");
      return;
    }
    const userMessage: ChatMessageRecord = { id: uid("msg"), role: "user", content: text, at: Date.now() };
    const history = [...messages, userMessage];
    setMessages(history);
    setInput("");
    setSending(true);
    setError(null);
    try {
      const response = await chatWithFaceGPT({
        providerId,
        model,
        messages: history
          .filter((message) => message.role !== "system" && !message.error)
          .map((message) => ({ role: message.role as "user" | "assistant", content: message.content })),
        grounding,
        temperature: settings.ai.temperature,
        maxTokens: settings.ai.maxTokens,
        // Settings → AI → Request timeout; clamped again on the server.
        timeoutMs: settings.ai.requestTimeoutMs,
      });
      const assistantMessage: ChatMessageRecord = {
        id: uid("msg"),
        role: "assistant",
        content: response.text,
        at: response.at,
        provider: response.providerId,
        model: response.model,
      };
      const next = [...history, assistantMessage];
      setMessages(next);
      await persist(next);
    } catch (err) {
      const message =
        err instanceof AIError
          ? `${err.message}${err.detail ? `\n\n${err.detail}` : ""}`
          : err instanceof Error
            ? err.message
            : "Unknown error";
      setError(message);
      const failure: ChatMessageRecord = {
        id: uid("msg"),
        role: "assistant",
        content: `The request failed: ${message}`,
        at: Date.now(),
        provider: providerId,
        model,
        error: message,
      };
      const next = [...history, failure];
      setMessages(next);
      await persist(next);
    } finally {
      setSending(false);
    }
  };

  const newChat = () => {
    setActiveId(null);
    setMessages([]);
    setError(null);
    setInput("");
  };

  const providerOptions = ai.providers.filter(
    (provider) => provider.hasKey || !PROVIDER_BY_ID[provider.id]?.requiresKey,
  );

  // The saved conversations and prompts, written once and shown twice: as a column beside the chat
  // from `lg`, and folded above it below that — where the column used to be left out altogether, so a
  // phone could neither open nor delete a saved conversation.
  const conversationList = (
    <>
      {chats.length === 0 && <div className="px-2.5 py-3 text-xs text-faint">No saved chats.</div>}
      {chats.map((chat) => (
        <div
          key={chat.id}
          className={cn(
            "group flex items-start gap-1 border-b border-line/50 px-2 py-1.5",
            activeId === chat.id && "bg-raised/50",
          )}
          data-testid="conversation"
          data-chat-id={chat.id}
        >
          <button
            onClick={() => {
              setActiveId(chat.id);
              setMessages(chat.messages);
              setAnalysisId(chat.analysisId);
              if (chat.provider) setProviderId(chat.provider);
              if (chat.model) setModel(chat.model);
              foldRef.current?.removeAttribute("open"); // the chat it opened is under the fold
            }}
            className="min-w-0 flex-1 text-left"
          >
            {/* One line in the 220 px column; the whole title where there is the width of the screen. */}
            <div className="break-words text-sm text-ink lg:truncate">{chat.title}</div>
            <div className="text-2xs text-faint">
              {formatRelative(chat.updatedAt)} · {chat.messages.length} msg
            </div>
          </button>
          <IconButton
            label="Delete conversation"
            size="xs"
            // Shown at rest on a touch screen: nothing hovers there, and a button nobody sees still took the tap.
            className="opacity-0 focus-visible:opacity-100 group-hover:opacity-100 coarse:opacity-100"
            onClick={async () => {
              await deleteChat(chat.id);
              setChats((current) => current.filter((item) => item.id !== chat.id));
              if (activeId === chat.id) newChat();
            }}
          >
            <Trash2 className="h-3 w-3" />
          </IconButton>
        </div>
      ))}
    </>
  );
  const savedPrompts =
    prompts.length > 0 ? (
      <>
        <div className="micro-label mb-1">Saved prompts</div>
        <div className="space-y-1">
          {prompts.map((prompt) => (
            <button
              key={prompt.id}
              onClick={() => {
                setInput(prompt.body);
                foldRef.current?.removeAttribute("open");
              }}
              className="block w-full break-words text-left text-xs text-muted hover:text-ink lg:truncate"
            >
              {prompt.title}
            </button>
          ))}
        </div>
        <Link to="/library" className="tap-link mt-1 inline-block text-2xs text-accent hover:underline">
          Manage prompts
        </Link>
      </>
    ) : null;

  const aiOff = !ai.loading && (Boolean(ai.error) || providerOptions.length === 0);

  if (aiOff) {
    return (
      <div className="mx-auto flex max-w-[960px] flex-col gap-4 p-4 lg:p-6" data-testid="facegpt-ai-off">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">FaceGPT</h1>
          <p className="mt-1 max-w-2xl text-[15px] leading-relaxed text-muted">
            Ask about your own measurements. It only sees the numbers of one analysis and never measures anything.
          </p>
        </div>
        <AIOffCard unreachable={Boolean(ai.error)} />
        {chats.length > 0 && (
          <Panel>
            <PanelHeader title="Saved conversations" dense />
            <div className="divide-y divide-line/60">
              {chats.map((chat) => (
                <div key={chat.id} className="px-3 py-2 text-sm text-muted">
                  <div className="font-medium text-ink">{chat.title}</div>
                  <div className="text-2xs text-faint">
                    {formatRelative(chat.updatedAt)} · {chat.messages.length} msg
                  </div>
                </div>
              ))}
            </div>
          </Panel>
        )}
      </div>
    );
  }

  return (
    // From `lg` the page is as high as the window and only the conversation scrolls. Below that the
    // heading, three fields and the folded list take most of a phone's screen: at that height the
    // conversation was left a strip a few lines high. There the page is at least as high as the screen
    // and scrolls, and the conversation keeps a height of its own (`min-h` on its panel).
    <div className="mx-auto flex min-h-[calc(100vh-56px)] max-w-[1240px] flex-col gap-3 p-4 lg:h-[calc(100vh-56px)] lg:min-h-0 lg:p-6">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">FaceGPT</h1>
          <p className="mt-1 max-w-2xl text-[15px] leading-relaxed text-muted">
            Ask about your own measurements. It only sees the numbers of one analysis and never measures anything.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Select
            aria-label="Analysis to talk about"
            value={analysisId ?? ""}
            onChange={(event) => setAnalysisId(event.target.value)}
            className="h-7 w-[150px] text-sm"
          >
            {library.length === 0 && <option value="">No analysis</option>}
            {library.map((analysis) => (
              <option key={analysis.id} value={analysis.id}>
                {analysis.name}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Provider"
            value={providerId}
            onChange={(event) => {
              setProviderId(event.target.value);
              setModel("");
            }}
            className="h-7 w-[140px] text-sm"
          >
            {providerOptions.length === 0 && <option value="">No provider</option>}
            {providerOptions.map((provider) => (
              <option key={provider.id} value={provider.id}>
                {PROVIDER_BY_ID[provider.id]?.label ?? provider.id}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Model"
            value={model}
            onChange={(event) => setModel(event.target.value)}
            className="h-7 w-[160px] text-sm"
          >
            {loadingModels && <option value="">loading…</option>}
            {models.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label ?? item.id}
              </option>
            ))}
            {!loadingModels && models.length === 0 && model && <option value={model}>{model}</option>}
          </Select>
          <Button
            size="sm"
            variant="secondary"
            onClick={newChat}
            leadingIcon={<MessageSquarePlus className="h-3.5 w-3.5" />}
          >
            New
          </Button>
        </div>
      </div>

      <details
        ref={foldRef}
        className="rounded-lg border border-line bg-panel/60 lg:hidden"
        data-testid="conversations-fold"
      >
        <summary className="cursor-pointer select-none px-3 py-2 text-sm leading-6 text-muted">
          Conversations <span className="numeric text-faint">· {chats.length} saved</span>
          {prompts.length > 0 && <span className="numeric text-faint"> · {prompts.length} prompts</span>}
        </summary>
        <div className="max-h-[40vh] overflow-y-auto border-t border-line">
          {conversationList}
          {savedPrompts && <div className="p-2">{savedPrompts}</div>}
        </div>
      </details>

      <div className="grid grid-cols-1 min-h-0 flex-1 gap-3 lg:grid-cols-[220px_1fr]">
        <div className="hidden flex-col gap-2 lg:flex">
          <Panel className="min-h-0 flex-1 overflow-hidden">
            <PanelHeader title="Conversations" dense />
            <div className="max-h-full overflow-y-auto">{conversationList}</div>
          </Panel>
          {savedPrompts && <Panel className="p-2">{savedPrompts}</Panel>}
        </div>

        <Panel className="flex min-h-[26rem] flex-col lg:min-h-0">
          {/* Wraps: beside three labels the button was a column one word wide on a narrow screen. */}
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-b border-line px-3 py-1.5">
            <button
              onClick={() => setShowGrounding((value) => !value)}
              className="flex shrink-0 items-center gap-1 whitespace-nowrap text-xs text-faint hover:text-ink"
            >
              <Eye className="h-3 w-3" />
              {showGrounding ? "Hide what the model sees" : "Show what the model sees"}
              <ChevronDown className={cn("h-3 w-3 transition-transform", showGrounding && "rotate-180")} />
            </button>
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              {activeAnalysis && <Badge tone="neutral">{activeAnalysis.name}</Badge>}
              {providerId && <Badge tone="ai">{PROVIDER_BY_ID[providerId]?.label ?? providerId}</Badge>}
              {providerId && PROVIDER_BY_ID[providerId]?.local && <Badge tone="good">local</Badge>}
            </div>
          </div>

          {showGrounding && (
            <pre className="max-h-[220px] overflow-auto border-b border-line bg-canvas/60 p-2 text-2xs leading-relaxed text-faint">
              {grounding}
            </pre>
          )}

          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3" data-testid="chat-messages">
            {messages.length === 0 && (
              <div className="mx-auto max-w-md space-y-3 pt-6">
                {!activeAnalysis && (
                  <EmptyState
                    icon={<AlertTriangle className="h-4 w-4" />}
                    title="No analysis selected"
                    description="Pick an analysis above. Without one, FaceGPT can only answer general questions and will say so."
                  />
                )}
                <div>
                  <div className="micro-label mb-1.5">Try one of these</div>
                  <div className="space-y-1">
                    {suggestedPrompts.map((prompt) => (
                      <button
                        key={prompt}
                        onClick={() => setInput(prompt)}
                        className="block w-full rounded border border-line px-2 py-1.5 text-left text-sm text-muted transition-colors hover:border-accent/30 hover:text-ink"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
            {messages.map((message) => (
              <MessageBubble key={message.id} message={message} />
            ))}
            {sending && (
              <div className="flex items-center gap-2 text-sm text-faint">
                <span className="h-3 w-3 animate-spin rounded-full border border-ai/50 border-t-transparent" />
                {PROVIDER_BY_ID[providerId]?.label ?? "Model"} is answering…
              </div>
            )}
          </div>

          {error && (
            <div className="border-t border-line px-3 py-1.5">
              <Callout tone="warn" title="Request failed">
                <span className="whitespace-pre-wrap text-xs">{error}</span>
              </Callout>
            </div>
          )}

          <div className="border-t border-line p-2">
            {/* The field over the button below `sm`: beside it the field was 190 px wide at 320 px, and
                what it asks for — the placeholder — did not fit its two lines. */}
            <div className="flex flex-col gap-1.5 sm:flex-row sm:items-end">
              <textarea
                value={input}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    void send();
                  }
                }}
                rows={2}
                placeholder={
                  providerId
                    ? "Ask about your measurements… (Enter to send, Shift+Enter for a new line)"
                    : "Configure a provider in Settings → Advanced → AI providers to start a conversation"
                }
                aria-label="Message"
                className="min-h-[44px] w-full resize-none rounded border border-line bg-canvas px-2 py-1.5 text-base text-ink outline-none focus:border-accent/50 sm:w-auto sm:flex-1"
              />
              <Button
                size="sm"
                variant="primary"
                className="self-end"
                onClick={() => void send()}
                disabled={!input.trim() || sending}
                leadingIcon={<Send className="h-3.5 w-3.5" />}
              >
                Send
              </Button>
            </div>
            <div className="mt-1 px-0.5 text-2xs leading-relaxed text-faint">
              {providerId && PROVIDER_BY_ID[providerId]?.local
                ? "This provider runs locally: your text and measurements do not leave the machine."
                : "Your message, the numeric summary above and the conversation history are sent to the selected provider. No photograph is attached."}
            </div>
          </div>
        </Panel>
      </div>
    </div>
  );
}
