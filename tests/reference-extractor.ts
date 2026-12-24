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

const CHANGE = 3, CHROMA = 4, SPIKE = 24, STUCK = 40;
/** Longest wrong state that still counts as a glitch rather than a deliberate change. */
export const maxHold = (fps: number) => Math.max(4, Math.round(.42 * fps));
export const cellSize = (width: number) => width >= 2560 ? 32 : width >= 960 ? 16 : width >= 480 ? 8 : 4;

const mid = (values: number[]) => { const s = [...values].sort((a, b) => a - b); return s[s.length >> 1] ?? 0; };

export class Extractor {
  readonly cell: number; readonly cols: number; readonly rows: number; readonly cells: number; readonly bytes: number;
  private n = 0;
  private previous: Uint8Array | undefined;
  private readonly ref: Uint8Array;
  private readonly refU: Float32Array; private readonly refV: Float32Array;
  private readonly onset: Int32Array; private readonly peak: Float32Array;
  private readonly L: Float32Array[] = []; private readonly U: Float32Array[] = []; private readonly V: Float32Array[] = [];
  private readonly E: Float32Array[] = []; private readonly F: Float32Array[] = []; private readonly A: Float32Array[] = [];
  private readonly colProfiles: Float32Array[] = []; private readonly rowProfiles: Float32Array[] = [];
  private readonly returned = new Map<number, { cells: number[]; strength: number[] }>();
  private readonly stuck: Uint8Array; private stuckSamples = 0;
  private readonly dark: number[] = []; private readonly bright: number[] = [];
  private readonly hold: number;
  private readonly recentMoves: Uint8Array[] = [];

  constructor(readonly width: number, readonly height: number, readonly fps: number) {
    if (width % 2 || height % 2) throw new Error("Frame size must be even.");
    this.cell = cellSize(width);
    this.cols = Math.ceil(width / this.cell); this.rows = Math.ceil(height / this.cell); this.cells = this.cols * this.rows;
    this.bytes = width * height * 3 / 2;
    this.ref = new Uint8Array(width * height); this.stuck = new Uint8Array(width * height);
    this.refU = new Float32Array(this.cells); this.refV = new Float32Array(this.cells);
    this.onset = new Int32Array(this.cells).fill(-1); this.peak = new Float32Array(this.cells);
    this.hold = maxHold(fps);
  }

  /** One full-range yuv420p frame. The buffer is kept until the next call, so pass a new one each time. */
  push(frame: Uint8Array): void {
    if (frame.length !== this.bytes) throw new Error("Unexpected frame size.");
    const { width, height, cell, cols, rows, cells, ref, n } = this;
    const prev = this.previous ?? frame;
    const L = new Float32Array(cells), U = new Float32Array(cells), V = new Float32Array(cells), E = new Float32Array(cells), F = new Float32Array(cells), A = new Float32Array(cells);
    const colP = new Float32Array(width), rowP = new Float32Array(height);
    let dark = 0, bright = 0;
    const halfW = width >> 1, halfH = height >> 1, uAt = width * height, vAt = uAt + halfW * halfH, half = cell >> 1;
    for (let cy = 0, c = 0; cy < rows; cy++) {
      const yStart = cy * cell, yEnd = Math.min(height, yStart + cell), hEnd = Math.min(halfH, (cy + 1) * half);
      for (let cx = 0; cx < cols; cx++, c++) {
        const x0 = cx * cell, xEnd = Math.min(width, x0 + cell);
        let sum = 0, sad = 0, edge = 0, flat = 0, spikes = 0;
        for (let y = yStart; y < yEnd; y++) {
          const row = y * width, end = row + xEnd;
          let left = frame[row + (x0 ? x0 - 1 : 0)]!, line = 0;
          for (let p = row + x0, x = x0; p < end; p++, x++) {
            const v = frame[p]!;
            let d = v - prev[p]!; if (d < 0) d = -d;
            sad += d; if (d > SPIKE) spikes++;
            let e = v - left; if (e < 0) e = -e;
            edge += e; if (e < 2) flat++;
            if (v < 6) dark++; else if (v > 249) bright++;
            left = v; line += v; colP[x]! += v;
          }
          sum += line; rowP[y]! += line;
        }
        const count = (xEnd - x0) * (yEnd - yStart);
        let u = 0, w = 0, k = 0;
        const hx = cx * half, hxEnd = Math.min(halfW, hx + half);
        for (let y = cy * half; y < hEnd; y++) for (let q = y * halfW + hx, qEnd = y * halfW + hxEnd; q < qEnd; q++) { u += frame[uAt + q]!; w += frame[vAt + q]!; k++; }
        u /= k; w /= k; sad /= count;
        L[c] = sum / count; U[c] = u; V[c] = w; E[c] = edge / count; F[c] = flat / count;
        const pu = n ? this.U[n - 1]![c]! : u, pv = n ? this.V[n - 1]![c]! : w;
        const chroma = Math.abs(u - pu) + Math.abs(w - pv);
        A[c] = sad + chroma;
        const since = this.onset[c]!;
        if (since < 0) {
          if (n && (sad >= CHANGE || chroma >= CHROMA || spikes >= Math.max(2, count * .02))) {
            for (let y = yStart; y < yEnd; y++) for (let p = y * width + x0, end = y * width + xEnd; p < end; p++) ref[p] = prev[p]!;
            this.refU[c] = pu; this.refV[c] = pv; this.onset[c] = n; this.peak[c] = sad + chroma;
          }
        } else {
          let s = 0;
          for (let y = yStart; y < yEnd; y++) for (let p = y * width + x0, end = y * width + xEnd; p < end; p++) { const d = frame[p]! - ref[p]!; s += d < 0 ? -d : d; }
          const distance = s / count + Math.abs(u - this.refU[c]!) + Math.abs(w - this.refV[c]!), peak = this.peak[c]!;
          if (distance <= Math.max(Math.min(1.2, peak * .5), peak * .22)) {
            const key = since * 65536 + n;
            let group = this.returned.get(key);
            if (!group) this.returned.set(key, group = { cells: [], strength: [] });
            group.cells.push(c); group.strength.push(peak);
            this.onset[c] = -1;
          } else {
            if (distance > peak) this.peak[c] = distance;
            if (n - since >= this.hold) this.onset[c] = -1;
          }
        }
      }
    }
    for (let x = 0; x < width; x++) colP[x]! /= height;
    for (let y = 0; y < height; y++) rowP[y]! /= width;
    this.L.push(L); this.U.push(U); this.V.push(V); this.E.push(E); this.F.push(F); this.A.push(A);
    this.colProfiles.push(colP); this.rowProfiles.push(rowP);
    this.dark.push(dark / (width * height)); this.bright.push(bright / (width * height));
    if (n % 4 === 0 && this.stuckSamples < 250) this.sampleStuck(frame);
    this.previous = frame; this.n++;
  }

