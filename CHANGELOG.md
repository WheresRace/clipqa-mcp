# Changelog

All notable changes will be documented here.

## 0.5.1 - 2026-12-25

- Retrained detection on 838 clips over 1,000 rounds and added a majority vote for the family of local visual changes.
- The default generated fewer reports on untouched recordings and missed more injected faults. [Compare the results](docs/study/AUDIT.md).
- Added `highSensitivity` to `scan_clip` for a second opinion on the same decoded evidence. The additional reports carry `secondary: true`.
- Reuse tree scores between scan passes for clips with up to 50,000 candidate changes.

## 0.5.0 - 2026-12-25

ClipQA now finds glitches itself, and has 16 tools instead of 27. **Old tool names no longer work.** See the table below.

### New

- Run `clipqa-mcp --print-config` to generate client JSON with absolute paths, including Windows paths that survive JSON parsing.

- `scan_clip` reads every pixel of every frame and lists what should not look like that. Each issue has a time, a place, usual causes and what to check. The worst ones have a before / wrong / after picture.
- `stop_recording` scans the clip by default.
- `judge_issue` teaches ClipQA what is intended and what it missed. Lessons are stored on your computer, per app.
- `search_oddities` searches a database of 32 kinds of glitch in 9,956 forms. The forms are combinations of kind, look, size, length, strength and scene. They are not separate detectors.
- `compare_clips` lists which issues are fixed, still there or new.
- A [study](docs/STUDY.md) that anyone can repeat with `npm run study`.

### Changed

- Tools that take `clip` accept a clip id or the full path of a video file. Without it they use the newest clip.
- `start_recording` records at 60 FPS by default. It was 30.
- `mark_event` uses the kind `action` by default. It was `note`.
- `record_findings` takes up to 40 grades in one call.
- `qa_report` includes the second opinion of small models.
- `compare_clips` saves a side-by-side video only when you set `video` to true.

### Old tools and new tools

| 0.4 | 0.5 |
| --- | --- |
| `capture_status`, `list_sources`, `list_windows` | `list_sources` |
| `start_recording` | `start_recording` with new parameters, see below |
| `recording_progress` | `check_recording`; add `videoSeconds` for a video |
| `wait_until_stable` | `check_recording` with `waitForStillSeconds` |
| `mark_event` | `mark_event`; `timestampSeconds` is now `atSeconds` |
| `attach_log` | `mark_event` with `followLog` |
| `stop_recording` | `stop_recording`; set `scan` to false to only save |
| `recover_session` | Not needed. Use the interrupted clip in any tool that takes `clip` |
| `import_clip` | Not needed. Give the full path of the file as `clip` |
| `get_clip`, `list_sessions` | `list_clips` |
| `inspect_clip` | `scan_clip` to find problems, `view_clip` to look |
| `get_frames` | `view_clip` with `mode: "frames"` and `times` |
| `zoom_frame` | `view_clip` with `mode: "zoom"` |
| `inspect_between` | `view_clip` with `mode: "strip"`, `"onion"` or `"changes"` |
| `analyze_motion` | `scan_clip` with `motion: true` |
| `compare_clips` | `compare_clips`; the clips are now `before` and `after`, and `ignoreRegions` is `ignore` |
| `orbit_plan` | `orbit` with `step: "plan"` |
| `orbit_sheet` | `orbit` with `step: "sheet"` |
| `qa_review` | `qa_review` |
| `record_finding` | `record_findings` |
| `qa_report`, `roundtable_review` | `qa_report` |
| `delete_session`, `cleanup_sessions` | `delete_clips`; add `confirm: true` to really delete |

New parameters of `start_recording`:

| 0.4 | 0.5 |
| --- | --- |
| `windowTitle`, `windowTitleContains`, `hwnd`, `windowId` | `window` |
| `screenIndex` | `screen` |
| `bufferSeconds` | `keepLastSeconds` |
| `crop` | `region` |
| `drawMouse` | `mouse` |
| `display` | Removed. Set the `DISPLAY` variable |

## 0.4.0 - 2026-11-05

