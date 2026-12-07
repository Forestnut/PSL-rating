# Checklist: FaceLab on a real phone

**Status, 2026-11-26: not run. Nobody has run it.** It is written for the project owner, to be carried out with a
phone in the hand. Nothing in the repository is evidence that any step below passes on a device.

What exists instead is an emulation: Chromium on a desktop, laid out at a phone's size, with touch events sent
through the debugger (`e2e/synthetic/views.e2e.ts`, portrait sizes 320 to 430 px wide; the older finger-gesture suite was removed in P5). It is a
check of the code's rules, not of a phone. The "Emulated" column says what that suite holds for a step — **✓** it
asserts this behaviour, **part** it asserts something near it, **—** nothing of the kind was ever exercised, on any
screen. Never exercised at all: a real finger, a real pinch, Safari, the on-screen keyboard, browser bars that come
and go, a phone's system ending a tab, and **landscape**.

A step is done when its box is ticked *and* its result is written down. "Looks fine" is a result; so is "did not
try".

---

## 0. Before you start

### What you need

- The phone, its browser, and two photographs of a face on it — one frontal, one profile. Your own; nothing is
  uploaded anywhere (leave Settings → AI providers alone for this test).
- A computer with this repository, on the commit under review.

```bash
npm ci
mkdir -p public/models        # the landmark model, so the phone does not have to fetch it from a CDN
curl -L -o public/models/face_landmarker.task \
  https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task
npm run build
npm start                     # serves on 0.0.0.0:3000
```

### How the phone reaches it — write down which way you used

| Way | Address on the phone | What it means for the test |
| --- | --- | --- |
| **Android, USB cable:** `adb reverse tcp:3000 tcp:3000` on the computer | `http://localhost:3000` | `localhost` is a secure context: the app runs as it would over HTTPS. Preferred. |
| **Any phone, same Wi-Fi** | `http://<the computer's address>:3000` | Plain HTTP from another machine is **not** a secure context. The browser then has no Web Locks, so the app tells a living tab from a dead one the slow way: a start-up that finds a left-over change may wait up to 2.5 s (`saving-limits.md`, L15). Settings shows no storage figure and "copy" falls back to a dialog. Everything else below is the same. |
| **HTTPS hosting of your own** | its address | As the first row. Not set up by this project. |

These three ways were written from how the app and the tools are documented to work. **None of them was tried from
here** — there is no phone here. If the address does not open, that is a finding too.

### Write down

| | |
| --- | --- |
| Date | |
| Phone, system version | |
| Browser, version | |
| Way of reaching the app (table above) | |
| Commit (`git rev-parse --short HEAD`) | |
| Second device or browser, if any | |

Run sections A to H once in the phone's main browser. If there is time for a second pass, make it the other family:
Safari on an iPhone, or Chrome on Android — they differ exactly where this app is delicate (touch, page lifecycle,
storage).

---

## A. Getting in

