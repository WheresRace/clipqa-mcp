# Testing

Use Node 22.12 or 24 for development. The Node 20 CI job checks the build and runs the MCP launch test because Vitest 5 requires a newer runtime. For how well it finds glitches, see [the study](STUDY.md).

```sh
npm ci
npm run check
npm test
npm run benchmark
npm run build
node scripts/check-launch.mjs
```

| Command | What it does |
| --- | --- |
| `node scripts/check-launch.mjs` | Starts the built server through its printed JSON settings and scans an encoded one-frame flash over MCP. |
| `npm run check` | Checks the TypeScript types. |
| `npm test` | Runs the automated tests, some with real video files. It does not record your screen. |
| `npm run benchmark` | Checks which frames are picked for viewing, on made-up timelines. It does not test glitch detection. |
| `npm run leak-check` | Repeats the heavy tools and fails if memory keeps growing or something keeps running. |
| `npm run study` | Runs the [study](STUDY.md). This takes long. |
| `npm run improve` | Trains the decision trees again. This takes long. |
| `npm run build:kernel` | Builds the pixel reader after a change in `kernel/kernel.ts`. |

The GitHub workflow runs the software tests on Windows, Linux and macOS. It does not test screen capture on them.

## Rebuild the training sample

The 0.5.1 experiment retired the old pilot to development and reserved opposite title groups for evaluation. From a fresh checkout of the 0.5.0 model and thresholds with the updated training scripts, use the same recording library throughout. Use a single study worker for a stable order when drawing new training clips. Different recording libraries and worker schedules will yield different fitted weights.

```sh
node --import tsx benchmarks/study/real.ts draw --set test --per-app 5 --turns 6
npm run improve -- --step 29 --clean 150 --retire-pilot
```

This overwrites the local model, thresholds and training log. Once the pilot is retired, use the separate audit commands in [the study](STUDY.md) for evaluation. The generic training command ignores local recordings unless explicitly requested.

## Live capture on Windows

This test is off by default. Install the better capture method first (see [Capture](CAPTURE.md#windows)), then run in PowerShell:

```powershell
$env:CLIPQA_LIVE_CAPTURE_TEST = '1'
npx vitest run tests/capture.live.test.ts
```

It opens its own small animated window behind your other windows, records it, checks the saved clip and closes it. It does not record your apps. Set `CLIPQA_TEST_OUTPUT_DIR` to keep the preview video and picture.

## Not tested yet

Screen capture on real Linux and macOS computers. If you can try it, please [open an issue](https://github.com/WheresRace/clipqa-mcp/issues) with the result.
