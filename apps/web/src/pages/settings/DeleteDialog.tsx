import { ShieldCheck } from "lucide-react";
import { useSettingsStore } from "@/store/settings";
import { useAnalysisStore } from "@/store/analysis";
import { toast } from "@/store/ui";
import { releaseAll } from "@/lib/imageCache";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Overlay";

export function DeleteDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { reset } = useSettingsStore();
  const refreshProfiles = useAnalysisStore((s) => s.refreshProfiles);
  const wipeLocalData = useAnalysisStore((s) => s.wipeLocalData);
  const deleteOpen = open;
  const setDeleteOpen = (value: boolean) => {
    if (!value) onClose();
  };
  return (
    <Modal
      open={deleteOpen}
      onClose={() => setDeleteOpen(false)}
      title="Delete all local data?"
      description="Every analysis, image, profile, chat, prompt and preference stored by FaceLab in this browser will be removed. Server-side API keys are not touched — remove those under Advanced → AI providers."
      footer={
        <>
          <Button size="sm" variant="ghost" onClick={() => setDeleteOpen(false)}>
            Cancel
          </Button>
          <Button
            size="sm"
            variant="danger"
            onClick={async () => {
              try {
                // Through the store: a save that is still pending would otherwise write the open
                // analysis back after everything has been deleted.
                await wipeLocalData();
                releaseAll();
                try {
                  localStorage.removeItem("facelab.settings.v2");
                } catch {
                  /* storage may be blocked */
                }
                reset();
                await refreshProfiles();
                setDeleteOpen(false);
                toast.success("Local data deleted");
              } catch (error) {
                toast.error("Deletion failed", error instanceof Error ? error.message : "Unknown error");
              }
            }}
          >
            Delete everything
          </Button>
        </>
      }
    >
      <div className="flex items-center gap-2 text-sm text-muted">
        <ShieldCheck className="h-4 w-4 text-warn" />
        Export a backup first if you might want this data later.
      </div>
    </Modal>
  );
}
