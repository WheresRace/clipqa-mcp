// Scans a clip: reads it in overlapping chunks on worker threads, decides, then looks back over its own results
// until a full pass finds nothing new.
import { existsSync } from "node:fs";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import type { Region } from "../types.js";
import { cropFilter } from "../media.js";
import { signatureCount } from "./catalog.js";
import { readChunk, type Chunk } from "./chunk.js";
import { additionalIssues, sensitiveIssues, decide, type ScoreCache, type Hint, type Issue } from "./decide.js";
import type { Evidence } from "./extract.js";
import { strongestIn, type Memory } from "./memory.js";

/** Longest stretch read in one call. Longer clips are scanned in several calls. */
export const MAX_SCAN_SECONDS = 180;
const OVERLAP = 1.2, CHUNK_FRAMES = 300;

export interface ScanInput { ffmpeg: string; video: string; start: number; end: number; fps: number; width: number; height: number; crop?: Region }
export interface FoundIssue extends Omit<Issue, "on" | "off"> { id: number; startSeconds: number; endSeconds: number; frame: number }
export interface ScanResult {
  issues: FoundIssue[]; ignored: number;
  coverage: { startSeconds: number; endSeconds: number; frames: number; width: number; height: number; fps: number; pixelsRead: number; signatures: number; passes: number; foundPerPass: number[]; tookSeconds: number };
  blindSpots: string[];
}
interface Piece { evidence: Evidence; first: number; from: number; to: number }

const inWorker = (chunk: Chunk): Promise<Evidence> => {
  const file = new URL("./chunk.js", import.meta.url);
  // Only the built package has the .js file; from source the chunk is read on this thread.
  if (!existsSync(fileURLToPath(file))) return readChunk(chunk);
  return new Promise((resolve, reject) => {
    const worker = new Worker(file, { workerData: { clipqaChunk: chunk } });
    worker.once("message", (m: { evidence?: Evidence; error?: string }) => { if (m.evidence) resolve(m.evidence); else reject(new Error(m.error ?? "Scan failed.")); void worker.terminate(); });
    worker.once("error", reject);
    worker.once("exit", () => reject(new Error("The scan worker stopped early.")));
  });
};

/** Threads to use: about a third of the machine, and fewer when memory is short. */
export function threads(width: number, height: number): number {
  const wanted = Number(process.env.CLIPQA_THREADS) || Math.min(6, Math.max(1, Math.floor(os.availableParallelism() / 3)));
  const each = 150e6 + width * height * 12;
  return Math.max(1, Math.min(wanted, Math.floor(os.freemem() * .5 / each)));
}

async function read(input: ScanInput): Promise<Piece[]> {
  const { start, end, fps, width, height } = input, total = Math.max(1, Math.round((end - start) * fps)), pad = Math.ceil(OVERLAP * fps), pieces: Array<Omit<Piece, "evidence">> = [];
  for (let from = 0; from < total; from += CHUNK_FRAMES) {
    // A short tail joins the chunk before it.
    const to = total - from < CHUNK_FRAMES * 1.4 ? total : from + CHUNK_FRAMES;
    pieces.push({ first: Math.max(0, from - pad), from, to }); if (to === total) break;
  }
  const out: Piece[] = []; let next = 0;
  await Promise.all(Array.from({ length: Math.min(threads(width, height), pieces.length) }, async () => {
    for (let i = next++; i < pieces.length; i = next++) {
      const p = pieces[i]!, last = Math.min(total, p.to + pad);
      out[i] = { ...p, evidence: await inWorker({ ffmpeg: input.ffmpeg, video: input.video, start: start + p.first / fps, seconds: (last - p.first) / fps, fps, width, height, filter: cropFilter(input.crop) }) };
    }
  }));
  return out;
}

// The last few clips stay in memory, so judging an issue and scanning again does not read the video twice.
const recent = new Map<string, Promise<Piece[]>>();
function pieces(input: ScanInput, version: string): Promise<Piece[]> {
  const key = JSON.stringify([input.video, version, input.start, input.end, input.fps, input.crop]);
  let hit = recent.get(key);
  if (!hit) { hit = read(input); recent.set(key, hit); hit.catch(() => recent.delete(key)); while (recent.size > 2) recent.delete(recent.keys().next().value!); }
  return hit;
}

const share = (a: Region, b: Region) => {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x), h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w <= 0 || h <= 0 ? 0 : w * h / Math.min(a.width * a.height, b.width * b.height);
};
const joined = (a: Region, b: Region): Region => { const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y); return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y }; };

/** Issues are reported in whole-frame coordinates, also when only part of the picture was scanned. */
const inFrame = (r: Region, crop?: Region): Region => crop ? { x: crop.x + r.x * crop.width, y: crop.y + r.y * crop.height, width: r.width * crop.width, height: r.height * crop.height } : r;