| # | Do | Expected | Emulated | Result |
| --- | --- | --- | --- | --- |
| A1 | Open the address. Hold the phone upright. | The dashboard, as wide as the screen: nothing cut off at the right, no sideways scrolling, text readable without zooming. | ✓ | ☐ |
| A2 | Tap the menu button in the top bar. Tap each destination once and come back. | The navigation opens over the page; every entry is easy to hit with a thumb; each goes where it says. | ✓ | ☐ |
| A3 | New analysis → choose the frontal photograph **from the gallery**. | The photograph is listed with a role (Front). The role can be changed. "Create analysis" is on the screen without hunting. | part (a file is handed over; no gallery) | ☐ |
| A4 | Again, this time **take a photograph with the camera** from the picker, if the browser offers it. | Same as A3. Note the orientation: a portrait shot must not come out lying on its side. | — | ☐ |
| A5 | Add the profile photograph as well, give it the role Side, and create the analysis. | The editor opens. On the frontal photograph landmarks appear after a few seconds (detection). Write down roughly how long it took. | part (detection runs; not on a phone's processor) | ☐ |
| A6 | If no landmarks appear: Quality tab → *Detector diagnostics* → **Test pipeline**, and copy the report. | A message that names the stage that failed (WASM, model, inference). Keep the report. | part | ☐ |

---

## B. The editor: selecting and moving a point

The line above the photograph says what a finger does with the tool in hand. With **Select** it should read "Tap a
landmark to select it, then drag it. … two fingers zoom".

| # | Do | Expected | Emulated | Result |
| --- | --- | --- | --- | --- |
| B1 | Tool **Select**. Tap on a landmark. | It is selected: its marker is highlighted and the magnifier shows it. Nothing moved. | ✓ (selection; not the magnifier) | ☐ |
| B2 | Tap *near* a landmark, a few millimetres off. | The nearest landmark within about a fingertip (22 px) is selected. | ✓ | ☐ |
| B3 | Tap between two landmarks that sit close together — the corners of an eye. Try both. | The nearer one is selected each time. Write down how many tries it takes to get the one you mean. | ✓ (which one; not how it feels) | ☐ |
| B4 | Tap on the photograph far from every landmark. | The selection is dropped. Nothing else happens. | ✓ | ☐ |
| B5 | Select a landmark, then put the finger **on it** and drag. | The landmark moves with the finger and keeps its distance from it, so it is not hidden under the fingertip. It ends where you let go. | ✓ | ☐ |
| B6 | While dragging, look at the magnifier (the small "4× loupe" square in a top corner of the photograph). | It shows the spot under the landmark, enlarged, and gets out of the way when the landmark is under it. Is it readable? Is it in the way? | — | ☐ |
| B7 | Put the finger on a landmark that is **not** selected and drag. | The photograph moves (when zoomed in); the landmark does not. This is on purpose: a pan must not shift a point by accident. | ✓ | ☐ |
| B8 | Move a landmark, then tap **Undo**; then **Redo**. | One step back puts it exactly where it was; redo puts it where you had moved it. | part (with a mouse) | ☐ |
| B9 | Drag a landmark close to the middle of the face and let go. | It stays exactly where you put it. With a finger nothing pulls it onto the symmetry line or into line with its neighbours. | part | ☐ |
| B10 | Start dragging a selected landmark and, with the finger still down, pull down the system's notification shade (or let a call or an alarm interrupt). | The landmark is back where it was before the drag. Nothing was moved, nothing to undo. | ✓ (a cancelled gesture, sent by the debugger) | ☐ |
| B11 | Rest the edge of your hand on the screen while dragging with a finger. | Whatever happens, write it down: a jump, a zoom, nothing. | — | ☐ |

---

## C. Zoom with two fingers

| # | Do | Expected | Emulated | Result |
| --- | --- | --- | --- | --- |
| C1 | Put two fingers on the photograph and spread them. | The photograph grows around the point between the fingers; the percentage in the bar under the photograph goes up (the limit is 600 %). The markers and labels keep their size. | ✓ (a computed pinch, not two fingers) | ☐ |
| C2 | While doing C1, watch the rest of the page. | **Only the photograph zooms.** The page itself does not zoom and does not scroll. On an iPhone look twice: Safari is the browser where this was never seen. | ✓ in Chromium; — in Safari | ☐ |
| C3 | Pinch back in as far as it goes. Then tap "reset view". | It stops at 50 % — the photograph at half its size. "Reset view" puts it back to 100 %, centred. | part (back to 100 % by pinch) | ☐ |
| C4 | Zoomed in: drag with one finger on a place without a landmark. | The photograph moves and cannot be pushed out of sight. | ✓ | ☐ |
| C5 | Zoomed in: move two fingers together in one direction. | The view moves with them. | part | ☐ |
| C6 | Select a landmark. Now pinch so that the **first** finger lands on that landmark. Do it five times, as carelessly as you normally would. | By design: if the first finger has already travelled a little on the selected landmark before the second arrives, it is moving the landmark and the second finger is ignored; otherwise the pinch takes over and nothing moves. **Count how often the landmark moved.** One Undo must take it back each time. | — | ☐ |
| C7 | The four buttons under the photograph: zoom in, zoom out, reset view, rotate by 90°. | Each can be hit with a thumb and does what it says. After a rotation the landmarks are still on their features. | part (size and reach; not rotation) | ☐ |
| C8 | Tap twice quickly on the photograph. | Two taps, nothing more: a double tap does **not** reset the view (with a mouse a double click does). The page must not zoom. | — | ☐ |
| C9 | Zoom in far (300 % and more; it goes to 600 %) and place a point as exactly as you can (B5). | Write down whether this is workable: can you put a point where you mean it? | — | ☐ |

---

## D. Adding and removing points

| # | Do | Expected | Emulated | Result |
| --- | --- | --- | --- | --- |
| D1 | Tool **Delete point**. The line above the photograph changes. Tap a detected landmark. | That landmark, and only that one, disappears. In the Landmarks list under the photograph it is marked as removed. | ✓ | ☐ |
| D2 | In the list, tap the removed landmark, then the button that offers to place it. | A banner names the landmark and describes where it belongs — the whole description, on the screen — with a button to stop. | ✓ | ☐ |
| D3 | Tap the photograph where the landmark belongs, right next to a neighbour. | The landmark is placed exactly under the finger; the neighbour is not selected instead and has not moved. | ✓ | ☐ |
| D4 | Tap **Detect** again. | The landmark you placed by hand stays where you put it. (A landmark you removed and did *not* place again stays removed.) | part (with a mouse) | ☐ |
| D5 | Tool **Add point**. Tap an empty spot on the photograph. | A dialog asks for a name **and stays open**. (It used to close itself, or press one of its own buttons, on the click the browser adds after a tap.) | ✓ | ☐ |
| D6 | Type a name on the phone's keyboard and confirm with "Add landmark". | With the keyboard up you can see what you type, and you can get to the "Add landmark" button — it is the only way to confirm: **the keyboard's Enter key does nothing here.** The new point appears where you tapped. After the keyboard closes the page is at its normal size, not zoomed in. | — (no on-screen keyboard was ever emulated. Facts for whoever reads the result: the field is 12 px text and takes the focus by itself; the page declares `maximum-scale=1`; the dialog is about 290 to 365 px high and scrolls inside the screen) | ☐ |
| D7 | With **Add point** still active, tap *on* an existing landmark. | It is selected; no dialog. | ✓ | ☐ |
| D8 | **Delete point**, tap your own landmark. | It is gone; the others are untouched. | ✓ | ☐ |
| D9 | Open the dialog of D5 again and dismiss it without a name. | No point is added. | part | ☐ |

---

## E. Measurements

The measuring tools are in the panel under the photograph; **Measure** in the toolbar opens it.

| # | Do | Expected | Emulated | Result |
| --- | --- | --- | --- | --- |
| E1 | Measure → **Distance**. Scroll back to the photograph. | The line above the photograph reads "Distance: pick 2 landmarks". | ✓ | ☐ |
| E2 | Tap two landmarks, each a little off-centre as a finger does. | After the first: "1 of 2 picked". After the second: a note "Measurement created", and the measurement in the list with its name, its value and two buttons (hide, delete) large enough for a finger. No landmark moved. | ✓ | ☐ |
| E3 | Close the note. Hide the measurement, show it, delete it. | Each with one tap. | ✓ | ☐ |
| E4 | **Angle** (three landmarks). | The count in the line above the photograph follows each tap; the angle is listed. Is it clear at which landmark the angle is measured? | — (only Distance was emulated) | ☐ |
| E5 | **Ratio** (four landmarks). Half-way through, pick a wrong one on purpose. | Write down whether you could correct it, and how. | — | ☐ |
| E6 | With a measuring tool active, pinch to zoom and then go on picking. | The picks made so far are kept; the pinch picks nothing. | — | ☐ |
| E7 | Having measured, move one of the landmarks the measurement uses (tool **Select**). | The value in the list follows. | part (with a mouse) | ☐ |

---

## F. Scrolling

The photograph does not scroll the page: a finger that starts on it belongs to the editor. To scroll, start beside
it, above it or below it.

| # | Do | Expected | Emulated | Result |
| --- | --- | --- | --- | --- |
| F1 | Put a finger on the photograph and swipe up and down. | The page stays where it is. | ✓ | ☐ |
| F2 | Scroll the editor from top to bottom, starting each swipe outside the photograph. | There is always somewhere to put the finger: you can get past the photograph in both directions without touching it. | part (the canvas is at most 70 % of the screen's height; nobody tried with a thumb) | ☐ |
| F3 | Scroll the Landmarks list under the photograph to its end and on. | The list scrolls; at its end the page takes over, without sticking. | — | ☐ |
| F4 | At the very top of the page, pull down beside the photograph. | The browser's pull-to-refresh may reload the page — that is the browser. After the reload nothing is lost (section G). Pulling down *on* the photograph must not reload. | — | ☐ |
| F5 | Open Scoring, Harmony and the Report; scroll each to the end. | No page scrolls sideways. Tables fit the screen; nothing is cut at the right edge. | ✓ | ☐ |
| F6 | Tap a metric to open its detail; scroll inside it; close it. | The detail fits the screen, scrolls, and closes with its button. Write down whether the page behind it moved. | part (opens, fits, closes) | ☐ |
| F7 | Scroll a long page up and down so the browser's address bar hides and comes back. | The top bar of the app stays put; nothing jumps under the finger; no strip of content ends up hidden behind a bar. | — | ☐ |
| F8 | iPhone: zoomed in on the photograph, pan from the very left edge of the screen. | Write down whether Safari's "back" gesture took the swipe. | — | ☐ |

---

## G. Saving, reloading, getting changes back

How to read the save status on a phone: a **green dot** in the top bar means saved. Words appear only when
something is not: "Saving", "Not saved", "Conflict". A note "Unsaved change restored" after opening the app means a
change had not reached storage when its page went away, and was put back from the recovery copy. Whether that note
appears is not the test; **whether your change is there is.**

For each step: move one landmark to a place you will recognise (drag the chin point well off the face), then do
what the step says **at once** — within a second.

| # | Do | Expected | Emulated | Result |
| --- | --- | --- | --- | --- |
| G1 | Move a landmark. Wait until the dot is green. Reload the page. | The landmark is where you put it. | ✓ | ☐ |
| G2 | Move a landmark and reload **at once**. | The landmark is where you put it. | ✓ | ☐ |
| G3 | Move a landmark and at once go to the home screen. Open another app. Wait ten seconds. Come back. | The page is as you left it, the dot green. Reload: still there. | part (hiding a page is covered in unit tests only — the test browser never hides a tab) | ☐ |
| G4 | Move a landmark and at once close the tab. Open the address again, open the analysis. | The landmark is where you put it. | ✓ (on a desktop) | ☐ |
| G5 | Move a landmark and at once **remove the browser from the list of running apps**. Start the browser, open the app. | The landmark is where you put it. This is the case the recovery copy exists for; on a phone it has never been tried. | part (a crashed desktop renderer) | ☐ |
| G6 | Move a landmark, lock the screen for a minute, unlock. | As you left it. Reload: still there. | — | ☐ |
| G7 | Leave the app open with an analysis, use the phone for other things for an hour or open many heavy apps, and come back. | If the system had ended the page, it loads again by itself. Your last change is there. | — | ☐ |
| G8 | Tap **Save**. | A note "Saved"; the dot green. | part | ☐ |
| G9 | Open the same analysis in a **second tab**. In tab 1 move a landmark; switch to tab 2. | Tab 2 shows the new position — at once or after a moment. Then move another landmark in tab 2 and switch back: tab 1 shows both. No question is asked in this sequence. If a notice "… was changed in another tab" appears, write down exactly what you did before it: it is not necessarily wrong, and it is worth knowing. | part (two tabs are covered on a desktop, where both stay visible; a phone hides one) | ☐ |
| G10 | Settings → Privacy & data → export everything; note the file's size; then, in a **private tab**, open the app. | The private tab starts empty — it has its own storage, which is gone when it closes. The export is a file you can keep. This is the only copy of your work outside the browser (`saving-limits.md`, L6). | — | ☐ |

Not promised, and not to be tested by pulling the battery: a change made in the instant before the phone itself
goes down (`saving-limits.md`, L1).

---

## H. Upright and on its side

**Landscape has never been tested — not on a device, and not by the suite, whose every phone is upright.** Expect
findings here; that is what this section is for.

What the code does, so you know what you are looking at: below a width of 1024 px the editor is a page that scrolls,
and the photograph's box is as wide as the page, at least 240 px and at most 70 % of the screen high. On a phone
lying on its side that makes a wide, low box, and the photograph is shown small inside it.

One look was taken while this checklist was written — **a look in the emulation, on 2026-11-26, not a test and not
kept as one**: Chromium laid out at 568 × 320, 667 × 375, 844 × 390 and 932 × 430 with a finger for a pointer, on a
square render.

- All 17 views were as wide as the screen, with nothing past the right edge and no control smaller than a finger.
- **The face is smaller on a phone lying on its side than on the same phone upright.** From the bridge of the nose to
  the chin it measured 71 to 90 px, against 91 px at 320 × 568 and 113 px at 390 × 844 upright. Forty landmarks and
  the labels of the guides sit on top of each other at that size: nothing can be done before zooming in.
- **The line that says what a finger does, the photograph and the bar with the zoom buttons do not fit on the screen
  together.** With the line directly under the app's top bar, the photograph's box ends at 324 to 385 px and the bar
  under it at 373 to 434 px, on screens 320 to 430 px high. On the lowest one the photograph itself is cut by 4 px.
- Beside the photograph there are 9 px on each side — no room for a finger. To scroll the page, the finger has to
  start on the app's top bar (56 px) or on what is left above or below the photograph: 24 px on the lowest screen,
  56 to 73 px on the others. A real browser's own bars take more.
- The dialog that asks for a landmark's name is 291 px high there and fitted without a keyboard — on the lowest
  screen with 4 px to spare. With a keyboard up it was not looked at; it cannot be, in the emulation.

None of this was changed. It is listed with the remaining problems in `docs/archive/PROJECT_STATE.md` §7.

| # | Do | Expected | Emulated | Result |
| --- | --- | --- | --- | --- |
| H1 | In the editor, upright, select a landmark and zoom in a little. Turn the phone on its side. | The page lays itself out again, as wide as the screen. The landmarks are on their features. Write down whether the selection and the zoom survived. | — | ☐ |
| H2 | On its side: look at the photograph. | Write down how large the face is, and whether you can work on it after a pinch. | — (measured once, see above: small) | ☐ |
| H3 | On its side: the toolbar (views, tools, Measure, undo, redo, Detect, Save). | Every button is on the screen and can be hit. Nothing is cut at the right edge. | — (seen once in the emulation: they fit) | ☐ |
| H4 | On its side: repeat B5 (drag a point), C1 (pinch), D5–D6 (add a point, with the keyboard up), E1–E2 (a distance). | As upright. With the keyboard up on a phone lying on its side very little of the screen is left: can you see what you type, and reach "Add landmark"? | — | ☐ |
| H5 | On its side: repeat F1–F2. | You can still scroll past the photograph — by starting on the app's top bar, or on the strip left above or below the photograph. Write down how hard that is with the browser's own bars showing. | — (see above: 24 to 73 px of strip, plus the top bar) | ☐ |
| H6 | On its side: open the menu, Scoring, the Report, a metric's detail, Settings, FaceGPT. | Each fits the width; nothing is unreachable below the fold of a low screen; dialogs can be closed. | — (width seen once in the emulation; the menu, the detail and the dialogs were not opened) | ☐ |
| H7 | Turn the phone **while** dragging a landmark. | Write down what happened to the landmark. One Undo must be enough to put it back. | — | ☐ |
| H8 | Turn back upright. | The layout of section A is back. Nothing was lost; the dot is green. | — | ☐ |
| H9 | With rotation locked in the system, and the phone on its side. | The app stays upright and usable. | — | ☐ |

---

## What to send back

For every step that did not go as expected, or that you could not judge:

1. the step's number, the phone and the browser;
2. what you did and what happened, in a sentence;
3. a screenshot — or, for anything that moves (B, C, H7), a screen recording;
4. for detection: the *Test pipeline* report (A6).

Steps marked **—** in the "Emulated" column are the ones nobody has any evidence about. If time is short, do those
first: A4, B6, B11, C6, C8, C9, D6, E4–E6, F3, F4, F7, F8, G6, G7, G10 and all of H.

## What this checklist does not cover

- Whether the landmarks are *right* on your photographs. That is a different measurement
  (`real-photo-evaluation.md`).
- AI providers, FaceGPT answers, exports to other apps.
- Tablets, foldables, a phone with a mouse or a keyboard attached, screen readers, text enlarged in the system's
  settings.
- How long the battery lasts, and how warm the phone gets, during detection.
