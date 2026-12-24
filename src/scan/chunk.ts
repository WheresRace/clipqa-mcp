// Reads one stretch of video and returns its evidence. Runs in a worker thread so the server stays responsive.
import { spawn } from "node:child_process";
import { parentPort, workerData } from "node:worker_threads";
import { Extractor, type Evidence } from "./extract.js";

export interface Chunk { ffmpeg: string; video: string; start: number; seconds: number; fps: number; width: number; height: number; filter: string }

export function readChunk(c: Chunk): Promise<Evidence> {
  return new Promise((resolve, reject) => {
    const e = new Extractor(c.width, c.height, c.fps);
    // -threads 2: several chunks are read at once, so one decoder must not take the whole machine.
    const child = spawn(c.ffmpeg, ["-hide_banner", "-loglevel", "error", "-threads", "2", "-ss", c.start.toFixed(4), "-protocol_whitelist", "file,pipe", "-i", c.video, "-t", c.seconds.toFixed(4), "-an", "-sn",
      "-vf", `${c.filter}fps=${c.fps},scale=${c.width}:${c.height}:out_range=full,format=yuv420p`, "-f", "rawvideo", "pipe:1"], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let into = e.input(), filled = 0, frames = 0, problem = "";
    const timer = setTimeout(() => { child.kill(); reject(new Error("Reading the video took too long. Scan a shorter range.")); }, 240_000);
    child.stderr.on("data", (d: Buffer) => { problem = (problem + String(d)).slice(-800); });
    child.stdout.on("data", (data: Buffer) => {
      for (let at = 0; at < data.length;) {
        const take = Math.min(e.bytes - filled, data.length - at);
        into.set(data.subarray(at, at + take), filled); at += take; filled += take;
        if (filled === e.bytes) { e.read(); into = e.input(); filled = 0; frames++; }
      }
    });
    child.once("error", error => { clearTimeout(timer); reject(error); });
    child.once("close", code => { clearTimeout(timer); if (code || !frames) reject(new Error(`Could not read the video: ${problem.trim() || "no frames"}`)); else resolve(e.finish()); });
  });
}

if (parentPort && (workerData as { clipqaChunk?: Chunk } | null)?.clipqaChunk) {
  const port = parentPort;
  readChunk((workerData as { clipqaChunk: Chunk }).clipqaChunk).then(evidence => port.postMessage({ evidence }), (error: unknown) => port.postMessage({ error: error instanceof Error ? error.message : String(error) }));
}
