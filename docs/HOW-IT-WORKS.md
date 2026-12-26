# How it works

A scan has five steps. All of them run on your computer.

## 1. Read every pixel

FFmpeg decodes the clip at its own resolution and frame rate, up to 120 frames per second. A small WebAssembly program (SIMD, so it handles many pixels at once) reads each frame. Its source is [kernel/kernel.ts](../kernel/kernel.ts).

Brightness is read for every pixel. Colour is read at half resolution, because that is how most video stores it.

The picture is split into small square cells. For each cell ClipQA keeps numbers such as brightness, colour, fine detail and amount of change. The later steps use these numbers and not the pixels.

## 2. The return test

When a cell changes, ClipQA remembers how it looked before. It then compares the next frames with that memory.

A patch that changes and then **goes back to what it was** is the sign of a glitch. Flashes, dropouts and flicker do this. Normal movement rarely undoes itself.

The patch must return within about 0.4 seconds. A change that stays longer usually looks like something the app did on purpose.

Some problems do not follow this pattern and have their own checks:

- freezes, missing frames and frames in the wrong order. Four or more nearby short holds can indicate a recording cadence mismatch. ClipQA suppresses those short repeats, which can also hide genuine repeated stuttering. Use the motion metrics to check pacing.
- shaking of the whole view
- tearing, and areas that stop updating
- dots that stay in place while the camera moves
- the bright magenta that engines draw for a missing texture

## 3. Cancel camera movement

When the camera moves, every cell changes. ClipQA measures how far the whole picture moved, shifts it back, and runs the return test again. This makes a glitch visible on top of the camera movement.

## 4. Judge each candidate

Many normal things also change and return, such as a blinking text cursor. A set of decision trees judges each candidate. They use measurements such as length, size, strength, how sudden it is, and how busy the area around it is.

The trees were trained by `npm run improve`. It proposes one small change at a time and keeps it only if clips held back from the learning are judged better. The [study](STUDY.md) uses other clips.

For localized changes, 41 trees also vote on the glitch family. They use the strongest measured component, with one training example per eligible clip. A strict majority can change the suggested family. Dedicated rules still handle lines, edge bars and missing textures. These names are hypotheses to check against the frames.

## 5. Look back

A glitch often happens more than once. After each pass, ClipQA takes what it found and searches the clip again. It is less strict about changes that are in the same place and look alike. It stops when a pass adds nothing, or after 12 passes.

## The oddity database

Each issue is matched to an entry in a database ([src/scan/catalog.ts](../src/scan/catalog.ts)). It has **32 kinds** of glitch, such as "Screen tearing" or "Something vanishes for a moment". Each kind lists how it looks, usual causes and what to check.

The database has **9,956 signatures**. A signature is one combination of kind, look, size, length, strength and scene:

```text
blink/white/small/1f/strong/camera
```

These are combinations. They are **not** 9,956 separate detectors. They describe an issue exactly, and they give the study a fixed list of cases to test.

The kind is a best guess. A glitch can be found at the right time and place but get the wrong name. The study counts both.

Use `search_oddities` to search the database in plain words.

## Lessons

`judge_issue` stores what you teach it in `learned.json`, in the ClipQA data folder. Lessons belong to one app, which is recognised by its window title.

- **intended**: the same kind of issue, at the same place and with a similar length, is not reported again. Scans still say how many issues were ignored.
- **missed**: ClipQA measures that place and time, and becomes more alert to similar changes there. If there is nothing it can measure, it saves a reminder. Every later scan of that app then asks the agent to check it by eye.

Lessons do not retrain the decision trees. Use `verdict: "list"` to see them and `verdict: "forget"` to remove one.

## What it cannot see

- **Things that are wrong the whole time**, such as a misspelled word, bad proportions or a broken layout. The missing-texture colour and stuck dots are exceptions. Use `view_clip` for the rest.
- **Glitches between recorded frames.** At 30 FPS, something shorter than 33 ms can fall between two frames. Record at 60 FPS.
- **Faint, small glitches in a busy picture.** Repeat the action with a still camera.
- **Problems made by the recorder.** A freeze can come from the recording and not from the app. Record again to check.

Each scan lists its own blind spots under `blindSpots`.
