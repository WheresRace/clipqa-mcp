// Where does the time go? Run: npx tsx benchmarks/study/profile.ts
import { Extractor } from "../../src/scan/extract.js";
import { decide } from "../../src/scan/decide.js";
import { signatures } from "../../src/scan/catalog.js";
import { drawClip, H, toYuv, W } from "./scenes.js";
let draw = 0, yuv = 0, push = 0, finish = 0, choose = 0, n = 0;
for (let i = 0; i < signatures().length; i += 400) {
  if (process.env.TRACE) console.log(i, signatures()[i]!.id);
  let t = performance.now(); const lap = () => { const v = performance.now() - t; t = performance.now(); return v; };
  const c = drawClip(i, signatures()[i]), a = lap(); if (process.env.TRACE) console.log("drawn", Math.round(a));
  const f = c.frames.map(x => toYuv(x)), b = lap(), e = new Extractor(W, H, c.fps); for (const x of f) e.push(x); const p = lap(), v = e.finish(), q = lap(); decide(v); const z = lap();
  if (a > 1500 || p > 300 || q > 300 || z > 100) console.log(signatures()[i]!.id, c.background, [a, b, p, q, z].map(Math.round).join(" "));
  draw += a; yuv += b; push += p; finish += q; choose += z; n++;
}
console.log({ clips: n, draw: draw / n, yuv: yuv / n, push: push / n, finish: finish / n, decide: choose / n });
