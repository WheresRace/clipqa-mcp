import { KERNEL } from "./kernel.js";
import { median } from "./numbers.js";

// Turns raw video frames into compact evidence. Every pixel of every frame is read here, at the video's own
// resolution; everything after this file works on the evidence and never needs the pixels again.
//
// The central idea is the "return test": when a small cell of the picture changes, the pixels it had before are
// kept, and each later frame is compared with them. A cell that changes and then goes back to exactly what it was
// is a glitch signature (flash, flicker, dropout, tear...). Ordinary motion rarely undoes itself.

export interface Transient {
  /** First wrong frame, and the first frame that is back to normal. */
  on: number; off: number;
  /** Cell bounding box, inclusive. */
  x0: number; y0: number; x1: number; y1: number;
  cells: number;
  /** Mean per-pixel distance from the picture before it. */
  strength: number;
  dY: number; dU: number; dV: number;
  /** Mean change in fine detail, and in flat (no detail) area. */
  dEdge: number; dFlat: number;
  /** Detail before, and brightness variety inside the area while wrong. */
  edgeBefore: number; spread: number;
  /** Mean colour while wrong. */
  Y: number; U: number; V: number;
  /** Activity around the area just before, during and after: high for moving things, near zero for glitches. */
  before: number; around: number; after: number;
  /** Activity inside the area while it is wrong, and how abruptly it starts and ends (1 = in one frame). */
  during: number; onset: number; offset: number;
  /** Movement in a wider neighbourhood, just before and just after. */
  busy: number;
  /** How much the area stands out from its surroundings, before and while wrong. */
  stood: number; stands: number;
  /** Seen after cancelling camera movement. */
  compensated: boolean;
}

export interface Stale { on: number; off: number; x0: number; y0: number; x1: number; y1: number; cells: number; motion: number; width: number }
export interface Speck { x: number; y: number; share: number; activity: number }
export interface Placeholder { on: number; off: number; x0: number; y0: number; x1: number; y1: number; cells: number }

export const SERIES = ["luma", "u", "v", "chroma", "edge", "flat", "dark", "bright", "contrast", "activity", "moving", "dx", "dy", "match", "mirror", "back"] as const;
export type SeriesName = typeof SERIES[number];

export interface Evidence {
  width: number; height: number; cell: number; cols: number; rows: number; fps: number; frames: number;
  transients: Transient[]; stale: Stale[]; specks: Speck[]; placeholders: Placeholder[];
  /** Whole-frame values, one per frame. */
  series: Record<SeriesName, number[]>;
}

const CHANGE = 3;

interface Kernel { memory: WebAssembly.Memory; setup(w: number, h: number, cell: number, hold: number): void; input(): number; read(): number; dots(): void; out(i: number): number; darkCount(): number; brightCount(): number }
let compiled: WebAssembly.Module | undefined;
const loadKernel = (): Kernel => new WebAssembly.Instance(compiled ??= new WebAssembly.Module(Buffer.from(KERNEL, "base64"))).exports as unknown as Kernel;
/** Longest wrong state that still counts as a glitch rather than a deliberate change. */
export const maxHold = (fps: number) => Math.max(4, Math.round(.42 * fps));
export const cellSize = (width: number) => width >= 2560 ? 32 : width >= 960 ? 16 : width >= 480 ? 8 : 4;

export class Extractor {
  readonly cell: number; readonly cols: number; readonly rows: number; readonly cells: number; readonly bytes: number;
  private n = 0;
  private readonly L: Float32Array[] = []; private readonly U: Float32Array[] = []; private readonly V: Float32Array[] = [];
  private readonly E: Float32Array[] = []; private readonly F: Float32Array[] = []; private readonly A: Float32Array[] = [];
  private readonly colProfiles: Float32Array[] = []; private readonly rowProfiles: Float32Array[] = [];
  private readonly returned = new Map<number, { cells: number[]; strength: number[] }>();
  private stuckSamples = 0;
  private readonly dark: number[] = []; private readonly bright: number[] = [];
  private readonly hold: number;
  private readonly recentMoves: Uint8Array[] = [];
  private readonly kernel = loadKernel();

