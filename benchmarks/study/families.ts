import { random } from "./scenes.js";
import { FEATURES, type FamilyModel, type Tree } from "../../src/scan/model.js";

// A clip contributes one vote to training even if the transient fragmented into many cells.
export interface Example { x: Float32Array; family: string }
export function fitFamilies(examples: Example[]): FamilyModel {
  const names = [...new Set(examples.map(r => r.family))].sort();
  const data = examples.map(r => ({ x: r.x, y: names.indexOf(r.family) }));
  const rng = random(1701);
  const trees = Array.from({ length: 41 }, () => {
    const tree: Tree = [];
    function split(rows: typeof data, depth: number): number {
      const counts = new Array<number>(names.length).fill(0);
      for (const r of rows) counts[r.y]!++;
      const largest = Math.max(...counts);
      const at = tree.push([-1, counts.indexOf(largest)]) - 1;
      if (depth >= 9 || rows.length < 5 || largest === rows.length) return at;
      let best = 0, feature = -1, limit = 0;
      for (let i = 0; i < 9; i++) {
        const f = Math.floor(rng() * FEATURES.length);
        const sorted = [...rows].sort((a, b) => a.x[f]! - b.x[f]!);
        const left = counts.map(() => 0), right = [...counts];
        let a = 0, b = counts.reduce((sum, n) => sum + n * n, 0);
        for (let j = 1; j < rows.length; j++) {
          const prev = sorted[j - 1]!, y = prev.y;
          a += 2 * left[y]! + 1;
          b -= 2 * right[y]! - 1;
          left[y]!++; right[y]!--;
          if (j < 2 || rows.length - j < 2 || prev.x[f] === sorted[j]!.x[f]) continue;
          const quality = a / j + b / (rows.length - j);
          if (quality > best) {
            best = quality; feature = f;
            limit = (prev.x[f]! + sorted[j]!.x[f]!) / 2;
          }
        }
      }
      if (feature >= 0) {
        const lo = split(rows.filter(r => r.x[feature]! <= limit), depth + 1);
        const hi = split(rows.filter(r => r.x[feature]! > limit), depth + 1);
        tree[at] = [feature, limit, lo, hi];
      }
      return at;
    }
    split(data.map(() => data[Math.floor(rng() * data.length)]!), 0);
    return tree;
  });
  return { names, trees };
}
