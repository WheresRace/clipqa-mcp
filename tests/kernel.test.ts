import { describe, expect, it } from "vitest";
import { Extractor } from "../src/scan/extract.js";
import { Extractor as Reference } from "./reference-extractor.js";
import { random } from "../benchmarks/study/scenes.js";

describe("WebAssembly kernel", () => {
  // 1366x770 leaves partly filled cells at the right and bottom edges.
  it.each([[320, 180], [640, 362], [1366, 770], [2560, 1440]])("gives the same evidence as the plain version at %ix%i", (w, h) => {
    const a = new Extractor(w, h, 30), b = new Reference(w, h, 30), r = random(w), base = new Uint8Array(w * h * 3 / 2).map((_, i) => (((i % w) >> 4) * 31 + ((i / w) >> 4) * 57 + r() * 12) & 255);
    for (let t = 0; t < 14; t++) {
      const f = base.slice();
      if (t >= 6 && t < 8) f.fill(250, 0, w * 40);
      if (t > 3) f.fill(t * 9, w * (h >> 1) + t * 5, w * (h >> 1) + t * 5 + 60);
      a.push(f); b.push(f);
    }
    const x = a.finish(), y = b.finish(), kept = ["luma", "u", "v", "chroma", "edge", "flat", "dark", "bright", "contrast", "activity", "moving"] as const;
    for (const name of kept) x.series[name].forEach((v, i) => expect(v, `${name} ${i}`).toBeCloseTo(y.series[name][i]!, 1));
    const key = (t: { on: number; off: number; cells: number; x0: number; y0: number }) => [t.on, t.off, t.cells, t.x0, t.y0].join();
    const plain = (e: { transients: Array<{ on: number; off: number; cells: number; x0: number; y0: number; compensated: boolean }> }) => e.transients.filter(t => !t.compensated).map(key).sort();
    expect(plain(x)).toEqual(plain(y));
    expect(x.transients.length).toBeGreaterThan(0);
  });
});