  /** Isolated one- or two-pixel dots. Only those that stay put while the picture moves are reported. */
  private sampleStuck(f: Uint8Array): void {
    const { width: w, height: h, stuck } = this;
    this.stuckSamples++;
    for (let y = 2; y < h - 2; y++) for (let x = 2, p = y * w + 2; x < w - 2; x++, p++) {
      const v = f[p]!, a = v - f[p - 2]!;
      if (a > -STUCK && a < STUCK) continue;
      const b = v - f[p + 2]!, c = v - f[p - 2 * w]!, d = v - f[p + 2 * w]!;
      if (a > 0 ? b > STUCK && c > STUCK && d > STUCK : b < -STUCK && c < -STUCK && d < -STUCK) stuck[p]!++;
    }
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
      let x0 = cols, y0 = rows, x1 = 0, y1 = 0, s = 0, dY = 0, dU = 0, dV = 0, dE = 0, dF = 0, eb = 0, my = 0, mu = 0, mv = 0, sq = 0;
      for (const c of area) {
        const x = c % cols, y = (c / cols) | 0;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        s += strengthOf.get(c)!; dY += L[c]! - L0[c]!; dU += U[c]! - U0[c]!; dV += V[c]! - V0[c]!; dE += E[c]! - E0[c]!; dF += F[c]! - F0[c]!;
        eb += E0[c]!; my += L[c]!; mu += U[c]!; mv += V[c]!; sq += L[c]! * L[c]!;
      }
      const k = area.length;
      if (s < (compensated ? 24 : 10)) continue;
      out.push({ on, off, x0, y0, x1, y1, cells: k, strength: s / k, dY: dY / k, dU: dU / k, dV: dV / k, dEdge: dE / k, dFlat: dF / k, edgeBefore: eb / k, spread: Math.sqrt(Math.max(0, sq / k - (my / k) ** 2)), Y: my / k, U: mu / k, V: mv / k, ...this.surroundings(on, off, x0, y0, x1, y1, strengthOf, [my / k, mu / k, mv / k], [(my - dY) / k, (mu - dU) / k, (mv - dV) / k]), compensated });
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
    const gap = (a: number[], b: number[]) => ring ? a.reduce((s, v, i) => s + Math.abs(v - b[i]! / ring), 0) : 0;
    return { before: before / count, around: ring ? around / ring : 0, after: after / count, stood: gap(then, ringThen), stands: gap(now, ringNow) };
  }

  /** Repeat the return test with camera movement cancelled out, on cell averages. */
  private compensate(series: Evidence["series"], out: Transient[]): void {
    const { n, cols, rows, cell, cells } = this, limit = Math.min(6, this.hold);
    const speed = Array.from({ length: n }, (_, t) => { const from = Math.max(1, t - 5), to = Math.min(n, t + 6); return [mid(series.dx.slice(from, to)), mid(series.dy.slice(from, to))] as const; });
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
    const samples = this.stuckSamples, out: Speck[] = [];
    if (samples < 4) return out;
    for (let p = 0; p < this.stuck.length && out.length < 200; p++) {
      if (this.stuck[p]! < samples * .7) continue;
      const x = p % this.width, y = (p / this.width) | 0;
      if (out.some(s => Math.abs(s.x - x) <= 3 && Math.abs(s.y - y) <= 3)) continue;
      const c = ((y / this.cell) | 0) * this.cols + ((x / this.cell) | 0);
      let moving = 0; for (const A of this.A) if (A[c]! >= CHANGE) moving++;
      out.push({ x, y, share: this.stuck[p]! / samples, activity: moving / this.n });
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