  constructor(readonly width: number, readonly height: number, readonly fps: number) {
    if (width % 2 || height % 2) throw new Error("Frame size must be even.");
    this.cell = cellSize(width);
    this.cols = Math.ceil(width / this.cell); this.rows = Math.ceil(height / this.cell); this.cells = this.cols * this.rows;
    this.bytes = width * height * 3 / 2;
    this.hold = maxHold(fps);
    this.kernel.setup(width, height, this.cell, this.hold);
  }

  /** Where the next frame's bytes belong. Fill all of it, then call read(). */
  input(): Uint8Array { return new Uint8Array(this.kernel.memory.buffer, this.kernel.input(), this.bytes); }

  /** One full-range yuv420p frame. */
  push(frame: Uint8Array): void {
    if (frame.length !== this.bytes) throw new Error("Unexpected frame size.");
    this.input().set(frame); this.read();
  }

  read(): void {
    const { kernel: k, n, cells } = this, count = k.read(), memory = k.memory.buffer, copy = (i: number, length: number) => new Float32Array(memory, k.out(i), length).slice();
    this.L.push(copy(0, cells)); this.U.push(copy(1, cells)); this.V.push(copy(2, cells)); this.E.push(copy(3, cells)); this.F.push(copy(4, cells)); this.A.push(copy(5, cells));
    this.colProfiles.push(copy(6, this.width)); this.rowProfiles.push(copy(7, this.height));
    this.dark.push(k.darkCount() / (this.width * this.height)); this.bright.push(k.brightCount() / (this.width * this.height));
    const ints = new Int32Array(memory, k.out(8), count * 3), floats = new Float32Array(memory, k.out(8), count * 3);
    for (let i = 0; i < count * 3; i += 3) {
      const key = ints[i + 1]! * 65536 + n;
      let group = this.returned.get(key);
      if (!group) this.returned.set(key, group = { cells: [], strength: [] });
      group.cells.push(ints[i]!); group.strength.push(floats[i + 2]!);
    }
    this.n++;
    if (n % 4 === 0 && this.stuckSamples < 250) { k.dots(); this.stuckSamples++; }
  }

  finish(): Evidence {
    const { n, cells, cols, rows } = this;
    const series = Object.fromEntries(SERIES.map(s => [s, new Array<number>(n).fill(0)])) as unknown as Evidence["series"];
    const reach = Math.max(4, Math.round(this.width / 12)), reachY = Math.max(4, Math.round(this.height / 12));
    for (let t = 0; t < n; t++) {
      const L = this.L[t]!, U = this.U[t]!, V = this.V[t]!, E = this.E[t]!, F = this.F[t]!, A = this.A[t]!;
      let l = 0, u = 0, v = 0, ch = 0, e = 0, f = 0, a = 0, m = 0, l2 = 0;
      for (let c = 0; c < cells; c++) {
        l += L[c]!; l2 += L[c]! * L[c]!; u += U[c]!; v += V[c]!; ch += Math.abs(U[c]! - 128) + Math.abs(V[c]! - 128);
        e += E[c]!; f += F[c]!; a += A[c]!; if (A[c]! >= CHANGE) m++;
      }
      series.luma[t] = l / cells; series.u[t] = u / cells; series.v[t] = v / cells; series.chroma[t] = ch / cells; series.edge[t] = e / cells; series.flat[t] = f / cells;
      series.contrast[t] = Math.sqrt(Math.max(0, l2 / cells - (l / cells) ** 2)); series.dark[t] = this.dark[t]!; series.bright[t] = this.bright[t]!;
      series.activity[t] = a / cells; series.moving[t] = m / cells;
      if (!t) continue;
      if (m / cells > .04) {
        const h = shift(this.colProfiles[t - 1]!, this.colProfiles[t]!, reach), w = shift(this.rowProfiles[t - 1]!, this.rowProfiles[t]!, reachY);
        series.dx[t] = h.shift; series.dy[t] = w.shift; series.match[t] = h.gain + w.gain;
        const mh = mirrored(this.colProfiles[t - 1]!, this.colProfiles[t]!) > .5, mv = mirrored(this.rowProfiles[t - 1]!, this.rowProfiles[t]!) > .5;
        series.mirror[t] = (mh ? 1 : 0) + (mv ? 2 : 0);
      }
      if (t > 1) {
        // How much closer this frame is to the one two back than to the previous one: time running backwards.
        const B = this.L[t - 2]!, P = this.L[t - 1]!;
        let two = 0, one = 0;
        for (let c = 0; c < cells; c++) { two += Math.abs(L[c]! - B[c]!); one += Math.abs(L[c]! - P[c]!); }
        series.back[t] = one / cells > .02 ? 1 - two / one : 0;
      }
    }
    const transients: Transient[] = [];
    for (const [key, group] of this.returned) this.components(transients, Math.floor(key / 65536), key % 65536, group.cells, group.strength, false);
    this.compensate(series, transients);
    transients.sort((a, b) => b.cells * b.strength - a.cells * a.strength);
    for (const name of SERIES) series[name] = series[name].map(v => Math.round(v * 1000) / 1000);
    return { width: this.width, height: this.height, cell: this.cell, cols, rows, fps: this.fps, frames: n, transients: transients.slice(0, 1500), stale: this.staleAreas(series), specks: this.specks(), placeholders: this.placeholders(), series };
  }

