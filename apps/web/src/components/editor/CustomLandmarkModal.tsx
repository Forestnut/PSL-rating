import { Field } from "@/components/ui/Controls";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Overlay";

interface CustomLandmarkModalProps {
  /** Where the landmark goes, in image pixels; the dialog is open while this is set. */
  point: { x: number; y: number } | null;
  name: string;
  onName: (name: string) => void;
  onClose: () => void;
  onAdd: () => void;
}

/** Asks for the name of a custom landmark placed with the custom tool. */
export const CustomLandmarkModal = ({ point, name, onName, onClose, onAdd }: CustomLandmarkModalProps) => (
  <Modal
    open={!!point}
    onClose={onClose}
    title="New custom landmark"
    description="Custom landmarks are available to your own formulas and measurements. They are never merged into the anatomical catalogue."
    footer={
      <>
        <Button size="sm" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button size="sm" variant="primary" disabled={!name.trim()} onClick={onAdd}>
          Add landmark
        </Button>
      </>
    }
  >
    <Field label="Landmark name" hint="For example: “left alar crease” or “cervical point”.">
      <input
        value={name}
        onChange={(event) => onName(event.target.value)}
        autoFocus
        placeholder="Landmark name"
        className="w-full rounded border border-line bg-canvas px-2 py-1.5 text-base text-ink outline-none focus:border-accent/60"
      />
    </Field>
    {point && (
      <div className="numeric mt-2 text-xs text-faint">
        x {point.x.toFixed(1)} · y {point.y.toFixed(1)}
      </div>
    )}
  </Modal>
);
