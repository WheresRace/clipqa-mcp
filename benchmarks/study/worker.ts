// Draws clips and extracts evidence in a worker thread. One job is a list of clip ids.
import { parentPort } from "node:worker_threads";
import { signatures } from "../../src/scan/catalog.js";
import { Extractor, type Evidence } from "../../src/scan/extract.js";
import { difference } from "../../src/visual.js";
import { summarize } from "../../src/metrics.js";
import { describe } from "../../src/scan/model.js";
import type { Region } from "../../src/types.js";
import { drawClip, H, toYuv, W, type Clip } from "./scenes.js";

/** One training clip in five is never learned from, only used to check each round. */
export const isHeld = (seed: number) => seed % 5 === 0;

export interface Job { seed: number; signature: number; baseline: boolean; /** Return compact training rows; full evidence only for held-back clips. */ rows?: boolean }
export interface Drawn {
  seed: number; signature: number; fps: number; context: string; background: string; ordinary: string[]; evidence: Evidence;
  truth?: { on: number; off: number; region: Region; change: number };
  /** Frame numbers v0.4 would have flagged. */
  old?: number[]; milliseconds: number;
  /** Training rows, FEATURES.length numbers each, and 1 for each row that is the injected oddity. */
  rows?: Float32Array; labels?: Uint8Array;
}

export const run = (job: Job): Drawn => examine(job, drawClip(job.seed, job.signature >= 0 ? signatures()[job.signature] : undefined));
/** Everything the scanner measures in one clip. */
export function examine(job: Job, clip: Clip): Drawn {
  const extractor = new Extractor(W, H, clip.fps);
  let old: number[] | undefined;
  if (job.baseline) {
    const s = { fps: clip.fps, start: 0, scores: [0], means: [0], luma: [] as number[], sharp: [0], crushed: [0], blown: [0], rgb: [] as Array<[number, number, number]> };
    clip.frames.forEach((f, i) => {
      let l = 0; for (let p = 0; p < f.length; p += 3) l += .2126 * f[p]! + .7152 * f[p + 1]! + .0722 * f[p + 2]!;
      s.luma.push(l / (W * H)); s.rgb.push([0, 0, 0]);
      if (i) { const d = difference(clip.frames[i - 1]!, f, W, H); s.scores.push(Math.max(d.peakTileDifference, 1 - d.ssim)); s.means.push(d.meanDifference); }
    });
    const m = summarize(s, [], clip.fps), report = analyze(s, clip.fps);
    old = [...m.flashes.map(f => Math.round(f.timestamp * clip.fps)), ...s.luma.flatMap((l, i) => l < 3 ? [i] : []), ...report];
    if (m.flickerPerSecond > 1.5) for (let i = 2; i < s.luma.length; i++) if (Math.abs(s.luma[i]! - s.luma[i - 1]!) > 3 && Math.abs(s.luma[i - 1]! - s.luma[i - 2]!) > 3) old.push(i);
  }
  const frames = clip.frames.map(f => toYuv(f)), started = performance.now();
  for (const f of frames) extractor.push(f);
  const evidence = extractor.finish();
  let rows: Float32Array | undefined, labels: Uint8Array | undefined;
  if (job.rows) {
    ({ rows, labels } = trainingRows(evidence, clip.truth));
    if (!isHeld(job.seed)) evidence.transients = [];
  }
  return { ...(rows && labels ? { rows, labels } : {}), seed: job.seed, signature: job.signature, fps: clip.fps, context: clip.context, background: clip.background, ordinary: clip.ordinary, evidence, milliseconds: performance.now() - started, ...(clip.truth ? { truth: { on: clip.truth.on, off: clip.truth.off, region: clip.truth.region, change: clip.truth.change } } : {}), ...(old ? { old } : {}) };
}
import { analyzeMotion } from "../../src/visual.js";
const analyze = (s: { fps: number; start: number; scores: number[]; means: number[] }, fps: number) => { const m = analyzeMotion(s, fps); return [...m.pops.map(p => Math.round(p.timestamp * fps)), ...m.hitches.flatMap(h => { const a = Math.round(h.start * fps), out = []; for (let i = a; i <= Math.round(h.end * fps); i++) out.push(i); return out; })]; };

parentPort?.on("message", (jobs: Job[]) => parentPort!.postMessage(jobs.map(run)));

export function trainingRows(evidence: Evidence, v: Drawn["truth"]) {
  const m = .02, picked = describe(evidence).slice(0, 120).flatMap(({ t, x }) => {
    if (!v) return [{ x, y: 0 }];
    if (t.on >= v.on - 1 && t.off <= v.off + 1) {
      const near = t.x0 / evidence.cols <= v.region.x + v.region.width + m && (t.x1 + 1) / evidence.cols >= v.region.x - m && t.y0 / evidence.rows <= v.region.y + v.region.height + m && (t.y1 + 1) / evidence.rows >= v.region.y - m;
      return near ? [{ x, y: 1 }] : [];
    }
    return t.on > v.off + 2 || t.off < v.on - 2 ? [{ x, y: 0 }] : [];
  });
  const rows = Float32Array.from(picked.flatMap(r => r.x)); const labels = Uint8Array.from(picked.map(r => r.y));
  return { rows, labels };
}
