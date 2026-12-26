# Tool guide

This page shows the main tasks. Your agent sees the full list of parameters when it connects.

**Clips.** Tools that take `clip` accept a clip id, the first 6 or more characters of an id, or the full path of a video file. Without `clip` they use the newest clip. `compare_clips` takes `before` and `after` instead. Video files can be up to 2 GiB and one hour long. They are copied into the data folder once.

**Regions.** A `region` is a part of the picture, written as fractions from 0 to 1 from the top left:

```json
{ "x": 0.5, "y": 0, "width": 0.5, "height": 0.5 }
```

## The normal loop

1. `start_recording` the window.
2. Do the action. Call `mark_event` at important moments.
3. `stop_recording`. It saves the clip and scans it.
4. Look at the pictures. Fix real problems. Call `judge_issue` for things that are intended.
5. Record again, until a scan finds nothing.

## Record

```json
{ "window": "My Game", "fps": 60, "maxSeconds": 60 }
```

`window` is a title, a part of a title, or an id from `list_sources`. On macOS use `screen` with a display number.

| Parameter of `start_recording` | Default | Use |
| --- | --- | --- |
| `fps` | 60 | 1 to 60. 60 catches one-frame glitches that 30 can miss. |
| `maxSeconds` | 120 | Recording stops by itself. The most is 3600. |
| `keepLastSeconds` | off | Keep only the last 5 to 600 seconds, to wait for a rare bug. |
| `region` | whole window | Record only a part. |
| `maxWidth` | off | Make wide windows smaller. Without it every pixel is kept. |
| `mouse` | false | Draw the mouse pointer. |
| `logs` | none | Follow log files. New lines become marks on the clip. |
| `request` | none | What the user asked for. `qa_review` uses it. |

**While it records.** `check_recording` returns a screenshot from about two seconds ago. `waitForStillSeconds` waits until the picture stops changing. `videoSeconds` adds a short video.

**Marks.** `mark_event` with a `label` marks the current moment. For a saved clip, add `atSeconds`. Use `followLog` to follow a log during the recording. For Roblox Studio:

```json
{ "followLog": { "path": "C:\\Users\\you\\AppData\\Local\\Roblox\\logs", "pattern": "FLog::Output|FLog::Error|FLog::Warning" } }
```

**Interrupted recordings.** If the server stopped during a recording, the saved parts are joined when you next use that clip.

## Scan

`stop_recording` scans by default. Set `scan` to false to only save. Use `scan_clip` for a saved clip, a video file or a part of one:

```json
{ "clip": "C:\\videos\\bug.mp4", "startSeconds": 10, "endSeconds": 25 }
```

Set `highSensitivity: true` on `scan_clip` to run the previous model over the same decoded evidence too. The primary results appear first. Additional candidates have `secondary: true`. Check the `more` count and increase `maxIssues` if needed. This costs more processing and may flag intentional motion.

Both scan tools accept `minConfidence` from 0 to 1. The default of 0 shows all candidates. Try 0.8 for a shorter first review. The score ranks evidence and is not a calibrated probability. The response gives a `filtered` count when it hides candidates. Issue IDs stay the same for `judge_issue`.

One call covers up to 180 seconds. For a longer clip the reply has `nextStartSeconds`. Call `scan_clip` again with that as `startSeconds`.

`motion: true` also measures smoothness, real frame rate, pacing, easing, sharpness and exposure. `pictures` (0 to 8, default 3) sets how many issue pictures you get.

## Teach

| Call to `judge_issue` | Effect |
| --- | --- |
| `{"verdict": "intended", "issue": 2, "note": "damage flash"}` | Issue 2 of the last scan is by design. It is not reported again for this app. |
| `{"verdict": "missed", "startSeconds": 4.2, "region": {...}}` | You see something that the scan did not report. |
| `{"verdict": "list"}` | Show all lessons. |
| `{"verdict": "forget", "lesson": "<id>"}` | Remove a lesson. |

`search_oddities` looks up a glitch in plain words, for example `{"query": "stripes"}`. Without a query it lists all kinds.

## Look

`view_clip` returns pictures. Choose a `mode`:

| Mode | Shows | Needs |
| --- | --- | --- |
| `overview` | The frames worth seeing. This is the default. | |
| `frames` | Exact frames, up to 16. | `times` |
| `zoom` | One part of a frame, larger. Without `cell` or `region` it shows a grid to choose from. | one time in `times` |
| `strip` | Every frame of up to 10 seconds, with repeats and jumps marked. Long ranges show every Nth frame. | a short range |
| `onion` | Movement in one picture, from blue (early) to red (late). Up to 10 seconds. | a short range |
| `changes` | A map of everything that changed. Up to 60 seconds. | a range |

Zooming in does not add real detail. For more detail, record without `maxWidth` or move the camera closer.

## Compare before and after

```json
{ "before": "<old clip id>", "after": "<new clip id>" }
```

`compare_clips` lists issues that are fixed, still there or new. It also shows which quality measurements moved and when the pictures differ, and writes an HTML report.

The clips are lined up by a `mark_event` label that is in both, or else by their movement. Using the same label in both recordings is the safest way. You can also set `beforeStart` and `afterStart` yourself.

Use `ignore` for parts that always differ, such as a clock. Set `video` to true to save a side-by-side video. A difference is not always a mistake, so check it.

## See a 3D model from every side

ClipQA never moves the camera itself. `orbit` gives you a script that does, for Roblox Studio or Blender, or a list of views for other engines.

1. Call `orbit` with `step: "plan"`, the `engine` and the `target`.
2. Start recording, then run the script it returns.
3. Call `stop_recording` with `scan: false`.
4. Call `orbit` with `step: "sheet"` and the same settings. It returns labelled pictures of every view.

The default is 80 views: 8 directions, 5 heights and 2 distances. This takes about 49 seconds.

## Manage clips

`list_clips` shows the newest 10 clips, their issue count and the video path. `delete_clips` takes `clips` (full ids) or `olderThanHours`. It only shows what it would delete until you add `confirm: true`.

For graded checklists see [Reviews](REVIEWS.md).
