/**
 * Zero-photo share link serialization and strict runtime validation.
 *
 * Encodes only numeric score summaries, pillar scores, theme selection, and optional short text labels
 * into a UTF-8 base64url URL fragment (`/share#<payload>`). Photographs, blobs, and `data:image` URIs
 * are never encoded and are stripped/rejected at both encode and decode boundaries.
 */
import type { ScoreReport } from "@facelab/domain/scoring/types";

export const SHARE_THEMES = ["glass", "obsidian", "cobalt", "emerald"] as const;
export type ShareCardTheme = (typeof SHARE_THEMES)[number];

export interface ShareCardPillar {
  id: string;
  label: string;
  score: number;
}

export interface ShareCardPayload {
  v: 1;
  scaleLabel: string;
  scaleMin: number;
  scaleMax: number;
  decimals: number;
  display: number | null;
  tier: string;
  partial: boolean;
  name?: string;
  note?: string;
  theme: ShareCardTheme;
  pillars: ShareCardPillar[];
  createdAt: number;
}

const MAX_NAME_LEN = 48;
const MAX_NOTE_LEN = 120;
const MAX_PILLARS = 6;
const MAX_PILLAR_ID_LEN = 48;
const MAX_PILLAR_LABEL_LEN = 48;
const MAX_SCALE_LABEL_LEN = 32;
const MAX_TIER_LEN = 40;
const MAX_TOKEN_LEN = 8192;

const stripControlChars = (text: string): string =>
  Array.from(text, (ch) => {
    const code = ch.charCodeAt(0);
    return code <= 0x1f || (code >= 0x7f && code <= 0x9f) ? " " : ch;
  }).join("");

const DATA_URI_RE = /data\s*:\s*(?:image|text|application|audio|video|[a-z0-9.+-]+\/[a-z0-9.+-]+|;base64)[^\s]*/gi;
const DATA_IMAGE_RE = /data\s*:\s*image[^\s]*/gi;
const URL_SCHEME_RE = /\b[a-z][a-z0-9+.-]*:\/\/[^\s]*/gi;
const UNSAFE_SCHEME_RE = /\b(?:javascript|vbscript|blob|mailto)\s*:[^\s]*/gi;

const hasForbiddenUri = (text: string): boolean => {
  DATA_URI_RE.lastIndex = 0;
  DATA_IMAGE_RE.lastIndex = 0;
  URL_SCHEME_RE.lastIndex = 0;
  UNSAFE_SCHEME_RE.lastIndex = 0;
  return DATA_URI_RE.test(text) || DATA_IMAGE_RE.test(text) || URL_SCHEME_RE.test(text) || UNSAFE_SCHEME_RE.test(text);
};

const clampChars = (text: string, maxLen: number): string => {
  if (text.length <= maxLen) return text;
  let sliced = text.slice(0, maxLen);
  const last = sliced.charCodeAt(sliced.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) {
    sliced = sliced.slice(0, -1);
  }
  return sliced.trimEnd();
};

const sanitizeText = (value: string, maxLen: number): string => {
  const withoutControls = stripControlChars(value);
  const withoutSchemes = withoutControls
    .replace(DATA_IMAGE_RE, "")
    .replace(DATA_URI_RE, "")
    .replace(URL_SCHEME_RE, "")
    .replace(UNSAFE_SCHEME_RE, "");
  const normalized = withoutSchemes.replace(/\s{2,}/g, " ").trim();
  return clampChars(normalized, maxLen);
};

export const isShareTheme = (value: unknown): value is ShareCardTheme =>
  typeof value === "string" && (SHARE_THEMES as readonly string[]).includes(value);

const normalizeTheme = (value: unknown): ShareCardTheme => (isShareTheme(value) ? value : "glass");

const bytesToBase64Url = (bytes: Uint8Array): string => {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
};