  /** Split cells that share the same timing into connected areas and measure each one. */
  private components(out: Transient[], on: number, off: number, list: number[], strengths: number[], compensated: boolean): void {
    const { cols, rows } = this;
    const strengthOf = new Map(list.map((c, i) => [c, strengths[i]!]));
    const left = new Set(list);
    const L = this.L[on]!, U = this.U[on]!, V = this.V[on]!, E = this.E[on]!, F = this.F[on]!, L0 = this.L[on - 1]!, U0 = this.U[on - 1]!, V0 = this.V[on - 1]!, E0 = this.E[on - 1]!, F0 = this.F[on - 1]!;
    for (const seed of list) {
      if (!left.delete(seed)) continue;
      const area = [seed];
      for (let i = 0; i < area.length; i++) {
        const c = area[i]!, x = c % cols, y = (c / cols) | 0;
        for (let j = Math.max(0, y - 1); j <= Math.min(rows - 1, y + 1); j++) for (let k = Math.max(0, x - 1); k <= Math.min(cols - 1, x + 1); k++) { const q = j * cols + k; if (left.delete(q)) area.push(q); }
      }
      let x0 = cols, y0 = rows, x1 = 0, y1 = 0, s = 0, dY = 0, dU = 0, dV = 0, dE = 0, dF = 0, eb = 0, my = 0, mu = 0, mv = 0, sq = 0, start = 0, end = 0, during = 0;
      for (const c of area) {
        const x = c % cols, y = (c / cols) | 0;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        s += strengthOf.get(c)!; dY += L[c]! - L0[c]!; dU += U[c]! - U0[c]!; dV += V[c]! - V0[c]!; dE += E[c]! - E0[c]!; dF += F[c]! - F0[c]!;
        eb += E0[c]!; my += L[c]!; mu += U[c]!; mv += V[c]!; sq += L[c]! * L[c]!;
        start += this.A[on]![c]!; end += this.A[Math.min(off, this.n - 1)]![c]!; for (let t = on + 1; t < off; t++) during += this.A[t]![c]!;
      }
      const k = area.length;
      if (s < (compensated ? 24 : 10)) continue;
      out.push({ on, off, x0, y0, x1, y1, cells: k, strength: s / k, dY: dY / k, dU: dU / k, dV: dV / k, dEdge: dE / k, dFlat: dF / k, edgeBefore: eb / k, spread: Math.sqrt(Math.max(0, sq / k - (my / k) ** 2)), Y: my / k, U: mu / k, V: mv / k, during: during / k / Math.max(1, off - on - 1), onset: start / Math.max(1, s), offset: end / Math.max(1, s), ...this.surroundings(on, off, x0, y0, x1, y1, strengthOf, [my / k, mu / k, mv / k], [(my - dY) / k, (mu - dU) / k, (mv - dV) / k]), compensated });
    }
  }

