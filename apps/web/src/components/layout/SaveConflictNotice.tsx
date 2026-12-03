"use client";

import * as React from "react";
import { AlertTriangle } from "lucide-react";
import { useAnalysisStore, type ConflictChoice, type SaveConflict } from "@/store/analysis";
import { toast } from "@/store/ui";
import { Button } from "@/components/ui/Button";
import { formatDate } from "@/lib/utils";

/**
 * Shown while a change made in this tab is not stored because another tab changed — or deleted — the
 * same analysis. It states what happened and asks which version to keep.
 *
 * Nothing is decided without a click: until then the change stays in this tab (and in the journal
 * when the page is hidden), and the other tab's version stays in storage. The two choices that throw
 * something away ask once more; "Keep both" does not, because it loses nothing.
 */

const when = (timestamp: number): string => formatDate(timestamp, { dateStyle: "medium", timeStyle: "medium" });

interface Option {
  choice: ConflictChoice;
  label: string;
  /** What the choice does, in one sentence. Shown as the button's title and in the confirmation. */
  effect: string;
  /** Present when the choice discards a version; the label of the button that confirms it. */
  confirm?: string;
}

export const conflictOptions = (conflict: SaveConflict): Option[] =>
  conflict.stored
    ? [
        {
          choice: "keep-both",
          label: "Keep both",
          effect: `Your version is saved as a new analysis, “${conflict.name} (my version)”. This analysis then shows the other version.`,
        },
        {
          choice: "take-theirs",
          label: "Use the other version",
          effect: "The change made in this tab is dropped. It cannot be brought back.",
          confirm: "Drop my change",
        },
        {
          choice: "keep-mine",
          label: "Overwrite with mine",
          effect: "Your version replaces the stored one. What the other tab saved cannot be brought back.",
          confirm: "Overwrite",
        },
      ]
    : [
        {
          choice: "take-theirs",
          label: "Discard my change",
          effect: "The analysis stays deleted and the change made in this tab is dropped.",
          confirm: "Discard",
        },
        {
          choice: "keep-mine",
          label: "Restore my version",
          effect:
            "The analysis is stored again as this tab has it. Its photographs were deleted with it and are not restored.",
          confirm: "Restore",
        },
      ];

export const conflictHeadline = (conflict: SaveConflict): string => {
  if (!conflict.stored) return `“${conflict.name}” was deleted in another tab`;
  return conflict.source === "recovery"
    ? `An unsaved change to “${conflict.name}” was found, and the analysis has been changed since`
    : `“${conflict.name}” was changed in another tab`;
};

export const conflictExplanation = (conflict: SaveConflict): string => {
  const mine = when(conflict.mineUpdatedAt);
  if (!conflict.stored) return `Your change from ${mine} is not saved, and nothing has been written back.`;
  const theirs = when(conflict.stored.updatedAt);
  return conflict.source === "recovery"
    ? `The change from ${mine} never reached storage before its page closed. The stored version is from ${theirs}. Neither has been overwritten.`
    : `Your change from ${mine} is not saved. The stored version is from ${theirs}. Neither has been overwritten — choose which to keep.`;
};

type Resolve = (id: string, choice: ConflictChoice) => Promise<void>;

const ConflictRow = ({ conflict, onResolve }: { conflict: SaveConflict; onResolve: Resolve }) => {
  const [armed, setArmed] = React.useState<Option | null>(null);
  const [busy, setBusy] = React.useState(false);
  const options = conflictOptions(conflict);

  const run = async (option: Option) => {
    setBusy(true);
    try {
      await onResolve(conflict.id, option.choice);
      if (option.choice === "keep-both")
        toast.success("Both versions kept", `Yours is “${conflict.name} (my version)”.`);
    } catch (error) {
      toast.error(
        "That did not work",
        error instanceof Error ? error.message : "Storage could not be written. Nothing was changed.",
      );
    } finally {
      setBusy(false);
      setArmed(null);
    }
  };

  return (
    <div
      className="flex flex-col gap-2 px-3 py-2.5 lg:flex-row lg:items-center lg:gap-4 lg:px-5"
      data-testid="save-conflict"
      data-analysis-id={conflict.id}
      data-kind={conflict.stored ? "changed" : "deleted"}
      data-source={conflict.source}
    >
      <div className="flex min-w-0 flex-1 gap-2.5">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" aria-hidden />
        <div className="min-w-0 text-xs leading-relaxed">
          <div className="text-md font-medium text-ink" data-testid="save-conflict-headline">
            {conflictHeadline(conflict)}
          </div>
          {/* While a choice waits for its confirmation, this line says what that choice will do. */}
          <div className="text-muted" data-testid="save-conflict-detail">
            {armed ? armed.effect : conflictExplanation(conflict)}
          </div>
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {armed ? (
          <>
            <Button
              size="sm"
              variant="danger"
              loading={busy}
              data-confirm={armed.choice}
              onClick={() => void run(armed)}
            >
              {armed.confirm}
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} data-cancel onClick={() => setArmed(null)}>
              Back
            </Button>
          </>
        ) : (
          options.map((option) => (
            <Button
              key={option.choice}
              size="sm"
              variant={option.confirm ? "outline" : "primary"}
              loading={busy && !option.confirm}
              disabled={busy}
              title={option.effect}
              data-choice={option.choice}
              onClick={() => (option.confirm ? setArmed(option) : void run(option))}
            >
              {option.label}
            </Button>
          ))
        )}
      </div>
    </div>
  );
};

/**
 * The notice itself, from props. A row is keyed by what happened to the analysis as well as by its
 * id: if a changed analysis is deleted while "Overwrite" waits for its confirmation, the row starts
 * over with the choices — and the wording — that apply to a deleted one.
 */
export const SaveConflictList = ({ conflicts, onResolve }: { conflicts: SaveConflict[]; onResolve: Resolve }) => {
  if (conflicts.length === 0) return null;
  return (
    <div
      role="alert"
      className="no-print sticky top-14 z-20 border-b border-warn/30 bg-canvas"
      data-testid="save-conflicts"
    >
      <div className="divide-y divide-warn/20 bg-warn/[0.08]">
        {conflicts.map((conflict) => (
          <ConflictRow
            key={`${conflict.id}:${conflict.stored ? "changed" : "deleted"}`}
            conflict={conflict}
            onResolve={onResolve}
          />
        ))}
      </div>
    </div>
  );
};

export const SaveConflictNotice = () => {
  const conflicts = useAnalysisStore((s) => s.conflicts);
  const resolveConflict = useAnalysisStore((s) => s.resolveConflict);
  return <SaveConflictList conflicts={conflicts} onResolve={resolveConflict} />;
};
