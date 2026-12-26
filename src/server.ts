import { readFileSync } from "node:fs";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import sharp from "sharp";
import type { ClipQaConfig } from "./config.js";
import { MediaProcessor } from "./media.js";
import { NodeCommandRunner } from "./process-runner.js";
import { Recorder } from "./recorder.js";
import { Roundtable } from "./roundtable.js";
import { Memory } from "./scan/memory.js";
import { SessionStore } from "./session-store.js";
import { registerComparison } from "./tools/compare.js";
import { registerInspection } from "./tools/inspect.js";
import { registerRecording } from "./tools/record.js";
import { registerReview } from "./tools/review.js";
import type { Context } from "./tools/shared.js";

export const VERSION: string = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;

/** Sent to the client on connect, so every agent knows the loop without a separate skill. */
export const INSTRUCTIONS = `ClipQA records an app window and finds visual glitches that screenshots miss.

After any change to something visual, work in this loop:
1. start_recording the window, perform the action (mark_event at key moments), then stop_recording. It scans every pixel of every frame and returns the issues with before / wrong / after pictures.
2. Look at each picture. Fix real problems in the app. For something intended, call judge_issue so it is not reported again.
3. Record and scan again. Repeat until a scan finds nothing. compare_clips shows what is fixed and what is new.
4. The scan only sees changes over time. Check still problems (text, layout, proportions, art) yourself with view_clip.

For a graded result use qa_review, record_findings, qa_report. For 3D models use orbit. Every tool that takes clip accepts a clip id or the absolute path of a video file and defaults to the newest clip. Say plainly what you did not check.`;

export async function createServer(config: ClipQaConfig, options: { roundtable?: Roundtable } = {}): Promise<McpServer> {
  // libvips keeps decoded images cached by default; cap it so a long-running server keeps a small footprint.
  sharp.cache({ memory: 32, files: 0, items: 64 });
  const runner = new NodeCommandRunner(), store = new SessionStore(config.dataDir), roundtable = options.roundtable ?? new Roundtable();
  await store.initialize();
  await store.recoverInterrupted();
  const recorder = new Recorder(store, config.ffmpegPath, runner, config.ffprobePath);
  const server = new McpServer({ name: "clipqa-mcp", version: VERSION }, { instructions: INSTRUCTIONS });
  const context: Context = { server, config, runner, store, recorder, roundtable, media: new MediaProcessor(config.ffmpegPath, config.ffprobePath, runner), memory: new Memory(path.join(config.dataDir, "learned.json")) };
  const close = server.close.bind(server);
  server.close = async () => { roundtable.shutdown(); await recorder.shutdown(); await close(); };
  server.server.onclose = () => { roundtable.shutdown(); void recorder.shutdown(); };
  registerRecording(context); registerInspection(context); registerComparison(context); registerReview(context);
  return server;
}

export async function serve(config: ClipQaConfig): Promise<void> {
  const server = await createServer(config);
  await server.connect(new StdioServerTransport());
  // Stop FFmpeg before exiting whenever the MCP client goes away, so no capture outlives this process.
  let exiting = false;
  const exit = (code: number) => {
    if (exiting) return;
    exiting = true;
    const force = setTimeout(() => process.exit(code), 8000);
    force.unref();
    server.close().catch(() => undefined).finally(() => process.exit(code));
  };
  process.stdin.once("end", () => exit(0));
  process.stdin.once("close", () => exit(0));
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"] as const) process.once(signal, () => exit(0));
}
