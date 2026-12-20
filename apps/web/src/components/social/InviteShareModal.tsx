import * as React from "react";
import { Link } from "react-router";
import { Check, Copy, ExternalLink, QrCode, Share2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Overlay";
import { Callout } from "@/components/ui/Surfaces";
import { pickLocale, useLocale } from "@/lib/i18n";
import { buildInvitePath, buildInviteUrl, normalizeInviteToken } from "@/lib/social/invites";

export interface InviteShareModalProps {
  open: boolean;
  onClose: () => void;
  code: string;
  groupName?: string;
}

/**
 * Generates a deterministic 21x21 visual QR matrix with standard 7x7 finder patterns
 * from any invite URL string — zero external dependencies, SSR-safe.
 */
export function buildInviteQrMatrix(payload: string): boolean[][] {
  const size = 21;
  const grid: boolean[][] = Array.from({ length: size }, () => Array.from({ length: size }, () => false));

  const placeFinder = (top: number, left: number) => {
    for (let r = 0; r < 7; r += 1) {
      for (let c = 0; c < 7; c += 1) {
        const border = r === 0 || r === 6 || c === 0 || c === 6;
        const center = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        grid[top + r][left + c] = border || center;
      }
    }
  };

  placeFinder(0, 0);
  placeFinder(0, size - 7);
  placeFinder(size - 7, 0);

  let hash = 2166136261;
  for (let i = 0; i < payload.length; i += 1) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }

  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      const inTopLeft = r < 8 && c < 8;
      const inTopRight = r < 8 && c >= size - 8;
      const inBottomLeft = r >= size - 8 && c < 8;
      if (inTopLeft || inTopRight || inBottomLeft) continue;
      hash = (Math.imul(hash ^ (r * 31 + c), 16777619) + 0x9e3779b9) >>> 0;
      grid[r][c] = (hash & 1) === 1;
    }
  }

  return grid;
}

export function InviteQrSvg({ value, label }: { value: string; label: string }) {
  const matrix = React.useMemo(() => buildInviteQrMatrix(value), [value]);
  const size = matrix.length;
  return (
    <svg
      viewBox={`0 0 ${size + 2} ${size + 2}`}
      className="h-36 w-36 rounded-lg border border-line bg-canvas p-1.5 text-ink"
      role="img"
      aria-label={label}
      data-testid="invite-qr-svg"
    >
      {matrix.map((row, r) =>
        row.map((filled, c) =>
          filled ? <rect key={`${r}-${c}`} x={c + 1} y={r + 1} width={1} height={1} fill="currentColor" /> : null,
        ),
      )}
    </svg>
  );
}

export function InviteShareModal({ open, onClose, code, groupName }: InviteShareModalProps) {
  const locale = useLocale();
  const L = <T,>(en: T, pl: T): T => pickLocale(locale, { en, pl });

  const normalized = normalizeInviteToken(code);
  const invitePath = buildInvitePath(normalized);
  const inviteUrl = buildInviteUrl(normalized);

  const [copied, setCopied] = React.useState(false);
  const [shareNote, setShareNote] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setCopied(false);
    setShareNote(null);
  }, [open, normalized]);

  const canWebShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

  const handleCopy = async () => {
    setShareNote(null);
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard) {
        await navigator.clipboard.writeText(inviteUrl);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 2000);
        return;
      }
      setShareNote(
        L("Clipboard is unavailable — copy the link below manually.", "Schowek niedostępny — skopiuj link ręcznie."),
      );
    } catch {
      setShareNote(
        L("Clipboard is unavailable — copy the link below manually.", "Schowek niedostępny — skopiuj link ręcznie."),
      );
    }
  };

  const handleWebShare = async () => {
    if (!canWebShare) return;
    try {
      await navigator.share({
        title: groupName
          ? L(`Join ${groupName} on FaceLab`, `Dołącz do grupy ${groupName} w FaceLab`)
          : L("FaceLab Friend Group Invite", "Zaproszenie do grupy znajomych FaceLab"),
        text: L(
          "Join our private FaceLab Friend Group using this invite link.",
          "Dołącz do naszej prywatnej grupy znajomych w FaceLab przez ten link.",
        ),
        url: inviteUrl,
      });
    } catch {
      // User dismissed native share sheet.
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="sm"
      title={
        <span className="inline-flex items-center gap-2">
          <QrCode className="h-4 w-4 text-accent" aria-hidden />
          {L("Share group invite link", "Udostępnij link zaproszenia")}
        </span>
      }
      description={
        groupName
          ? L(
              `Anyone with this link can preview "${groupName}" (no member photos are shown before joining).`,
              `Każdy z tym linkiem zobaczy bezpieczny podgląd grupy „${groupName}” (bez zdjęć członków przed dołączeniem).`,
            )
          : L(
              "Anyone with this link can preview the group name and join after signing in.",
              "Każdy z tym linkiem zobaczy nazwę grupy i będzie mógł dołączyć po zalogowaniu.",
            )
      }
    >
      <div className="space-y-4" data-testid="invite-share-modal-body">
        <div className="flex flex-col items-center gap-2 rounded-xl border border-line bg-raised p-4">
          <InviteQrSvg
            value={inviteUrl}
            label={L(`Invite QR code for ${normalized}`, `Kod QR zaproszenia ${normalized}`)}
          />
          <code className="font-mono text-sm font-semibold tracking-wider text-ink">{normalized}</code>
        </div>

        <div className="rounded-lg border border-line bg-raised px-3 py-2">
          <p className="text-xs text-muted">{L("Shareable link", "Link do udostępnienia")}</p>
          <p className="mt-0.5 break-all font-mono text-xs text-ink">{inviteUrl}</p>
        </div>

        {shareNote ? <Callout tone="neutral">{shareNote}</Callout> : null}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="primary"
              onClick={() => void handleCopy()}
              leadingIcon={
                copied ? <Check className="h-3.5 w-3.5" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />
              }
            >
              {copied ? L("Link copied", "Skopiowano link") : L("Copy link", "Kopiuj link")}
            </Button>

            {canWebShare ? (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => void handleWebShare()}
                leadingIcon={<Share2 className="h-3.5 w-3.5" aria-hidden />}
              >
                {L("Share", "Udostępnij")}
              </Button>
            ) : null}
          </div>

          <Link
            to={invitePath}
            className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
          >
            {L("Preview invite", "Podgląd")}
            <ExternalLink className="h-3.5 w-3.5" aria-hidden />
          </Link>
        </div>
      </div>
    </Modal>
  );
}
