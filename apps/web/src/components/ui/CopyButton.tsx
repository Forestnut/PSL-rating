"use client";

/**
 * Copy control with a manual fallback.
 *
 * If the browser blocks clipboard access (permissions policy, insecure context, unfocused document)
 * the value is shown in a dialog with the text pre-selected, so the user can copy it with the
 * keyboard. No exception reaches the console and no capability silently disappears.
 */
import * as React from "react";
import { Copy } from "lucide-react";
import { copyText } from "@/lib/clipboard";
import { toast } from "@/store/ui";
import { cn } from "@/lib/utils";
import { Button, IconButton } from "./Button";
import { Modal } from "./Overlay";

const preview = (value: string): string => (value.length > 48 ? `${value.slice(0, 45)}…` : value);

export const CopyButton = ({
  value,
  label = "Copy",
  children,
  iconOnly = false,
  size = "xs",
  className,
  title,
}: {
  value: string;
  label?: string;
  /** Custom button content; when provided the component renders a plain button instead of an icon button. */
  children?: React.ReactNode;
  iconOnly?: boolean;
  size?: "xs" | "sm" | "md";
  className?: string;
  title?: string;
}) => {
  const [fallbackOpen, setFallbackOpen] = React.useState(false);
  const [failure, setFailure] = React.useState<string | null>(null);
  const areaRef = React.useRef<HTMLTextAreaElement>(null);

  const copy = async () => {
    const result = await copyText(value);
    if (result.ok) {
      toast.success("Copied", preview(value));
      return;
    }
    setFailure(result.error ?? "Clipboard access was blocked.");
    setFallbackOpen(true);
  };

  React.useEffect(() => {
    if (!fallbackOpen) return;
    const area = areaRef.current;
    if (!area) return;
    area.focus();
    area.select();
  }, [fallbackOpen]);

  return (
    <>
      {children ? (
        <button type="button" onClick={() => void copy()} className={className} title={title ?? label}>
          {children}
        </button>
      ) : iconOnly ? (
        <IconButton label={label} size={size} variant="ghost" className={className} onClick={() => void copy()}>
          <Copy className="h-3 w-3" />
        </IconButton>
      ) : (
        <Button
          size={size}
          variant="secondary"
          className={className}
          onClick={() => void copy()}
          leadingIcon={<Copy className="h-3 w-3" />}
        >
          {label}
        </Button>
      )}

      <Modal
        open={fallbackOpen}
        onClose={() => setFallbackOpen(false)}
        title="Copy manually"
        description="This browser context blocks clipboard access for the page. The value is selected below — copy it with your keyboard."
        footer={
          <Button size="sm" variant="primary" onClick={() => setFallbackOpen(false)}>
            Done
          </Button>
        }
      >
        <label className="micro-label" htmlFor="fl-copy-fallback">
          {label}
        </label>
        <textarea
          id="fl-copy-fallback"
          ref={areaRef}
          readOnly
          value={value}
          rows={3}
          onFocus={(event) => event.currentTarget.select()}
          className={cn(
            "mt-1 w-full resize-none rounded-md border border-line bg-canvas px-2 py-1.5 font-mono text-sm text-ink",
            "outline-none focus:border-accent/60",
          )}
        />
        {failure && <p className="mt-1.5 text-xs leading-snug text-faint">{failure}</p>}
      </Modal>
    </>
  );
};