  /** Which cells moved during the three frames before t. */
  private recent(t: number): Uint8Array {
    const kept = this.recentMoves[t];
    if (kept) return kept;
    const out = new Uint8Array(this.cells);
    for (let k = Math.max(1, t - 3); k < Math.min(this.n, t); k++) { const A = this.A[k]!; for (let c = 0; c < this.cells; c++) if (A[c]! >= CHANGE) out[c] = 1; }
    return this.recentMoves[t] = out;
  }

  private surroundings(on: number, off: number, x0: number, y0: number, x1: number, y1: number, own: Map<number, number>, now: number[], then: number[]) {
    const { cols, rows, n } = this, prior = this.recent(on), at = this.A[on]!, next = this.recent(Math.min(n, off + 4)), later = off + 1 < n;
    const M = [this.L[on]!, this.U[on]!, this.V[on]!], P = [this.L[on - 1]!, this.U[on - 1]!, this.V[on - 1]!], ringNow = [0, 0, 0], ringThen = [0, 0, 0];
    let before = 0, around = 0, after = 0, count = 0, ring = 0;
    for (let y = Math.max(0, y0 - 2); y <= Math.min(rows - 1, y1 + 2); y++) for (let x = Math.max(0, x0 - 2); x <= Math.min(cols - 1, x1 + 2); x++) {
      const c = y * cols + x; count++;
      if (prior[c]) before++;
      if (later && next[c]) after++;
      if (!own.has(c)) { ring++; if (at[c]! >= CHANGE) around++; for (let i = 0; i < 3; i++) { ringNow[i]! += M[i]![c]!; ringThen[i]! += P[i]![c]!; } }
    }
    // Sampled every other cell: only a rough measure is needed.
    let busy = 0, seen = 0;
    for (let y = Math.max(0, y0 - 8); y <= Math.min(rows - 1, y1 + 8); y += 2) for (let x = Math.max(0, x0 - 8); x <= Math.min(cols - 1, x1 + 8); x += 2) { const c = y * cols + x; seen++; if (prior[c] || (later && next[c])) busy++; }
    const gap = (a: number[], b: number[]) => ring ? a.reduce((s, v, i) => s + Math.abs(v - b[i]! / ring), 0) : 0;
    return { before: before / count, around: ring ? around / ring : 0, after: after / count, busy: busy / seen, stood: gap(then, ringThen), stands: gap(now, ringNow) };
  }

