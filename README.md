![ClipQA — Visual testing for AI agents. Frame 145 shows a tear in an otherwise steady sunset.](docs/assets/banner.png)

**ClipQA** is an [MCP server](https://modelcontextprotocol.io) that helps coding agents catch visual bugs between screenshots. Record a window or open a video. ClipQA checks every pixel of each decoded frame for flicker, tearing, freezes and other sudden changes.

[Quick start](#quick-start) · [Tool guide](docs/TOOLS.md) · [Study](docs/STUDY.md) · [Upgrading from 0.4](CHANGELOG.md#old-tools-and-new-tools) · [npm](https://www.npmjs.com/package/clipqa-mcp)

## Try a real bug

> The settings panel sometimes disappears while opening. Start recording my game at 60 fps and let me open the panel three times. When I say done, stop and show me the frames around each suspicious change. After the fix, repeat the test and compare both recordings.

1. **Capture.** `start_recording` records in the background. You or a separate automation tool operate the app. `stop_recording` saves and scans the clip.
2. **Inspect.** Check the time, location and frames before, during and after a suspected glitch. Use `judge_issue` to mark an intentional effect, such as a damage flash.
3. **Verify.** Replay the same action after the fix. `compare_clips` reports which issues disappeared, persisted or appeared for the first time.

Already have a video? Skip recording and call `scan_clip` with an absolute path.

```json
{ "clip": "C:/Videos/settings.mp4", "startSeconds": 2, "endSeconds": 8 }
```

## Quick start

Use [Node.js](https://nodejs.org/) 22 or newer. The package includes FFmpeg. Choose **one** installation method.

### Published version

Check the [npm version](https://www.npmjs.com/package/clipqa-mcp) first. The scanner and tool names on this page require **0.5**. If npm still lists 0.4, build from source below.

```sh
codex mcp add clipqa -- npx -y clipqa-mcp
```

<details>
<summary>Claude Code, Cursor and other MCP clients</summary>

For Claude Code, run `claude mcp add clipqa -- npx -y clipqa-mcp`. For clients that accept JSON, merge this entry into the existing MCP settings.

```json
{
  "mcpServers": {
    "clipqa": { "command": "npx", "args": ["-y", "clipqa-mcp"] }
  }
}
```

</details>

### Build from source

Run these commands in the repository checkout. The last one prints the MCP settings with the paths for your computer.

```sh
npm ci
npm run build
node build/index.js --print-config
```

Merge the printed `clipqa` entry into your MCP settings and restart the client. If you installed 0.5 globally, run `clipqa-mcp --print-config` instead. On Windows the result will look like this.

```json
{
  "mcpServers": {
    "clipqa": {
      "command": "C:/Program Files/nodejs/node.exe",
      "args": ["C:/Projects/clipqa-mcp/build/index.js"]
    }
  }
}
```

**Windows startup error `spawn … ENOENT`?** Run `where.exe node` to locate Node. Use forward slashes in JSON as shown above. A single backslash before `n` becomes a newline and breaks the path. Keep the executable and the script in separate fields.

## What the scanner can miss

ClipQA looks for changes over time. A misspelled label that stays on screen needs a visual review. A fast camera pan can hide a tiny glitch, and an intentional flash can trigger a report. Inspect the evidence before changing code.

The [catalog](docs/HOW-IT-WORKS.md) describes **9,956 variations of 32 glitch types**. The [study](docs/STUDY.md) explains how we measure detection and unwanted reports on drawn scenes and recorded footage. Injecting a known fault gives us its exact location and timing. It leaves open how often the scanner finds naturally occurring bugs.

In a [paired study on 40 recordings](docs/study/AUDIT.md), the default scanner matched **122 of 146** injected faults and flagged **40 of 75** untouched stretches. It named the right glitch family in 45 of 146 cases. Review the frames before acting on a diagnosis.

If a missed bug matters more than extra reports, use `scan_clip` with `highSensitivity: true`. This runs both models over the same evidence. It matched **138 of 146** injections and flagged **50 of 75** untouched stretches in an exploratory comparison. Extra leads are marked `secondary: true`.

## Capture and privacy

- **Windows** supports window capture. For Windows Graphics Capture, see the [optional FFmpeg setup](docs/CAPTURE.md#windows).
- **Linux X11** captures windows. **macOS** captures a display. Both backends still need live hardware testing. On **Wayland**, use a saved video.
- Recording and scanning run locally. Clips stay in `~/.clipqa/sessions` by default. Your MCP client can send returned images to its AI provider.
- `qa_report` can send a picture and summary through a local model CLI for a second opinion. Set `CLIPQA_ROUNDTABLE=off` to disable that step. See [review settings](docs/REVIEWS.md).

[Capture settings](docs/CAPTURE.md) · [Testing](docs/TESTING.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [MIT license](LICENSE)
