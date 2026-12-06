import path from "node:path";

/**
 * The Face Research Lab London Set (DeBruine & Jones 2017, figshare 5047666, CC-BY): 102 adult
 * faces, neutral and frontal, with attractiveness ratings from 2513 people on a 1–7 scale.
 *
 * Only the arithmetic and the file formats are here, so they can be tested with made-up rows. Neither a
 * photograph nor a rating of the dataset is ever written into the repository.
 */

/** The separator a file uses: the most frequent of comma, semicolon and tab in its first line. */
export const detectDelimiter = (firstLine: string): string => {
  let best = ",";
  let count = 0;
  for (const candidate of [",", ";", "\t"]) {
    const n = firstLine.split(candidate).length - 1;
    if (n > count) {
      best = candidate;
      count = n;
    }
  }
  return best;
};

/** Split one CSV line, with quotes. */
export const splitCsvLine = (line: string, delimiter = ","): string[] => {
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
    else if (ch === delimiter) {
      cells.push(cell);
      cell = "";
    } else cell += ch;
  }
  cells.push(cell);
  return cells;
};

export const parseCsv = (text: string): { header: string[]; rows: string[][] } => {
  const lines = text
    .replace(/^\uFEFF/, "")
    .split(/\r\n|\n|\r/)
    .filter((line) => line.trim() !== "");
  if (lines.length === 0) return { header: [], rows: [] };
  const delimiter = detectDelimiter(lines[0]!);
  const header = splitCsvLine(lines[0]!, delimiter).map((cell) => cell.trim());
  return { header, rows: lines.slice(1).map((line) => splitCsvLine(line, delimiter)) };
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
    const wide = () =>
      header.forEach((name, column) => {
        const face = /\d/.test(name) ? faceKey(name) : null;
        if (!face) return;
        for (const row of rows) if ((row[column] ?? "").trim() !== "") add(face, Number(row[column]));
      });
    // One row per face, one column per rater: the first cell names the face.
    const transposed = () => {
      for (const row of rows) {
        const face = faceKey(row[0] ?? "");
        if (!face) continue;
        for (const cell of row.slice(1)) if (cell.trim() !== "") add(face, Number(cell));
      }
    };
    // Which way round the table is. Faces are the smaller side — about a hundred, rated by thousands —
    // so a table with far fewer rows than columns has a row per face. When the sizes do not decide it,
    // a first column called "face", "image" and the like says the rows are faces.
    const rowsAreFaces =
      rows.length * 2 < header.length
        ? true
        : header.length * 2 < rows.length
          ? false
          : /face|stim|image|photo|item/i.test(header[0] ?? "");
    if (rowsAreFaces) {
      transposed();
      if (byFace.size === 0) wide();
    } else {
      wide();
      if (byFace.size === 0) transposed();
    }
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

/** The London Set folder: `FACELAB_LONDON_DIR` (a relative path is relative to the repository root), else `datasets/london` there. */
export const londonFolder = (configured: string | undefined, root: string): string =>
  path.resolve(root, configured && configured.trim() ? configured.trim() : path.join("datasets", "london"));

const clip = (text: string, length = 80): string => (text.length > length ? `${text.slice(0, length)}…` : text);

/**
 * What to show when no photograph could be joined to a rating: the shape of each file as it was read
 * and some file names, so the cause (a delimiter, a column, a naming scheme) is visible at a glance.
 */
export const diagnoseMismatch = (ratingsText: string, infoText: string, photographNames: readonly string[]): string => {
  const describe = (label: string, text: string): string[] => {
    const { header, rows } = parseCsv(text);
    return [
      `${label}: ${header.length} columns, ${rows.length} rows`,
      `  header: ${clip(header.slice(0, 12).join(" | "), 160)}${header.length > 12 ? " …" : ""}`,
      `  first row: ${clip((rows[0] ?? []).slice(0, 12).join(" | "), 160)}`,
    ];
  };
  const ratings = parseRatings(ratingsText);
  const info = parseInfo(infoText);
  return [
    ...describe("london_faces_ratings.csv", ratingsText),
    ...describe("london_faces_info.csv", infoText),
    `faces read from the ratings: ${ratings.length} (first: ${
      ratings
        .slice(0, 3)
        .map((row) => row.face)
        .join(", ") || "none"
    })`,
    `faces read from the info file: ${info.length}`,
    `photographs: ${photographNames.length}; first: ${photographNames.slice(0, 5).join(", ") || "none"}`,
  ].join("\n");
};
