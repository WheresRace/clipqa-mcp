# The study

The study asks two questions:

1. When there is a glitch, does ClipQA report it at the right time and place?
2. When there is no glitch, does it stay quiet?

## Results

This is a pilot study. The checked-in [model log](../benchmarks/study/improve-log.json) records 120 optimization rounds on 399 generated clips, including validation clips. The default training command proposes 1,000 changes. Its output is separate from the model evaluated here.

The drawn sample uses every 41st signature, 120 controls and 16 H.264 checks. It was used during development. For the recording study, the first 17 test groups were reserved for diagnostics, including investigation of repeated frames. The linked results use the remaining groups. No private recordings or titles are included.

| Recorded footage | Matched injected faults | Correct family | Untouched stretches flagged |
| --- | ---: | ---: | ---: |
| 0.5 default | 75/86 | 29/86 | 34/43 |
| 0.5 with `minConfidence: 0.8` | 57/86 | 22/86 | 24/43 |
| Earlier heuristic baseline | 55/86 | ? | 27/43 |

The default flagged many untouched stretches. A match only means a report overlapped an injection. It does not establish that the injection caused the report. The optional filter reduces reports and misses more faults. The score is a ranking heuristic. The two-clip difference between the filtered mode and the earlier baseline is too small to establish superiority.

On the drawn sample the default matched 216 of 243 injected faults. It flagged 51 of 120 controls. Looking back did not improve the aggregate match rate on this sample.

- [Drawn scenes](study/TABLES.md): totals, and tables by kind, strength, length, scene and size
- [Real screen recordings](study/REAL.md) and [per-stretch results](study/REAL.csv)
- [Filtered results](study/FILTERED.md) and [per-stretch results](study/FILTERED.csv)
- [results.json](study/results.json): the drawn-scene results as data
- [clips.csv](study/clips.csv): one line per drawn clip, so you can check the totals

## Test 1: drawn scenes

A script draws short clips of 60 frames, at 320x180 pixels and 30 or 60 FPS. The scenes look like interfaces, tile maps, landscapes, organic textures and rooms. The camera is still, objects move, or the camera moves.

A full run has two groups:

- **9,956 clips with one glitch.** Each signature in the database is drawn once.
- **3,000 clean clips.** Many contain normal things that can look like glitches: cuts, fades, spinners, typing, tooltips, particles and moving objects.

Because the script puts the glitch in, the correct answer is known exactly. If a glitch would be too faint to notice (for example black on black), the clip is drawn again, up to four times.

### How a clip is scored

| Measure | Meaning |
| --- | --- |
| Found | An issue overlaps the glitch in time (one frame of slack) and in place (2% of the picture of slack). |
| Named | A found issue also has the right kind. |
| False alarm | A clean clip has at least one issue. |
| Extra issue | A clip with a glitch also has an issue that does not match it. |

### Training and test clips are separate

Every clip is made from a seed number. Training and test use different seed ranges, so they never share a clip. `npm run improve` uses training seeds only. `npm run study` uses test seeds only.

### After video compression

Most clips go to the scanner as raw frames. A small group is also saved as H.264 video and read back through the full scanner, as a normal recording would be. This group is small, so its range is wide.

## Test 2: real screen recordings

Drawn scenes are not real apps. The second test cuts short pieces out of recordings of real apps and games.

- One piece in three is left untouched. The others get one known glitch from the database.
- We grouped recordings by normalized window title and split those groups between training and testing. Different titles can belong to the same app. The shipped trees used generated clips only.
- Glitches that would not be visible are left out, for example a freeze where nothing moves.
- A report on an untouched piece counts against ClipQA. Some of these may be real glitches in the recording, so this number can be too high.

The glitches are still added by a script. This test shows how ClipQA handles real pictures. It does not show how often real apps have each kind of glitch. The script is [benchmarks/study/real.ts](../benchmarks/study/real.ts).

## What ClipQA is compared with

**Approximation of ClipQA 0.4.** The [benchmark](../benchmarks/study/worker.ts) uses the earlier metrics and heuristic rules. Detectors for flashes, black frames, flicker, pops and hitches run on the same clips. They only report a time, so they are not checked for place. This makes the comparison easier for 0.4.

**Periodic screenshots** (drawn scenes only). We check if the glitch is on screen at the moment of a screenshot, taken once or four times per second from a random start. We assume that whoever looks always notices it. Real results would be lower.

**One pass only** (drawn scenes only). The same scanner runs without the look-back loop, to show what the loop adds and what it costs in false alarms.

## Confidence intervals

A result such as "90 of 100" is an estimate. Another 100 clips would give a slightly different number. Each percentage therefore has a 95% Wilson interval. This method also works when a result is close to 0% or 100%. A wide interval means there were few clips.

These are descriptive intervals. Several stretches can come from the same recording and can overlap, so treating them as independent can understate uncertainty. Exact-frame rates use detected glitches as the denominator.

## Limits

- **Drawn scenes are not real apps.** They are small, simple and short.
- **Training and test scenes come from the same drawing script.** The clips differ, but the style is the same. This can make test 1 look better than daily use.
- **Each signature counts the same.** Real glitches are not spread evenly, so your own rate will differ.
- **We chose the kinds.** The study says nothing about glitches that are not in the database.
- **A report that covers the whole picture matches any place.** "Found" is therefore easier to reach for such reports.
- **It tests the scanner, not the agent.** It does not measure if an AI agent understands the report or fixes the right code.

## Run it yourself

You need Node.js 22 or newer and a copy of this repository.

```sh
npm ci
npm run study -- --step 41 --clean 120 --videos 16
```

This repeats the drawn sample above. It **overwrites** the files in `docs/study`. For the full study:

```sh
npm run study
```

The full study takes about an hour with 4 threads. It uses a third of your processor threads, up to 6. Set `CLIPQA_STUDY_THREADS` to change that.

You can split the work over several computers. Each part writes a `part-N.json` file to `benchmarks/study/.cache`. Put all parts in one folder and join them:

```sh
npm run study -- --shard 0/16
npm run study -- --merge <folder>
```

## Run on your recordings

Use Node 22 or newer with a local ClipQA library. Start with an empty study cache in a fresh checkout. Reuse that cache only with the same recording library, split, sample size and shard count. The draw step stores measurements locally. The report exports aggregate counts and an anonymous CSV.

```sh
node --import tsx benchmarks/study/real.ts draw --set test --per-app 5 --turns 6
node --import tsx benchmarks/study/real.ts report local-results.md --set test
```

For the reported split we passed `--first-group 18` to the report command. Add `--min-confidence 0.8` for the filtered run. Your library will produce different results. Clips must have a usable 20?60 fps segment long enough for 60 frames plus context. Half the attempts use a 320?180 crop and the rest a scaled 640?360 view. Faults are inserted after decoding. A match can be coincidental, especially in busy footage. The control rate and correct-name rate help interpret detection counts.

## Testing a whole agent

To measure if ClipQA helps an AI agent, compare the same agent with and without it:

1. Prepare at least 30 test runs: short glitches, timing problems, problems that are always there, and clean runs. Keep the answers hidden.
2. Use the same model, prompt, token limit and number of pictures for each method.
3. Count problems found, false alarms, correct times, correct causes, and cost.
4. Report confidence intervals and keep every answer the model gave.

We have not published such a test yet.