export async function scan(input: ScanInput, options: { version: string; highSensitivity?: boolean; memory?: Memory; app?: string } = { version: "" }): Promise<ScanResult> {
  const began = performance.now(), parts = await pieces(input, options.version), { fps, start } = input;
  const learned = options.memory && options.app !== undefined ? options.memory.sensitivity(options.app) : undefined;
  const taught = learned && ((region: Region, count: number, strength: number) => learned(inFrame(region, input.crop), count, strength));
  // Hints change between passes, the measured features and tree votes do not.
  // Bound the extra working set on long, busy recordings.
  const scores: ScoreCache | undefined = parts.reduce((n, p) => n + p.evidence.transients.length, 0) <= 50_000 ? new WeakMap() : undefined;
  let found: Issue[] = [], passes = 0; const foundPerPass: number[] = [];
  // Look back: every problem found anywhere in the clip becomes a hint for a closer second look everywhere else.
  for (let hints: Hint[] = []; passes < 12;) {
    const now = parts.flatMap(p => decide(p.evidence, { hints, ...(scores ? { scores } : {}), ...(taught ? { taught } : {}) }).issues
      .map(i => ({ ...i, on: i.on + p.first, off: i.off + p.first }))
      .filter(i => i.on >= p.from && i.on < p.to || (i.on <= p.first && i.off > p.from && p.from > 0)));
    passes++; foundPerPass.push(Math.max(0, now.length - found.length));
    const grew = now.length > found.length; found = passes === 1 || grew ? now : found;
    if (!grew) break;
    hints = found.filter(i => i.region.width * i.region.height < .6).map(i => ({ region: i.region, strength: i.measured.strength, frames: i.measured.frames }));
  }
  if (options.highSensitivity) {
    const other = parts.flatMap(p => sensitiveIssues(p.evidence)
      .map(i => ({ ...i, on: i.on + p.first, off: i.off + p.first }))
      .filter(i => i.on >= p.from && i.on < p.to));
    found.push(...additionalIssues(found, other));
  }
  found.sort((a, b) => a.on - b.on);
  // The same problem on both sides of a chunk border is one problem.
  const merged: Issue[] = [];
  for (const i of found) {
    const same = merged.find(m => m.secondary === i.secondary && m.family === i.family && i.on <= m.off + 2 && share(m.region, i.region) > .5);
    if (!same) { merged.push({ ...i }); continue; }
    same.off = Math.max(same.off, i.off); same.region = joined(same.region, i.region); same.occurrences = Math.max(same.occurrences, i.occurrences); same.confidence = Math.max(same.confidence, i.confidence); same.measured = { ...same.measured, frames: same.off - same.on };
  }
  for (const i of merged) i.region = inFrame(i.region, input.crop);
  const visible = options.memory && options.app !== undefined ? merged.filter(i => !options.memory!.ignores(options.app!, i, fps)) : merged;
  const frames = Math.max(...parts.map(p => p.first + p.evidence.frames)), rank = { blocker: 0, major: 1, minor: 2 };
  const issues = visible.sort((a, b) => Number(!!a.secondary) - Number(!!b.secondary) || rank[a.severity] - rank[b.severity] || b.confidence - a.confidence).map(({ on, off, ...i }, k): FoundIssue => ({ id: k + 1, frame: on, startSeconds: Number((start + on / fps).toFixed(3)), endSeconds: Number((start + off / fps).toFixed(3)), ...i }));
  return {
    issues, ignored: merged.length - visible.length,
    coverage: { startSeconds: start, endSeconds: Number((start + frames / fps).toFixed(3)), frames, width: input.width, height: input.height, fps, pixelsRead: frames * input.width * input.height, signatures: signatureCount(), passes, foundPerPass, tookSeconds: Number(((performance.now() - began) / 1000).toFixed(2)) },
    blindSpots: blind(parts, fps),
  };
}

function blind(parts: Piece[], fps: number): string[] {
  const out: string[] = [], frames = parts.reduce((n, p) => n + p.evidence.frames, 0);
  const moving = parts.reduce((n, p) => n + p.evidence.series.moving.filter(v => v > .5).length, 0) / frames, dark = parts.reduce((n, p) => n + p.evidence.series.dark.filter(v => v > .98).length, 0) / frames, still = parts.reduce((n, p) => n + p.evidence.series.activity.filter(v => v < .01).length, 0) / frames;
  if (fps < 50) out.push(`Recorded at ${fps} FPS: anything shorter than ${Math.round(1000 / fps)} ms can fall between frames. Record at 60 FPS to see it.`);
  if (moving > .4) out.push(`Most of the picture moves in ${Math.round(moving * 100)}% of frames. Faint, small glitches are harder to see there; repeat the action with a still camera.`);
  if (dark > .5) out.push("Most frames are almost black. Check that the window was visible and may be captured.");
  if (still > .97) out.push("Almost nothing moves in this clip. If the app should have been doing something, the recording may be frozen or show the wrong window.");
  out.push("Only changes over time are measured. Things that are wrong the whole time (bad proportions, misspelled text, wrong art) need your eyes: use view_clip.");
  return out;
}

/** The strongest change measured in a place and time, reported or not. Used to teach ClipQA about something it missed. */
export async function measureAt(input: ScanInput, version: string, from: number, to: number, region: Region) {
  let best: ReturnType<typeof strongestIn>;
  for (const p of await pieces(input, version)) { const s = strongestIn(p.evidence, Math.round((from - input.start) * input.fps) - p.first, Math.round((to - input.start) * input.fps) - p.first, region); if (s && (!best || s.margin > best.margin)) best = s; }
  return best;
}
