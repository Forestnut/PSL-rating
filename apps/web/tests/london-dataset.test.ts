/** The file handling behind `pnpm eval:london`, on made-up rows in the dataset's formats. */
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  csvCell,
  faceKey,
  londonFolderCandidates,
  parseCsv,
  parseInfo,
  parseRatings,
  pickPhotographs,
  splitCsvLine,
} from "../e2e/datasets/london";

describe("london set files", () => {
  it("splits quoted cells", () => {
    expect(splitCsvLine('a,"b,c","d ""e"""')).toEqual(["a", "b,c", 'd "e"']);
    expect(parseCsv("﻿x,y\r\n1,2\r\n\r\n3,4\r\n")).toEqual({
      header: ["x", "y"],
      rows: [
        ["1", "2"],
        ["3", "4"],
      ],
    });
  });

  it("reads face ids in every spelling", () => {
    expect(["X001", "001", "1", "face_001", "002_03.jpg"].map(faceKey)).toEqual(["001", "001", "001", "001", "002"]);
    expect(faceKey("abc")).toBeNull();
  });

  it("averages long ratings per face", () => {
    const text = "rater_id,face_id,rating\n1,001,3\n2,001,5\n1,002,7\n2,002,\n3,002,6\n";
    expect(parseRatings(text)).toEqual([
      { face: "001", raters: 2, mean: 4, sd: Math.SQRT2 },
      { face: "002", raters: 2, mean: 6.5, sd: Math.sqrt(0.5) },
    ]);
  });

  it("averages wide ratings per face, skipping empty cells", () => {
    const text = "rater,X001,X002\n1,2,\n2,4,7\n";
    const rows = parseRatings(text);
    expect(rows.map((row) => [row.face, row.mean, row.raters])).toEqual([
      ["001", 3, 2],
      ["002", 7, 1],
    ]);
    expect(rows[1]!.sd).toBe(0);
  });

  it("reads sex and age from the information file", () => {
    const text = "face_id,face_sex,face_age,face_eth\n001,M,25,white\n2,female,31.5,asian\n3,,,\n";
    expect(parseInfo(text)).toEqual([
      { face: "001", sex: "male", age: 25 },
      { face: "002", sex: "female", age: 31.5 },
      { face: "003", sex: null, age: null },
    ]);
  });

  it("picks one photograph per face, by the digits in the file name", () => {
    const files = [
      "neutral_front/001_03.jpg",
      "neutral_front/001_04.jpg",
      "neutral_front\\002_03.JPG",
      "__MACOSX/neutral_front/._003_03.jpg",
      "neutral_front/readme.txt",
      "neutral_front/face-017.jpeg",
    ];
    expect([...pickPhotographs(files)].sort()).toEqual([
      ["001", "neutral_front/001_03.jpg"],
      ["002", "neutral_front\\002_03.JPG"],
      ["017", "neutral_front/face-017.jpeg"],
    ]);
    expect([...pickPhotographs(files, /(\d{3})_04\.jpg$/)]).toEqual([["001", "neutral_front/001_04.jpg"]]);
  });

  it("quotes cells that need it", () => {
    expect(csvCell('a,"b"')).toBe('"a,""b"""');
    expect(csvCell(null)).toBe("");
    expect(csvCell(3.5)).toBe("3.5");
  });

  it("looks for the folder where it is likely to be, and resolves a relative setting against the repository root", () => {
    const root = path.resolve("/repo");
    expect(londonFolderCandidates(undefined, root)).toEqual([
      path.resolve("/repo/datasets/london"),
      path.resolve("/repo/facelab_london"),
      path.resolve("/repo/apps/web/e2e/datasets/london"),
    ]);
    expect(londonFolderCandidates("facelab_london", root)).toEqual([
      path.resolve("/repo/facelab_london"),
      path.resolve("/repo/datasets/london"),
      path.resolve("/repo/apps/web/e2e/datasets/london"),
    ]);
    expect(londonFolderCandidates("/elsewhere/set", root)[0]).toBe(path.resolve("/elsewhere/set"));
  });
});
