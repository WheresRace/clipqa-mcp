// Decides whether an area that changed and came back is a glitch or ordinary movement: a small set of decision
// trees over measurements that do not depend on resolution. Trained by `npm run improve`.
import type { Evidence, Transient } from "./extract.js";
import { median } from "./numbers.js";

export const FEATURES = ["frames", "seconds", "share", "cells", "strength", "fill", "before", "around", "after", "busy", "during", "onset", "offset", "dY", "chroma", "dEdge", "edgeBefore", "spread", "stood", "stands", "standsLess", "compensated", "movingBefore", "movingAt", "movingAfter", "typicalMoving", "pan", "aspect", "company", "companyMass", "repeats", "travels", "border", "overUsual", "overNearby"] as const;

/** Flat tree: [feature, limit, left, right] per split; a leaf is [-1, value, 0, 0]. */
export type Tree = number[][];
export interface FamilyModel { names: string[]; trees: Tree[] }
export function classify(model: FamilyModel, x: ArrayLike<number>): string | undefined {
  const votes = new Uint16Array(model.names.length);
  for (const tree of model.trees) {
    let node = tree[0]!;
    while (node[0]! >= 0) node = tree[x[node[0]!]! <= node[1]! ? node[2]! : node[3]!]!;
    votes[node[1]!]!++;
  }
  const best = Math.max(...votes);
  return best > model.trees.length / 2 ? model.names[votes.indexOf(best)] : undefined;
}
export interface Model { families?: FamilyModel; bias: number; cut: number; trees: Tree[] }

export function score(model: Model, x: ArrayLike<number>): number {
  let sum = model.bias;
  for (const tree of model.trees) { let at = 0; for (;;) { const node = tree[at]!; if (node[0]! < 0) { sum += node[1]!; break; } at = x[node[0]!]! <= node[1]! ? node[2]! : node[3]!; } }
  return 1 / (1 + Math.exp(-sum));
}

const overlaps = (a: Transient, b: Transient) => a.x0 <= b.x1 && b.x0 <= a.x1 && a.y0 <= b.y1 && b.y0 <= a.y1;

/** One row of measurements per candidate. */
export function describe(e: Evidence): Array<{ t: Transient; x: number[] }> {
  const s = e.series, n = e.frames, total = e.cols * e.rows, mass = (t: Transient) => t.strength * Math.sqrt(t.cells);
  const starts = new Map<number, Transient[]>();
  for (const t of e.transients) { const list = starts.get(t.on); if (list) list.push(t); else starts.set(t.on, [t]); }
  const largest = new Float64Array(n); for (const t of e.transients) if (mass(t) > largest[t.on]!) largest[t.on] = mass(t);
  // "Usual" looks at about two seconds around each moment, so long clips behave like short ones.
  const near = <T>(at: number, reach: number, f: (i: number) => T): T[] => { const out: T[] = []; for (let i = Math.max(1, at - reach); i <= Math.min(n - 1, at + reach); i++) out.push(f(i)); return out; };
  const kept = new Map<string, number[]>(), once = (key: string, make: () => number[]) => { let v = kept.get(key); if (!v) kept.set(key, v = make()); return v; };
  return e.transients.map(t => {
    const [usual, typical, pan] = once(`w${t.on}`, () => [median(near(t.on, 30, i => largest[i]!)), median(near(t.on, 15, i => s.moving[i]!)), Math.hypot(median(near(t.on, 6, i => s.dx[i]!)), median(near(t.on, 6, i => s.dy[i]!))) * 320 / e.width]) as [number, number, number];
    const same = (starts.get(t.on) ?? []).filter(q => q.off === t.off && q.compensated === t.compensated);
    let repeats = 0, travels = 0, nearby = 0;
    for (let on = Math.max(0, t.on - 20); on <= Math.min(n - 1, t.on + 20); on++) for (const q of starts.get(on) ?? []) {
      if (q === t || q.compensated !== t.compensated) continue;
      const alike = q.cells <= t.cells * 2.5 && q.cells * 2.5 >= t.cells;
      if (on !== t.on && alike && Math.sign(q.dY) === Math.sign(t.dY) && overlaps(q, t)) repeats++;
      if (Math.abs(on - t.on) <= 8 && on !== t.on) nearby = Math.max(nearby, mass(q));
      const gap = Math.min(Math.abs(q.on - t.off), Math.abs(q.off - t.on));
      if (alike && gap <= 1 && !overlaps(q, t) && Math.abs(q.Y - t.Y) < 40 && Math.abs(q.U - t.U) + Math.abs(q.V - t.V) < 40 && Math.hypot(q.x0 + q.x1 - t.x0 - t.x1, q.y0 + q.y1 - t.y0 - t.y1) / 2 < .25 * e.cols) travels |= q.on >= t.off - 1 ? 1 : 2;
    }
    const w = t.x1 - t.x0 + 1, h = t.y1 - t.y0 + 1, companyMass = same.reduce((a, q) => a + mass(q), 0);
    const x = [t.off - t.on, (t.off - t.on) / e.fps, Math.log2(t.cells / total), Math.min(40, t.cells), Math.log2(1 + t.strength), t.cells / (w * h), t.before, t.around, t.after, t.busy, t.during, t.onset, t.offset, Math.abs(t.dY), Math.abs(t.dU) + Math.abs(t.dV), t.dEdge, t.edgeBefore, t.spread, t.stood, t.stands, t.stands - t.stood, t.compensated ? 1 : 0,
      s.moving[t.on - 1]!, s.moving[t.on]!, s.moving[Math.min(n - 1, t.off + 1)]!, typical, pan, Math.log2(w / h), Math.min(20, same.length), Math.log2(1 + companyMass / (1 + mass(t))), Math.min(10, repeats), travels === 3 ? 2 : travels ? 1 : 0, (t.x0 === 0 ? 1 : 0) + (t.y0 === 0 ? 1 : 0) + (t.x1 === e.cols - 1 ? 1 : 0) + (t.y1 === e.rows - 1 ? 1 : 0), Math.log2((1 + mass(t)) / (1 + usual)), Math.log2((1 + mass(t)) / (1 + nearby))];
    return { t, x: x.map(v => Math.round(v * 1000) / 1000) };
  });
}
