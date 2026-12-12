import * as React from "react";
import { MessageSquare, Trash2 } from "lucide-react";
import { toast } from "@/store/ui";
import { deletePrompt, listPrompts, savePrompt, type SavedPrompt } from "@/lib/persistence";
import { formatRelative, uid } from "@/lib/utils";
import { Button, IconButton } from "@/components/ui/Button";
import { EmptyState, Panel, PanelHeader, Skeleton } from "@/components/ui/Surfaces";
import { Field, Input, Textarea } from "@/components/ui/Controls";
import { Modal } from "@/components/ui/Overlay";

export const Prompts = () => {
  /** The prompt a deletion waits on: a saved question cannot be recovered. */
  const [deletingPrompt, setDeletingPrompt] = React.useState<{ id: string; title: string } | null>(null);
  const [prompts, setPrompts] = React.useState<SavedPrompt[]>([]);
  const [title, setTitle] = React.useState("");
  const [body, setBody] = React.useState("");
  const [loaded, setLoaded] = React.useState(false);

  const refresh = React.useCallback(async () => {
    const next = await listPrompts();
    setPrompts(next.sort((a, b) => b.createdAt - a.createdAt));
    setLoaded(true);
  }, []);

  React.useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-[1fr_360px]">
        <Panel>
          <PanelHeader
            title="Saved prompts"
            subtitle="Reusable questions for FaceGPT. Stored locally alongside your analyses."
            dense
          />
          <div className="divide-y divide-line/60">
            {!loaded && (
              <div className="space-y-2 px-3 py-3">
                <Skeleton className="h-4 w-2/3" />
                <Skeleton className="h-3 w-1/2" />
              </div>
            )}
            {loaded && prompts.length === 0 && (
              <EmptyState
                icon={<MessageSquare className="h-4 w-4" />}
                title="No saved prompts yet"
                description="Save the questions you ask FaceGPT repeatedly. They are stored in this browser beside your analyses and are never sent anywhere until you use one."
                className="py-8"
              />
            )}
            {prompts.map((prompt) => (
              <div key={prompt.id} className="flex items-start gap-2 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <div className="text-sm text-ink">{prompt.title}</div>
                  <p className="mt-0.5 whitespace-pre-wrap text-xs leading-snug text-faint">{prompt.body}</p>
                  <div className="mt-0.5 text-2xs text-faint">{formatRelative(prompt.createdAt)}</div>
                </div>
                <IconButton
                  label="Delete prompt"
                  size="xs"
                  onClick={() => setDeletingPrompt({ id: prompt.id, title: prompt.title })}
                >
                  <Trash2 className="h-3 w-3" />
                </IconButton>
              </div>
            ))}
          </div>
        </Panel>
        <Panel>
          <PanelHeader title="New prompt" dense />
          <div className="space-y-2 p-3">
            <Field label="Title">
              <Input
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="Where is my weakest proportion?"
              />
            </Field>
            <Field label="Prompt text">
              <Textarea
                value={body}
                onChange={(event) => setBody(event.target.value)}
                rows={4}
                placeholder="Explain which measured proportion is furthest from its band and what would change it."
              />
            </Field>
            <Button
              size="sm"
              variant="primary"
              onClick={async () => {
                if (!title.trim() || !body.trim()) {
                  toast.warn("Incomplete prompt", "A title and body are both required.");
                  return;
                }
                await savePrompt({
                  id: uid("p"),
                  title: title.trim(),
                  body: body.trim(),
                  createdAt: Date.now(),
                  tags: [],
                });
                setTitle("");
                setBody("");
                await refresh();
                toast.success("Prompt saved");
              }}
            >
              Save prompt
            </Button>
          </div>
        </Panel>
      </div>

      <Modal
        open={!!deletingPrompt}
        onClose={() => setDeletingPrompt(null)}
        title={deletingPrompt ? `Delete “${deletingPrompt.title}”?` : "Delete prompt?"}
        description="Saved prompts are reusable questions for FaceGPT. This one is removed from this browser."
        footer={
          <>
            <Button size="sm" variant="ghost" onClick={() => setDeletingPrompt(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="danger"
              onClick={async () => {
                if (!deletingPrompt) return;
                const removed = deletingPrompt;
                setDeletingPrompt(null);
                try {
                  await deletePrompt(removed.id);
                  await refresh();
                  toast.info("Prompt deleted", removed.title);
                } catch (error) {
                  toast.error("Could not delete the prompt", error instanceof Error ? error.message : undefined);
                }
              }}
            >
              Delete prompt
            </Button>
          </>
        }
      >
        <p className="text-sm leading-relaxed text-muted">Conversations already written with it are not changed.</p>
      </Modal>
    </>
  );
};
