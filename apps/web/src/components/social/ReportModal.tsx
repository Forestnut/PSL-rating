import * as React from "react";
import { Flag } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Field, Select, Textarea } from "@/components/ui/Controls";
import { Modal } from "@/components/ui/Overlay";
import { Callout } from "@/components/ui/Surfaces";
import { pickLocale, useLocale } from "@/lib/i18n";
import type { ReportReason, ReportTargetType } from "@/lib/social/types";

export interface ReportModalProps {
  open: boolean;
  onClose: () => void;
  targetType: ReportTargetType;
  targetId: string;
  onSubmit: (payload: {
    targetType: ReportTargetType;
    targetId: string;
    reason: ReportReason;
    details: string;
  }) => Promise<void> | void;
}

const REPORT_REASONS: readonly { value: ReportReason; en: string; pl: string }[] = [
  { value: "spam", en: "Spam or self-promotion", pl: "Spam lub autopromocja" },
  { value: "harassment", en: "Harassment or bullying", pl: "Nękanie lub obrażanie" },
  { value: "nsfw", en: "NSFW or explicit content", pl: "Treści NSFW lub wulgarne" },
  { value: "minor", en: "Suspected minor (under 18)", pl: "Podejrzenie osoby nieletniej (<18)" },
  { value: "non_consensual", en: "Non-consensual photo or identity", pl: "Zdjęcie bez zgody lub podszywanie się" },
  { value: "misinformation", en: "Harmful medical misinformation", pl: "Szkodliwa dezinformacja medyczna" },
  { value: "other", en: "Other safety concern", pl: "Inny problem bezpieczeństwa" },
];

export function ReportModal({ open, onClose, targetType, targetId, onSubmit }: ReportModalProps) {
  const locale = useLocale();
  const L = <T,>(en: T, pl: T): T => pickLocale(locale, { en, pl });

  const [reason, setReason] = React.useState<ReportReason>("spam");
  const [details, setDetails] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [submitted, setSubmitted] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setReason("spam");
    setDetails("");
    setError(null);
    setSubmitted(false);
  }, [open, targetId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await onSubmit({ targetType, targetId, reason, details: details.trim() });
      setSubmitted(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : L("Could not submit report.", "Nie udało się wysłać zgłoszenia."));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="sm"
      title={
        <span className="inline-flex items-center gap-2">
          <Flag className="h-4 w-4 text-warn" aria-hidden />
          {L("Report content", "Zgłoś treść")}
        </span>
      }
      description={L(
        "Reports are reviewed by FaceLab moderators. In Local mode, reports are stored only on this device.",
        "Zgłoszenia trafiają do moderatorów FaceLab. W trybie lokalnym zapisują się tylko na tym urządzeniu.",
      )}
    >
      {submitted ? (
        <div className="space-y-4">
          <Callout tone="good" title={L("Report submitted", "Zgłoszenie wysłane")}>
            {L(
              "Thank you for keeping the community safe and constructive.",
              "Dziękujemy za pomoc w utrzymaniu bezpiecznej i konstruktywnej społeczności.",
            )}
          </Callout>
          <div className="flex justify-end">
            <Button variant="primary" onClick={onClose}>
              {L("Done", "Gotowe")}
            </Button>
          </div>
        </div>
      ) : (
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          {error ? (
            <Callout tone="bad" title={L("Report failed", "Błąd zgłoszenia")}>
              {error}
            </Callout>
          ) : null}

          <Field label={L("Reason", "Powód")}>
            <Select
              aria-label={L("Report reason", "Powód zgłoszenia")}
              value={reason}
              onChange={(e) => setReason(e.target.value as ReportReason)}
            >
              {REPORT_REASONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {L(opt.en, opt.pl)}
                </option>
              ))}
            </Select>
          </Field>

          <Field
            label={L("Additional details (optional)", "Dodatkowe szczegóły (opcjonalnie)")}
            hint={`${details.length}/1000`}
          >
            <Textarea
              rows={3}
              maxLength={1000}
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              placeholder={L("Add context for moderators…", "Dodaj kontekst dla moderatorów…")}
            />
          </Field>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              {L("Cancel", "Anuluj")}
            </Button>
            <Button type="submit" variant="danger" loading={submitting}>
              {L("Submit report", "Wyślij zgłoszenie")}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
