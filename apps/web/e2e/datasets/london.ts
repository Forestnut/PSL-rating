import path from "node:path";

/**
 * The Face Research Lab London Set (DeBruine & Jones 2017, figshare 5047666, CC-BY): 102 adult
 * faces, neutral and frontal, with attractiveness ratings from 2513 people on a 1–7 scale.
 *
 * Only the arithmetic and the file formats are here, so they can be tested with made-up rows. Neither a
 * photograph nor a rating of the dataset is ever written into the repository.
 */

/** Split one CSV line, with quotes. */
export const splitCsvLine = (line: string): string[] => {
  const cells: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      cells.push(cell);
      cell = "";
    } else cell += ch;
  }
  cells.push(cell);
  return cells;
};

export const parseCsv = (text: string): { header: string[]; rows: string[][] } => {
  const lines = text.split(/\r?\n/).filter((line) => line.trim() !== "");
  if (lines.length === 0) return { header: [], rows: [] };
  const header = splitCsvLine(lines[0]!.replace(/^\uFEFF/, "")).map((cell) => cell.trim());
  return { header, rows: lines.slice(1).map(splitCsvLine) };
};

/** `X001`, `001`, `1` and `face_001` all mean face 1. */
export const faceKey = (raw: string): string | null => {
  const digits = raw.match(/(\d+)/);
  return digits ? String(Number(digits[1])).padStart(3, "0") : null;
};

export interface FaceRating {
  face: string;
  /** Mean rating, 1–7. */
  mean: number;
  /** Sample standard deviation across raters, 1–7 units. */
  sd: number;
  raters: number;
}

const summarise = (values: number[]): { mean: number; sd: number } => {
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance =
    values.length > 1 ? values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (values.length - 1) : 0;
  return { mean, sd: Math.sqrt(variance) };
};

/**
 * Ratings in either shape the dataset has circulated in: long (a `rating` column and a face column)
 * or wide (one column per face, one row per rater; empty cells are not rated).
 */
export const parseRatings = (text: string): FaceRating[] => {
  const { header, rows } = parseCsv(text);
  const lower = header.map((name) => name.toLowerCase());
  const ratingColumn = lower.indexOf("rating");
  const faceColumn = lower.findIndex((name) => name === "face_id" || name === "face" || name === "faceid");
  const byFace = new Map<string, number[]>();
  const add = (face: string, value: number) => {
    if (!Number.isFinite(value)) return;
    const list = byFace.get(face) ?? [];
    list.push(value);
    byFace.set(face, list);
  };
  if (ratingColumn >= 0 && faceColumn >= 0) {
    for (const row of rows) {
      const face = faceKey(row[faceColumn] ?? "");
      if (face && (row[ratingColumn] ?? "").trim() !== "") add(face, Number(row[ratingColumn]));
    }
  } else {
    header.forEach((name, column) => {
      const face = /\d/.test(name) ? faceKey(name) : null;
      if (!face) return;
      for (const row of rows) if ((row[column] ?? "").trim() !== "") add(face, Number(row[column]));
    });
  }
  return [...byFace.entries()]
    .map(([face, values]) => ({ face, raters: values.length, ...summarise(values) }))
    .sort((a, b) => (a.face < b.face ? -1 : 1));
};

export interface FaceInfo {
  face: string;
  sex: "male" | "female" | null;
  age: number | null;
}

/** The information file: one row per face, with a sex and an age column under various names. */
export const parseInfo = (text: string): FaceInfo[] => {
  const { header, rows } = parseCsv(text);
  const lower = header.map((name) => name.toLowerCase());
  const column = (test: (name: string) => boolean) => lower.findIndex(test);
  const idColumn = column((name) => name === "face_id" || name === "face" || name === "id" || name === "faceid");
  const sexColumn = column((name) => /(sex|gender)/.test(name));
  const ageColumn = column((name) => /age/.test(name));
  if (idColumn < 0) return [];
  const out: FaceInfo[] = [];
  for (const row of rows) {
    const face = faceKey(row[idColumn] ?? "");
    if (!face) continue;
    const sexText = (row[sexColumn] ?? "").trim().toLowerCase();
    const sex = sexText.startsWith("m") ? "male" : sexText.startsWith("f") ? "female" : null;
    const age = Number(row[ageColumn]);
    out.push({ face, sex, age: Number.isFinite(age) && (row[ageColumn] ?? "") !== "" ? age : null });
  }
  return out;
};

/**
 * Pick one photograph per face from a list of relative paths. The id is the first group of three or more
 * digits in the file name (`001_03.jpg`, `face-017.jpeg`); a regular expression with the id as its first
 * group (`FACELAB_LONDON_PATTERN`) replaces that. Folders such as `__MACOSX` and dot files are skipped.
 */
export const pickPhotographs = (
  files: readonly string[],
  pattern: RegExp = /(?:^|[\\/])[^\\/\d]*(\d{3,})[^\\/]*\.jpe?g$/i,
): Map<string, string> => {
  const picked = new Map<string, string>();
  for (const file of [...files].sort()) {
    if (/(^|[\\/])(__MACOSX|\.[^\\/]*)([\\/]|$)/.test(file)) continue;
    const match = pattern.exec(file);
    const face = match?.[1] ? faceKey(match[1]) : null;
    if (face && !picked.has(face)) picked.set(face, file);
  }
  return picked;
};

/** Quote a CSV cell when it needs it. */
export const csvCell = (value: string | number | null): string => {
  if (value === null) return "";
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/**
 * Where the London Set folder is looked for, best guess first: `FACELAB_LONDON_DIR` (a relative path is
 * relative to the repository root, whatever directory the command ran in), then `datasets/london` and,
 * because the download is easily put there, `facelab_london` in the root and the harness's own
 * `e2e/datasets/london`. The first that holds `london_faces_ratings.csv` wins.
 */
export const londonFolderCandidates = (configured: string | undefined, root: string): string[] => {
  const list: string[] = [];
  const add = (dir: string) => {
    const resolved = path.resolve(root, dir);
    if (!list.includes(resolved)) list.push(resolved);
  };
  if (configured && configured.trim()) add(configured.trim());
  add(path.join("datasets", "london"));
  add("facelab_london");
  add(path.join("apps", "web", "e2e", "datasets", "london"));
  return list;
};
