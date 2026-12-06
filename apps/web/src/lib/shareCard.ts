/**
 * The share card: one image of a result that can leave the app.
 *
 * Made of numbers and words only. It never contains a photograph — there is no `<image>` element and
 * no way to ask for one — and the analysis name is left out unless the person turns it on. The same
 * SVG string is what the page previews and what is turned into a PNG, so the file is what was shown.
 */
import type { ScoreReport } from "@facelab/domain/scoring/types";

export const CARD_WIDTH = 1080;
export const CARD_HEIGHT = 1350;

export interface ShareCardOptions {
  /** Shown only when set. Left out by default: a card is shared by people who may not want a name on it. */
  name?: string;
  /** Pillars to draw, strongest first, at most this many. */
  pillars?: number;
}

export const escapeXml = (text: string): string =>
  text.replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c]!);

const barColor = (score: number): string =>
  score >= 90 ? "#1f9d6a" : score >= 70 ? "#3b6fe0" : score >= 45 ? "#d98a1e" : "#cc4b4b";

export const shareCardSvg = (report: ScoreReport, options: ShareCardOptions = {}): string => {
  const { scale } = report;
  const display = report.display;
  const percent = display === null ? 0 : Math.max(0, Math.min(1, (display - scale.min) / (scale.max - scale.min)));
  const ring = 2 * Math.PI * 150;
  const pillars = report.pillars
    .filter((p) => p.score !== null && p.weight > 0)
    .sort((a, b) => b.score! - a.score!)
    .slice(0, options.pillars ?? 5);

  const bars = pillars
    .map((p, i) => {
      const y = 800 + i * 86;
      const score = p.score!;
      return `<text x="120" y="${y}" font-size="30" fill="#1c2233">${escapeXml(p.label)}</text>
<text x="960" y="${y}" font-size="30" font-weight="600" text-anchor="end" fill="#1c2233">${Math.round(score)}</text>
<rect x="120" y="${y + 16}" width="840" height="14" rx="7" fill="#1c223314"/>
<rect x="120" y="${y + 16}" width="${(840 * score) / 100}" height="14" rx="7" fill="${barColor(score)}"/>`;
    })
    .join("\n");

  const value = display === null ? "—" : display.toFixed(scale.decimals);
  const caption = [
    report.tier && report.tier !== "Incomplete" ? report.tier : null,
    report.partial ? "partial score" : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${CARD_WIDTH}" height="${CARD_HEIGHT}" viewBox="0 0 ${CARD_WIDTH} ${CARD_HEIGHT}" font-family="Inter, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif">
<defs>
<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#bcd6ff"/><stop offset="0.55" stop-color="#f3f1fb"/><stop offset="1" stop-color="#e2d0ff"/></linearGradient>
<linearGradient id="glass" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff" stop-opacity="0.88"/><stop offset="1" stop-color="#ffffff" stop-opacity="0.62"/></linearGradient>
<linearGradient id="arc" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3b6fe0"/><stop offset="1" stop-color="#8a5cf0"/></linearGradient>
</defs>
<rect width="${CARD_WIDTH}" height="${CARD_HEIGHT}" fill="url(#bg)"/>
<rect x="60" y="60" width="960" height="1230" rx="56" fill="url(#glass)" stroke="#ffffff" stroke-opacity="0.9" stroke-width="2"/>
<text x="120" y="150" font-size="34" font-weight="700" letter-spacing="6" fill="#1c2233">FACELAB</text>
${options.name ? `<text x="960" y="150" font-size="28" text-anchor="end" fill="#5b6479">${escapeXml(options.name)}</text>` : ""}
<g transform="translate(540 440)">
<circle r="150" fill="none" stroke="#1c223314" stroke-width="22"/>
<circle r="150" fill="none" stroke="url(#arc)" stroke-width="22" stroke-linecap="round" stroke-dasharray="${(ring * percent).toFixed(1)} ${ring.toFixed(1)}" transform="rotate(-90)"/>
<text y="30" font-size="104" font-weight="700" text-anchor="middle" fill="#1c2233">${escapeXml(value)}</text>
</g>
<text x="540" y="650" font-size="34" font-weight="600" text-anchor="middle" fill="#1c2233">${escapeXml(scale.label)}${scale.suffix ? ` ${escapeXml(scale.suffix)}` : ""}</text>
<text x="540" y="700" font-size="28" text-anchor="middle" fill="#5b6479">${escapeXml(caption)}</text>
<line x1="120" y1="740" x2="960" y2="740" stroke="#1c22331f"/>
${bars}
<text x="120" y="1240" font-size="24" fill="#5b6479">Geometry on a photograph, not a verdict on a person.</text>
</svg>`;
};

/** Renders the card to PNG in the browser. */
export const shareCardPng = async (svg: string, scale = 1): Promise<Blob> => {
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml;charset=utf-8" }));
  try {
    const image = new Image();
    image.decoding = "async";
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("The card could not be drawn."));
      image.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = CARD_WIDTH * scale;
    canvas.height = CARD_HEIGHT * scale;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas is not available.");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The PNG could not be made."))), "image/png"),
    );
  } finally {
    URL.revokeObjectURL(url);
  }
};
