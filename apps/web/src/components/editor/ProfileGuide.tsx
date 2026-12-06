/**
 * A small drawing of a head in profile with the landmark being asked for marked on it, so the person
 * sees where on the contour the next point goes. It is a schematic, not a measurement: the positions
 * are where each point sits on an average profile.
 */
const POINTS: Record<string, [number, number]> = {
  glabella: [560, 330],
  nasion: [548, 385],
  pronasale: [648, 520],
  subnasale: [592, 562],
  "labrale.superius": [603, 597],
  stomion: [592, 624],
  "labrale.inferius": [597, 652],
  mentolabial: [580, 685],
  pogonion: [594, 738],
  gnathion: [586, 757],
  menton: [566, 772],
  submental: [520, 768],
  cervicale: [468, 845],
  "tragion.l": [400, 525],
  "tragion.r": [400, 525],
  orbitale: [518, 528],
  "gonion.l": [412, 705],
  "gonion.r": [412, 705],
  condylion: [398, 570],
  "forehead.side": [530, 270],
};

const CONTOUR =
  "M480 200 L548 230 L572 300 L560 330 L548 385 L560 440 L600 490 L648 520 L630 545 L592 562 L603 597 L592 624 L597 652 L580 685 L594 738 L586 757 L566 772 L520 768 L468 845 M440 730 L412 705 L380 640 L350 520 L350 380 L390 250 L480 200";

export const hasProfileGuide = (landmarkId: string): boolean => landmarkId in POINTS;

export const ProfileGuide = ({ landmarkId }: { landmarkId: string }) => {
  const at = POINTS[landmarkId];
  if (!at) return null;
  return (
    <svg
      viewBox="330 180 360 700"
      className="h-[4.5rem] w-auto shrink-0 text-muted"
      role="img"
      aria-label="Where this point sits on a profile"
      data-testid="profile-guide"
    >
      <path
        d={CONTOUR}
        fill="none"
        stroke="currentColor"
        strokeWidth="9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <ellipse cx="404" cy="530" rx="24" ry="55" fill="none" stroke="currentColor" strokeWidth="7" opacity="0.6" />
      <g className="text-accent" fill="currentColor">
        <circle cx={at[0]} cy={at[1]} r="58" opacity="0.2" />
        <circle cx={at[0]} cy={at[1]} r="28" />
      </g>
    </svg>
  );
};
