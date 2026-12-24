import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { Worker } from "node:worker_threads";
import type { Issue } from "../../src/scan/decide.js";
import { signatures } from "../../src/scan/catalog.js";
import type { Drawn, Job } from "./worker.js";

/** A third of the machine, at low priority, so other programs stay usable. CLIPQA_STUDY_THREADS overrides it. */
export const THREADS = Number(process.env.CLIPQA_STUDY_THREADS) || Math.max(1, Math.min(6, Math.floor(os.availableParallelism() / 3)));
try { os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* not allowed here */ }

/** Draw clips on worker threads. onDrawn runs here as results arrive, so evidence need not be kept. */
export async function drawAll(jobs: Job[], onDrawn: (d: Drawn) => void): Promise<void> {
  // One plain JavaScript bundle starts much faster than compiling TypeScript in every thread.
  const file = path.join(os.tmpdir(), `clipqa-study-${process.pid}.mjs`), size = 6;
  await build({ entryPoints: [fileURLToPath(new URL("./worker.ts", import.meta.url))], bundle: true, platform: "node", format: "esm", outfile: file, external: ["sharp"], logLevel: "error", banner: { js: `import { createRequire } from "node:module"; const require = createRequire(${JSON.stringify(import.meta.url)});` }, plugins: [{ name: "sharp", setup(b) { b.onResolve({ filter: /^sharp$/ }, () => ({ path: "sharp", namespace: "stub" })); b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: "export default undefined;" })); } }] });
  let next = 0;
  try {
    await Promise.all(Array.from({ length: Math.min(THREADS, Math.ceil(jobs.length / size)) }, () => new Promise<void>((resolve, reject) => {
      const worker = new Worker(pathToFileURL(file));
      const feed = () => { const batch = jobs.slice(next, next += size); if (batch.length) worker.postMessage(batch); else void worker.terminate().then(() => resolve()); };
      worker.on("message", (done: Drawn[]) => { try { done.forEach(onDrawn); feed(); } catch (e) { reject(e); } });
      worker.on("error", reject); feed();
    })));
  } finally { await fs.rm(file, { force: true }); }
}

/** Clip lists. Training and test seeds never overlap, and neither do their scenes. */
export function plan(set: "train" | "test", options: { step?: number; clean?: number; baselineStep?: number } = {}): Job[] {
  const offset = set === "train" ? 1_000_000 : 5_000_000, { step = 1, clean = 2000, baselineStep = 0 } = options, jobs: Job[] = [];
  for (let i = 0; i < signatures().length; i += step) jobs.push({ seed: offset + i, signature: i, baseline: baselineStep > 0 && jobs.length % baselineStep === 0 });
  for (let i = 0; i < clean; i++) jobs.push({ seed: offset + 2_000_000 + i, signature: -1, baseline: baselineStep > 0 && i % baselineStep === 0 });
  // Mix the order so every thread gets the same kind of work.
  return jobs.map((j, i) => [((i * 7919) % 104729), j] as const).sort((a, b) => a[0] - b[0]).map(([, j]) => j);
}

const touches = (issue: Issue, d: Drawn): boolean => {
  const t = d.truth!, a = issue.region, b = t.region, m = .02;
  return issue.on <= t.off + 1 && issue.off >= t.on - 1 && a.x <= b.x + b.width + m && b.x <= a.x + a.width + m && a.y <= b.y + b.height + m && b.y <= a.y + a.height + m;
};
export interface Outcome { found: boolean; named: boolean; timing: number; extra: number }
/** Found: an issue at the right time and place. Named: with the right kind. Extra: issues that match nothing real. */
export function judge(d: Drawn, issues: Issue[]): Outcome {
  if (!d.truth) return { found: false, named: false, timing: 0, extra: issues.length };
  const hits = issues.filter(i => touches(i, d));
  return { found: hits.length > 0, named: hits.some(i => i.family === signatures()[d.signature]!.family), timing: hits.length ? Math.min(...hits.map(i => Math.abs(i.on - d.truth!.on))) : 0, extra: issues.length - hits.length };
}

/** Wilson 95% interval for a share. */
export function interval(k: number, n: number): [number, number] {
  if (!n) return [0, 1];
  const z = 1.96, p = k / n, d = 1 + z * z / n, c = p + z * z / (2 * n), w = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n));
  return [(c - w) / d, (c + w) / d];
}
