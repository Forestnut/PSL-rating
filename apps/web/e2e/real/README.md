# Validation on real photographs

`npm run test:photos` imports photographs from a folder on your machine, runs detection, and compares the result with
reference landmarks you placed by hand. It is the only check in this repository that says anything about accuracy on
photographs — and it says it about _those_ photographs only.

Nothing here is ever committed: the folder lives outside the repository, the report goes to `e2e/.artifacts/`
(ignored by git), and the browser is kept offline for every host except the local app.

## Use

```bash
FACELAB_REAL_PHOTOS=/path/to/folder npm run test:photos
```

Without the variable the suite reports itself as skipped.

The folder holds the photographs and a `manifest.json` (see `manifest.example.json`):

| Field                          | Meaning                                                                                          |
| ------------------------------ | ------------------------------------------------------------------------------------------------ |
| `description`                  | who placed the reference points, how, and with what consent the photographs are used             |
| `photos[].file`                | file name inside the folder                                                                      |
| `photos[].view`                | `front`, `side` or `threeQuarter` — the role the image is imported under                         |
| `photos[].width`, `height`     | pixel size of the file; reference points are mapped onto the stored, possibly downscaled image   |
| `photos[].landmarks`           | `{ "<landmark id>": [x, y] }` in pixels of the file; ids as in `src/domain/landmarks/catalog.ts` |
| `photos[].expect`              | `ok` (default) or `no-face` — a true profile is expected to answer `no-face` today               |
| `photos[].maxMeanErrorPercent` | optional gate; without it the suite measures and reports but does not judge                      |

## What is reported

For every photograph: the detection outcome, each reference landmark's error in pixels and as a percentage of a
face-size length taken **from the reference** (interpupillary distance, else outer-canthal distance, else
nasion–menton height), the mean, median and maximum, and the reference landmarks that were not detected at all.
Detected landmarks the reference does not cover are counted but not judged. Output: `e2e/.artifacts/real-photographs/report.md`.

## Making a reference that is worth comparing against

- Place the points in the FaceLab editor at 4× zoom, export the analysis as JSON and copy the coordinates — or use any
  annotation tool; only pixel coordinates matter. Multiply by `file width / stored width` if you read them from FaceLab.
- Have a second pass, ideally by a second person, on a few photographs. The difference between two careful humans is
  the floor: a detector cannot be shown to be better than the reference is repeatable.
- Cover what the synthetic subject cannot: open eyes, hair and hairline, glasses, beards, different skin tones,
  uneven light, phone-lens distortion at arm's length, and head turns of roughly 10°, 25°, 45° and 90°.
- Only photographs of people who agreed to this use. Keep the folder out of any synchronised or shared directory.