const base64UrlToBytes = (token: string): Uint8Array | null => {
  if (!/^[A-Za-z0-9_-]+$/.test(token)) return null;
  const base64 = token.replace(/-/g, "+").replace(/_/g, "/");
  const pad = (4 - (base64.length % 4)) % 4;
  try {
    const binary = atob(base64 + "=".repeat(pad));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
};

const extractToken = (raw: string): string | null => {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const hashIndex = trimmed.indexOf("#");
  const token = hashIndex >= 0 ? trimmed.slice(hashIndex + 1).trim() : trimmed;
  if (!token || token.length > MAX_TOKEN_LEN) return null;
  if (!/^[A-Za-z0-9_-]+$/.test(token)) return null;
  return token;
};

const sanitizePayloadForEncode = (payload: ShareCardPayload): ShareCardPayload => {
  const scaleMin = Number.isFinite(payload.scaleMin) ? payload.scaleMin : 0;
  const scaleMax = Number.isFinite(payload.scaleMax) && payload.scaleMax > scaleMin ? payload.scaleMax : scaleMin + 10;
  const decimals = Number.isInteger(payload.decimals) ? Math.max(0, Math.min(4, payload.decimals)) : 2;
  const display = payload.display !== null && Number.isFinite(payload.display) ? payload.display : null;
  const scaleLabel = sanitizeText(String(payload.scaleLabel ?? ""), MAX_SCALE_LABEL_LEN) || "Score";
  const tier = sanitizeText(String(payload.tier ?? ""), MAX_TIER_LEN);
  const name = typeof payload.name === "string" ? sanitizeText(payload.name, MAX_NAME_LEN) : "";
  const note = typeof payload.note === "string" ? sanitizeText(payload.note, MAX_NOTE_LEN) : "";
  const createdAt =
    Number.isFinite(payload.createdAt) && payload.createdAt >= 0 ? Math.trunc(payload.createdAt) : Date.now();

  const pillars: ShareCardPillar[] = Array.isArray(payload.pillars)
    ? payload.pillars
        .filter(
          (p): p is ShareCardPillar =>
            typeof p === "object" &&
            p !== null &&
            typeof p.id === "string" &&
            typeof p.label === "string" &&
            typeof p.score === "number" &&
            Number.isFinite(p.score),
        )
        .slice(0, MAX_PILLARS)
        .map((p) => ({
          id: sanitizeText(p.id, MAX_PILLAR_ID_LEN) || "pillar",
          label: sanitizeText(p.label, MAX_PILLAR_LABEL_LEN) || sanitizeText(p.id, MAX_PILLAR_LABEL_LEN) || "Pillar",
          score: Math.max(0, Math.min(100, p.score)),
        }))
    : [];

  return {
    v: 1,
    scaleLabel,
    scaleMin,
    scaleMax,
    decimals,
    display,
    tier,
    partial: Boolean(payload.partial),
    ...(name ? { name } : {}),
    ...(note ? { note } : {}),
    theme: normalizeTheme(payload.theme),
    pillars,
    createdAt,
  };
};

export const scoreReportToSharePayload = (
  report: ScoreReport,
  options: {
    name?: string;
    note?: string;
    theme?: ShareCardTheme;
    maxPillars?: number;
    createdAt?: number;
  } = {},
): ShareCardPayload => {
  const maxPillars = Math.max(0, Math.min(MAX_PILLARS, Math.floor(options.maxPillars ?? MAX_PILLARS)));
  const pillars: ShareCardPillar[] = report.pillars
    .filter((p) => p.score !== null && Number.isFinite(p.score) && p.weight > 0)
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
    .slice(0, maxPillars)
    .map((p) => ({
      id: sanitizeText(p.id, MAX_PILLAR_ID_LEN) || "pillar",
      label: sanitizeText(p.label, MAX_PILLAR_LABEL_LEN) || sanitizeText(p.id, MAX_PILLAR_LABEL_LEN) || "Pillar",
      score: Math.max(0, Math.min(100, p.score as number)),
    }));

  const rawScaleLabel = `${report.scale.label}${report.scale.suffix ? ` ${report.scale.suffix}` : ""}`;
  const scaleMin = Number.isFinite(report.scale.min) ? report.scale.min : 0;
  const scaleMax = Number.isFinite(report.scale.max) && report.scale.max > scaleMin ? report.scale.max : scaleMin + 10;
  const decimals = Number.isInteger(report.scale.decimals) ? Math.max(0, Math.min(4, report.scale.decimals)) : 2;
  const display = report.display !== null && Number.isFinite(report.display) ? report.display : null;
  const createdAt =
    options.createdAt !== undefined && Number.isFinite(options.createdAt) && options.createdAt >= 0
      ? Math.trunc(options.createdAt)
      : Number.isFinite(report.generatedAt) && report.generatedAt >= 0
        ? Math.trunc(report.generatedAt)
        : Date.now();

  return sanitizePayloadForEncode({
    v: 1,
    scaleLabel: rawScaleLabel,
    scaleMin,
    scaleMax,
    decimals,
    display,
    tier: report.tier ?? "",
    partial: Boolean(report.partial),
    ...(options.name ? { name: options.name } : {}),
    ...(options.note ? { note: options.note } : {}),
    theme: normalizeTheme(options.theme),
    pillars,
    createdAt,
  });
};

export const encodeSharePayload = (payload: ShareCardPayload): string => {
  const sanitized = sanitizePayloadForEncode(payload);
  const bytes = new TextEncoder().encode(JSON.stringify(sanitized));
  return bytesToBase64Url(bytes);
};

export const decodeSharePayload = (raw: string): ShareCardPayload | null => {
  try {
    const token = extractToken(raw);
    if (!token) return null;

    const bytes = base64UrlToBytes(token);
    if (!bytes) return null;

    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;

    const record = parsed as Record<string, unknown>;
    if (record.v !== 1) return null;

    if (typeof record.scaleLabel !== "string" || hasForbiddenUri(record.scaleLabel)) return null;
    const scaleLabel = sanitizeText(record.scaleLabel, MAX_SCALE_LABEL_LEN);
    if (!scaleLabel) return null;

    if (typeof record.scaleMin !== "number" || !Number.isFinite(record.scaleMin)) return null;
    if (typeof record.scaleMax !== "number" || !Number.isFinite(record.scaleMax)) return null;
    if (record.scaleMax <= record.scaleMin) return null;

    if (
      typeof record.decimals !== "number" ||
      !Number.isInteger(record.decimals) ||
      record.decimals < 0 ||
      record.decimals > 4
    ) {
      return null;
    }

    if (record.display !== null && (typeof record.display !== "number" || !Number.isFinite(record.display))) {
      return null;
    }

    if (typeof record.tier !== "string" || hasForbiddenUri(record.tier)) return null;
    const tier = sanitizeText(record.tier, MAX_TIER_LEN);

    if (typeof record.partial !== "boolean") return null;

    let name: string | undefined;
    if (record.name !== undefined) {
      if (typeof record.name !== "string" || hasForbiddenUri(record.name)) return null;
      const cleanName = sanitizeText(record.name, MAX_NAME_LEN);
      if (cleanName) name = cleanName;
    }

    let note: string | undefined;
    if (record.note !== undefined) {
      if (typeof record.note !== "string" || hasForbiddenUri(record.note)) return null;
      const cleanNote = sanitizeText(record.note, MAX_NOTE_LEN);
      if (cleanNote) note = cleanNote;
    }

    if (!isShareTheme(record.theme)) return null;

    if (!Array.isArray(record.pillars) || record.pillars.length > MAX_PILLARS) return null;
    const pillars: ShareCardPillar[] = [];
    for (const item of record.pillars) {
      if (typeof item !== "object" || item === null || Array.isArray(item)) return null;
      const p = item as Record<string, unknown>;
      if (typeof p.id !== "string" || hasForbiddenUri(p.id)) return null;
      if (typeof p.label !== "string" || hasForbiddenUri(p.label)) return null;
      if (typeof p.score !== "number" || !Number.isFinite(p.score) || p.score < 0 || p.score > 100) return null;
      const cleanId = sanitizeText(p.id, MAX_PILLAR_ID_LEN);
      const cleanLabel = sanitizeText(p.label, MAX_PILLAR_LABEL_LEN);
      if (!cleanId || !cleanLabel) return null;
      pillars.push({ id: cleanId, label: cleanLabel, score: p.score });
    }

    if (typeof record.createdAt !== "number" || !Number.isFinite(record.createdAt) || record.createdAt < 0) {
      return null;
    }

    return {
      v: 1,
      scaleLabel,
      scaleMin: record.scaleMin,
      scaleMax: record.scaleMax,
      decimals: record.decimals,
      display: record.display,
      tier,
      partial: record.partial,
      ...(name ? { name } : {}),
      ...(note ? { note } : {}),
      theme: record.theme,
      pillars,
      createdAt: record.createdAt,
    };
  } catch {
    return null;
  }
};

export const buildShareUrl = (payload: ShareCardPayload, origin?: string): string => {
  const rawOrigin =
    origin !== undefined
      ? origin
      : typeof window !== "undefined" && window.location?.origin
        ? window.location.origin
        : "";
  const cleanOrigin = rawOrigin.trim().replace(/\/+$/g, "");
  return `${cleanOrigin}/share#${encodeSharePayload(payload)}`;
};
