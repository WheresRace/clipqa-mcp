// Scanner speed on 1080p frames, without video decoding. Run: npx tsx benchmarks/study/speed.ts
import { Extractor } from "../../src/scan/extract.js";
import { random } from "./scenes.js";
const w = 1920, h = 1080, r = random(4), base = new Uint8Array(w * h * 3 / 2).map((_, i) => i < w * h ? 60 + ((i % w >> 5) * 37 + ((i / w) >> 5) * 91) % 140 + r() * 6 : 128);
for (const [name, step] of [["still", 0], ["moving", 6]] as const) {
  const frames = Array.from({ length: 6 }, (_, k) => { const f = base.slice(); for (let y = 0; y < h; y++) f.set(base.subarray(y * w, y * w + w - k * step), y * w + k * step); return f; });
  const e = new Extractor(w, h, 60); const t = performance.now(); for (let i = 0; i < 60; i++) e.push(frames[i % 6]!); const a = performance.now(); e.finish();
  console.log(name, `${((a - t) / 60).toFixed(1)} ms/frame to read, ${((performance.now() - a) / 60).toFixed(1)} ms/frame to analyse`);
}
