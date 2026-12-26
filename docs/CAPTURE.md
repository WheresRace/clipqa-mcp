# Capture and settings

| System | Method (`backend`) | Records | Tested |
| --- | --- | --- | --- |
| Windows | `gfxcapture` | One window | Live, with a test window |
| Windows | `gdigrab` | One window | Live, with a test window |
| Linux with X11 | `x11grab` | One window | Automated tests only, no real capture |
| macOS | `avfoundation` | One display | Automated tests only, no real capture |
| Linux with Wayland | none | Nothing; use existing video files | Not supported |

`list_sources` shows which methods your FFmpeg has. A listed method can still fail if the system does not allow capture. ClipQA waits for the first frames before it says that recording has started.

`backend: "auto"` picks the best method. If you ask for one that is missing, you get an error. ClipQA never switches from a window to the whole screen.

## Windows

`gfxcapture` uses Windows Graphics Capture. The FFmpeg that comes with the package may not have it. This command installs one that does:

```sh
npx -y clipqa-mcp --setup-wgc
```

It downloads a build from [gyan.dev](https://www.gyan.dev/ffmpeg/builds/), which the [FFmpeg download page](https://www.ffmpeg.org/download.html) links to. It checks the SHA-256 and installs into `~/.clipqa/bin`. It needs no administrator rights and does not change your PATH. Restart your MCP client after it. Without it ClipQA uses the older `gdigrab`.

If two windows have the same title, use the `hwnd` number from `list_sources` as `window`. Minimized windows cannot be recorded. ClipQA does not restore them for you.

## Linux with X11

Install `wmctrl`, so that ClipQA can list windows. Without it, get an id from `xwininfo`:

```json
{ "window": "0x03a00007", "fps": 30, "maxSeconds": 60 }
```

ClipQA uses the display in the `DISPLAY` variable. Your FFmpeg needs `x11grab`. X11 records what is visible, so windows on top can appear in the clip.

## macOS

Give Screen Recording permission to the app that runs your MCP client. Then choose a display from `list_sources`:

```json
{ "screen": 1, "fps": 30, "maxSeconds": 60 }
```

This records the **whole display**, including other apps. Use `region` to record less. If the FFmpeg from the package does not run on your Mac, install your own and set the two paths below.

## Settings

Set these as environment variables in your MCP client.

| Variable | Default | Effect |
| --- | --- | --- |
| `CLIPQA_DATA_DIR` | `~/.clipqa/sessions` | Folder for clips, reports and lessons. |
| `CLIPQA_FFMPEG_PATH` | `~/.clipqa/bin`, then the package | Which FFmpeg to use. |
| `CLIPQA_FFPROBE_PATH` | `~/.clipqa/bin`, then the package | Which FFprobe to use. |
| `CLIPQA_THREADS` | a third of your threads, 6 at most | Threads for a scan. ClipQA uses fewer when memory is low. |

The settings for the second opinion are in [Reviews](REVIEWS.md#second-opinion).

## Common problems

- **The server does not start on Windows.** Some clients cannot start `npx` directly. Use `cmd` as the command and `["/c", "npx", "-y", "clipqa-mcp"]` as the arguments.
- **Your config uses `github:WheresRace/clipqa-mcp`.** Change it to `clipqa-mcp`. Installing from a GitHub link is not supported and can restart in a loop.
- **Start-up is slow.** Run `npm install -g clipqa-mcp` once, then use `clipqa-mcp` as the command without arguments.
- **A long scan is cut off.** Your client may have a time limit for tool calls. Raise it (in Codex: `tool_timeout_sec`), or scan a shorter range.
- **The clip is black.** Some apps block capture. Check that the window was open and not minimized.
