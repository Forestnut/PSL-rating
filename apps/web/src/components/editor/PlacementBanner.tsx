import { Sparkles, X } from "lucide-react";
import { landmarkNameForView } from "@facelab/domain/landmarks/catalog";
import type { ViewType } from "@facelab/domain/landmarks/types";
import { IconButton } from "@/components/ui/Button";
import { ProfileGuide } from "./ProfileGuide";

interface PlacementBannerProps {
  view: ViewType;
  landmarkId: string;
  description: string;
  remaining: number;
  onStop: () => void;
}

/** The line shown while the guided placement asks for the next landmark. */
export const PlacementBanner = ({
  view,
  landmarkId: placingAs,
  description: placingDescription,
  remaining,
  onStop,
}: PlacementBannerProps) => (
  <div
    className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-accent/30 bg-accent/[0.06] px-3 py-1.5 text-sm lg:flex-nowrap"
    data-testid="guided-placement"
    data-landmark-id={placingAs}
    data-remaining={remaining}
  >
    <Sparkles className="h-3.5 w-3.5 shrink-0 text-accent" />
    {view === "side" && <ProfileGuide landmarkId={placingAs} />}
    <span className="min-w-0 flex-1 break-words text-ink lg:flex-initial">
      Placing <strong>{landmarkNameForView(placingAs, view)}</strong>
    </span>
    {/* Where the landmark is. Beside the canvas (`lg`) it is one line, cut to fit, as it was. Below
        that the four parts of this row stood as four columns, the description in one a few words
        wide — and cut all the same. There it is a line of its own, whole: it is the instruction. */}
    {placingDescription && (
      <>
        <span
          className="order-last basis-full leading-snug text-faint lg:hidden"
          data-testid="guided-placement-description"
        >
          {placingDescription}
        </span>
        <span className="hidden text-faint lg:inline">
          — {placingDescription.length > 110 ? `${placingDescription.slice(0, 110)}…` : placingDescription}
        </span>
      </>
    )}
    <span className="numeric ml-auto shrink-0 text-faint">{remaining} left</span>
    <IconButton label="Stop guided placement" size="xs" onClick={() => onStop()}>
      <X className="h-3 w-3" />
    </IconButton>
  </div>
);