- See between frames: `inspect_between` shows every frame of a range with repeated frames and jumps flagged (`strip`), moving parts layered earliest to latest (`onion`), or a map of everything that changed in any frame (`changes`).
- Compare by quality: `compare_clips` measures both clips (smoothness, real FPS while moving, frame pacing, easing, jitter while still, sharpness, exposure, flicker, black frames, colour) and reports each as improved, regressed or unchanged. It also compares every aligned frame on a divergence timeline, saves a watchable side-by-side MP4, and lists grade changes when both clips were reviewed. Replies list only the rows that moved.
- `analyze_motion` includes the same quality measurements and settle time after events.
- Graded scoring: checkpoints are graded 0-4 against written standards. A plain pass is grade 3 and keeps full points. Profiles for character, UI, VFX, camera, gameplay and general work; character adds the principles of animation. Measured checkpoints are auto-graded. Up to +10 bonus points for measured smoothness, full frame rate, even pacing, easing, steadiness and excellent grades, plus a letter grade. `qa_review` accepts must-pass `requirements`.
- Roundtable audit: after a complete review, `qa_report` has small models (Claude Haiku and Codex through their local CLIs) audit it for misses and disputed grades. It runs once per distinct review, with no tools, one compact image, a token budget, and timeouts that kill the whole process tree. `roundtable_review` fetches the result; `CLIPQA_ROUNDTABLE=off` disables it.
- Memory: the frame decoder fills one buffer per frame instead of re-concatenating on every chunk, and the image cache is capped. `npm run leak-check` verifies a flat heap and no leftover processes, timers or pipes after shutdown.
- `stop_recording` suggests `qa_review` as the next step. Tests never start real reviewers.

## 0.3.0 - 2026-10-29

- Add a structured QA review: `qa_review` checklist (body proportions, twisted/broken meshes, pose vs request, fluidity, every-angle coverage, materials), `record_finding` with zoomed evidence, and `qa_report` scoring with PASS / NEEDS WORK / FAIL / INCOMPLETE verdicts.
- Add `analyze_motion`: fluidity score with hitches, pops and uneven speed.
- Add 360° inspection: `orbit_plan` (Roblox Luau, Blender Python or generic views, with close-up passes) and `orbit_sheet` (finds each held view from camera cuts).
- Add `zoom_frame` with a labelled grid and cell/range, point+factor or region targets at native resolution.
- Add `wait_until_stable`, `attach_log` / `start_recording.logs`, and `recover_session` for interrupted recordings.
- `compare_clips` now auto-aligns runs by shared events or motion, samples around changes and events, and supports a larger analysis canvas.
- `start_recording` accepts `windowTitleContains`, `crop` and `request`; `inspect_clip`/`get_frames` accept `region`; contact sheets and reports show event labels.
- Fix: event timestamps are measured from the first captured frame, not session creation, so live events line up with the video.
- Faster: batched frame extraction, per-process caching of capture capability and encoder probes, and a precompiled Windows window-list helper.
- `get_frames` validates all timestamps before extracting; the server version is read from package.json.
- Stop committing `build/`. Installing from a GitHub link (`github:WheresRace/clipqa-mcp`) is no longer supported: it reinstalled and recompiled everything on each launch, could loop past client startup timeouts and flood the disk. Use the npm package.
- Remove the `prepare` script so a GitHub install fails fast instead of compiling in a restart loop.
- Stop active recordings and exit cleanly when the MCP client closes stdin or sends SIGINT/SIGTERM/SIGHUP/SIGBREAK.

## 0.2.1 - 2026-09-15

- Publish the public package to the npm registry and use `npx clipqa-mcp` as the primary installation route.
- Protect the GitHub `main` branch from force pushes and deletion.

## 0.2.0 - 2026-09-15

- Add Windows Graphics Capture with capability checks and optional verified FFmpeg setup.
- Add Linux X11 window and macOS display capture backends (native validation pending).
- Add disk-based rolling recording, correctly rebased events, and live preview exports.
- Add progress screenshots, saved video links, explicit deletion and age-based cleanup.
- Add local perceptual indexing, static/black-frame warnings, and cached analysis.
- Add before/after comparisons with ignore regions, difference maps and standalone HTML/JSON reports.
- Add video imports and timestamped application events for general-purpose QA.
- Improve window discovery, first-frame startup checks, shutdown, command timeouts, and concurrent event persistence.
- Replace the README banner with a minimal imagegen asset and document actual platform/QA limits.
- Keep the Roblox Studio plugin deferred.

## 0.1.3 - 2026-09-14

- Keep installation guidance on the verified direct GitHub route until the package is published to the npm registry.
- Report the correct server version during MCP initialization.

## 0.1.2 - 2026-09-14

- Include the compiled server in GitHub checkouts so direct and global GitHub installs do not require TypeScript during installation.

## 0.1.1 - 2026-09-14

- Make direct GitHub installs build the executable automatically.
- Correct the installation and MCP client examples for the GitHub release.

## 0.1.0 - 2026-09-14

- Initial Windows-first MCP server.
- Background capture of one application window.
- Timestamped QA events, contact sheets, and exact-frame retrieval.
- Hardware encoder selection with CPU fallback.
- Temporal evidence coverage benchmark and automated test suite.
