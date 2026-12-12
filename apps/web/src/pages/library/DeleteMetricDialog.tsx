import { useAnalysisStore } from "@/store/analysis";
import { toast } from "@/store/ui";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Overlay";

export const DeleteMetricDialog = ({
  deleting,
  onClose,
}: {
  deleting: { id: string; name: string } | null;
  onClose: () => void;
}) => {
  const removeCustomMetric = useAnalysisStore((s) => s.removeCustomMetric);
  const setDeleting = (_: null) => onClose();
  return (
    <Modal
      open={!!deleting}
      onClose={() => setDeleting(null)}
      title={deleting ? `Delete “${deleting.name}”?` : "Delete metric?"}
      description="The formula and its reference band go with it. Values already stored stay in their analyses, but the metric can no longer be recomputed or edited."
      footer={
        <>
          <Button size="sm" variant="ghost" onClick={() => setDeleting(null)}>
            Cancel
          </Button>
          <Button
            size="sm"
            variant="danger"
            onClick={() => {
              if (!deleting) return;
              removeCustomMetric(deleting.id);
              toast.info("Custom metric deleted", deleting.name);
              setDeleting(null);
            }}
          >
            Delete metric
          </Button>
        </>
      }
    >
      <p className="text-sm leading-relaxed text-muted">
        This removes the metric from the analysis it belongs to. Nothing else in the library is touched.
      </p>
    </Modal>
  );
};