  /** Repeat the return test with camera movement cancelled out, on cell averages. */
  private compensate(series: Evidence["series"], out: Transient[]): void {
    const { n, cols, rows, cell, cells } = this, limit = Math.min(6, this.hold);
    const speed = Array.from({ length: n }, (_, t) => { const from = Math.max(1, t - 5), to = Math.min(n, t + 6); return [median(series.dx.slice(from, to)), median(series.dy.slice(from, to))] as const; });
    // Within one frame every cell moves by the same amount, so the interpolation weights are shared.
    const warp = (dx: number, dy: number) => {
      const mx = -dx / cell, my = -dy / cell, ix = Math.floor(mx), iy = Math.floor(my), fx = mx - ix, fy = my - iy, shift = iy * cols + ix;
      return { shift, a: (1 - fx) * (1 - fy), b: fx * (1 - fy), c: (1 - fx) * fy, d: fx * fy, x0: Math.max(0, -ix), x1: Math.min(cols, cols - ix - 1), y0: Math.max(0, -iy), y1: Math.min(rows, rows - iy - 1) };
    };
    for (let on = 1; on < n - 1; on++) {
      const [vx, vy] = speed[on]!;
      if (Math.hypot(vx, vy) < .4 || (on > 1 && series.moving[on - 1]! < .1)) continue;
      const M0 = this.L[on - 1]!, U0 = this.U[on - 1]!, V0 = this.V[on - 1]!, M = this.L[on]!, Mu = this.U[on]!, Mv = this.V[on]!;
      let wrong: number[] = []; const amount = new Float32Array(cells), w = warp(vx, vy);
      for (let y = w.y0; y < w.y1; y++) for (let x = w.x0, c = y * cols + x; x < w.x1; x++, c++) {
        const i = c + w.shift, j = i + cols;
        const d = Math.abs(M[c]! - (M0[i]! * w.a + M0[i + 1]! * w.b + M0[j]! * w.c + M0[j + 1]! * w.d)) + Math.abs(Mu[c]! - (U0[i]! * w.a + U0[i + 1]! * w.b + U0[j]! * w.c + U0[j + 1]! * w.d)) + Math.abs(Mv[c]! - (V0[i]! * w.a + V0[i + 1]! * w.b + V0[j]! * w.c + V0[j + 1]! * w.d));
        if (d > 7) { wrong.push(c); amount[c] = d; }
      }
      let sx = vx, sy = vy;
      for (let k = 1; k <= limit && on + k < n && wrong.length; k++) {
        const [kx, ky] = speed[on + k]!; sx += kx; sy += ky;
        const N = this.L[on + k]!, Nu = this.U[on + k]!, Nv = this.V[on + k]!, list: number[] = [], strengths: number[] = [], rest: number[] = [], w = warp(sx, sy);
        for (const c of wrong) {
          const x = c % cols, y = (c / cols) | 0;
          if (x < w.x0 || x >= w.x1 || y < w.y0 || y >= w.y1) continue;
          const i = c + w.shift, j = i + cols;
          const d = Math.abs(N[c]! - (M0[i]! * w.a + M0[i + 1]! * w.b + M0[j]! * w.c + M0[j + 1]! * w.d)) + Math.abs(Nu[c]! - (U0[i]! * w.a + U0[i + 1]! * w.b + U0[j]! * w.c + U0[j + 1]! * w.d)) + Math.abs(Nv[c]! - (V0[i]! * w.a + V0[i + 1]! * w.b + V0[j]! * w.c + V0[j + 1]! * w.d));
          if (d < amount[c]! * .4) { list.push(c); strengths.push(amount[c]!); } else rest.push(c);
        }
        if (list.length) this.components(out, on, on + k, list, strengths, true);
        wrong = rest;
      }
    }
  }

