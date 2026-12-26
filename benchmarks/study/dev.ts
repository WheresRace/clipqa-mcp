// Details for the held-back training clips, for working on the detector. Run `npm run improve` once first, then:
//   node --import tsx benchmarks/study/dev.ts [family]
import { decide } from "../../src/scan/decide.js";
import { signatures } from "../../src/scan/catalog.js";
import { judge } from "./pool.js";
import { HELD, readClips } from "./cache.js";
import type { Drawn } from "./worker.js";

const focus = process.argv[2], started = Date.now();
const by = new Map<string, number[]>(), wrong = new Map<string, Map<string, number>>(), alarms = new Map<string, number>(), alarmKinds = new Map<string, number>(), examples: string[] = [], misses: string[] = [];
let clean = 0, alarmed = 0, extra = 0, extraClips = 0, ms = 0, frames = 0, found = 0, total = 0, named = 0;
const bump = (key: string, i: number) => { const v = by.get(key) ?? [0, 0, 0]; v[i]!++; by.set(key, v); };
const show = (d: Drawn) => {
  const { issues } = decide(d.evidence), o = judge(d, issues); ms += d.milliseconds; frames += d.evidence.frames;
  if (d.signature < 0) { clean++; if (issues.length) { alarmed++; for (const i of issues) alarmKinds.set(i.family, (alarmKinds.get(i.family) ?? 0) + 1); const k = `${d.context}:${d.ordinary.join("+")}`; alarms.set(k, (alarms.get(k) ?? 0) + 1); if (examples.length < 12) examples.push(`${d.seed} ${k} ${d.background} ${issues.map(i => `${i.family}@${i.on}-${i.off} a${i.measured.areaPercent} s${i.measured.strength} c${i.confidence}`).slice(0, 3).join(", ")}`); } return; }
  const s = signatures()[d.signature]!; total++;
  if (o.found) found++; if (o.named) named++; if (o.extra) { extra += o.extra; extraClips++; }
  for (const key of [s.family, `strength ${s.strength}`, `duration ${s.duration}`, `context ${s.context}`, `extent ${s.extent}`]) { bump(key, 0); if (o.found) bump(key, 1); if (o.named) bump(key, 2); }
  if (o.found && !o.named) { const m = wrong.get(s.family) ?? new Map<string, number>(); for (const i of issues) m.set(i.family, (m.get(i.family) ?? 0) + 1); wrong.set(s.family, m); }
  if (!o.found && (!focus || s.family === focus) && misses.length < 25) misses.push(`${d.seed} ${s.id} ${d.background} fps${d.fps} at ${d.truth!.on}-${d.truth!.off} change ${d.truth!.change.toFixed(0)}${issues.length ? ` got ${issues.map(i => `${i.family}@${i.on}`).join()}` : ""}`);
};
for await (const d of readClips(HELD)) if (d.seed < 20_000_000) show(d); // drawn scenes only; real.ts reports real footage
for (const [k, [n, f, m]] of by) console.log(k.padEnd(20), String(n).padStart(5), `found ${(f! / n! * 100).toFixed(0)}%`.padEnd(12), `named ${(m! / n! * 100).toFixed(0)}%`, wrong.has(k) ? [...wrong.get(k)!].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([a, b]) => `${a}:${b}`).join(" ") : "");
console.log(`\nFOUND ${(found / total * 100).toFixed(1)}%  NAMED ${(named / total * 100).toFixed(1)}%  CLEAN CLIPS ALARMED ${(alarmed / clean * 100).toFixed(1)}% of ${clean}  extra issues in ${(extraClips / total * 100).toFixed(1)}% of oddity clips  ${(ms / frames).toFixed(2)} ms/frame  ${((Date.now() - started) / 1000).toFixed(0)}s`);
console.log("alarms by scene:", [...alarms].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([a, b]) => `${a}=${b}`).join("  ")); console.log("alarms by kind:", [...alarmKinds].map(([a, b]) => `${a}=${b}`).join("  "));
console.log(examples.join("\n")); console.log("\nmissed:\n" + misses.join("\n"));