  /** Areas that stop updating while they and everything around them should be moving: tears, stuck regions. */
  private staleAreas(series: Evidence["series"]): Stale[] {
    const { n, cols, rows, cells, hold } = this, out: Stale[] = [];
    const run = new Int16Array(cells), last = new Float32Array(cells), closed = new Map<number, number[]>();
    for (let t = 1; t < n; t++) {
      const A = this.A[t]!, E = this.E[t]!, moving = series.moving[t]!;
      for (let c = 0; c < cells; c++) {
        const quiet = A[c]! < .7 && E[c]! > 1;
        if (quiet && moving > .12 && (run[c]! > 0 || last[c]! >= 2.5)) run[c]!++;
        else {
          const k = run[c]!;
          if (k > 0 && k <= hold && A[c]! >= 2.5) { const key = (t - k) * 65536 + t, list = closed.get(key); if (list) list.push(c); else closed.set(key, [c]); }
          run[c] = 0;
        }
        last[c] = A[c]!;
      }
    }
    for (const [key, list] of closed) {
      if (list.length < Math.max(4, cells * .004)) continue;
      const on = Math.floor(key / 65536), off = key % 65536;
      let x0 = cols, y0 = rows, x1 = 0, y1 = 0;
      for (const c of list) { const x = c % cols, y = (c / cols) | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
      let motion = 0; for (let t = on; t < off; t++) motion += series.moving[t]!;
      out.push({ on, off, x0, y0, x1, y1, cells: list.length, motion: motion / (off - on), width: (x1 - x0 + 1) / cols });
    }
    return out.sort((a, b) => b.cells - a.cells).slice(0, 200);
  }

  private specks(): Speck[] {
    const samples = this.stuckSamples, out: Speck[] = [], stuck = new Uint8Array(this.kernel.memory.buffer, this.kernel.out(9), this.width * this.height);
    if (samples < 4) return out;
    for (let p = 0; p < stuck.length && out.length < 200; p++) {
      if (stuck[p]! < samples * .7) continue;
      const x = p % this.width, y = (p / this.width) | 0;
      if (out.some(s => Math.abs(s.x - x) <= 3 && Math.abs(s.y - y) <= 3)) continue;
      const c = ((y / this.cell) | 0) * this.cols + ((x / this.cell) | 0);
      let moving = 0; for (const A of this.A) if (A[c]! >= CHANGE) moving++;
      out.push({ x, y, share: stuck[p]! / samples, activity: moving / this.n });
    }
    return out;
  }

  /** The pure magenta that engines draw when a texture or shader is missing. */
  private placeholders(): Placeholder[] {
    const { n, cols, rows, cells } = this, out: Placeholder[] = [];
    let open: Placeholder | undefined;
    for (let t = 0; t < n; t++) {
      const L = this.L[t]!, U = this.U[t]!, V = this.V[t]!;
      let count = 0, x0 = cols, y0 = rows, x1 = 0, y1 = 0;
      for (let c = 0; c < cells; c++) if (V[c]! >= 215 && U[c]! >= 190 && L[c]! - .344 * (U[c]! - 128) - .714 * (V[c]! - 128) < 45) { count++; const x = c % cols, y = (c / cols) | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
      if (!count) { open = undefined; continue; }
      if (!open) out.push(open = { on: t, off: t + 1, x0, y0, x1, y1, cells: count });
      else { open.off = t + 1; open.x0 = Math.min(open.x0, x0); open.y0 = Math.min(open.y0, y0); open.x1 = Math.max(open.x1, x1); open.y1 = Math.max(open.y1, y1); open.cells = Math.max(open.cells, count); }
    }
    return out;
  }
}

/** Displacement that best explains b as a shifted copy of a, with sub-pixel refinement. */
export function shift(a: Float32Array, b: Float32Array, reach: number): { shift: number; gain: number } {
  const n = a.length;
  const cost = (s: number) => {
    const from = Math.max(0, s), to = Math.min(n, n + s), k = to - from;
    let ma = 0, mb = 0; for (let i = from; i < to; i++) { ma += a[i - s]!; mb += b[i]!; }
    const offset = (mb - ma) / k;
    let sum = 0; for (let i = from; i < to; i++) { const d = b[i]! - a[i - s]! - offset; sum += d < 0 ? -d : d; }
    return sum / k;
  };
  const zero = cost(0);
  if (zero < .05) return { shift: 0, gain: 0 };
  let best = 0, low = zero;
  const coarse = Math.max(1, n >> 9);
  for (let s = -reach; s <= reach; s += coarse) { const v = cost(s); if (v < low) { low = v; best = s; } }
  if (coarse > 1) for (let s = best - coarse + 1, end = best + coarse; s < end; s++) { const v = cost(s); if (v < low) { low = v; best = s; } }
  const gain = 1 - low / zero;
  if (best !== 0 && gain < .15) return { shift: 0, gain: 0 };
  const l = cost(best - 1), r = cost(best + 1), curve = l + r - 2 * low;
  return { shift: best + (curve > 1e-6 ? Math.max(-.5, Math.min(.5, (l - r) / (2 * curve))) : 0), gain };
}

/** 0-1: how much better b matches a reversed than as it was. */
function mirrored(a: Float32Array, b: Float32Array): number {
  let same = 0, flipped = 0;
  for (let i = 0, n = a.length; i < n; i++) { same += Math.abs(b[i]! - a[i]!); flipped += Math.abs(b[i]! - a[n - 1 - i]!); }
  return same / a.length > 1 ? 1 - flipped / same : 0;
}
