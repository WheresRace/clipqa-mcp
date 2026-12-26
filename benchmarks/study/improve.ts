// The improvement loop. Each round proposes one change (a new decision tree, or a different limit) and keeps it
// only if clips it has not learned from are judged better. Only training seeds are used; `npm run study` uses others.
//   npm run improve                1000 rounds from scratch
//   npm run improve -- --fresh     draw the training clips again first
import fs from "node:fs/promises";
import { appendFileSync } from "node:fs";
import { serialize } from "node:v8";
import { DEFAULTS, decide, type Thresholds } from "../../src/scan/decide.js";
import { FEATURES, type Model, type Tree } from "../../src/scan/model.js";
import { drawAll, judge, plan } from "./pool.js";
import { fitFamilies, type Example } from "./families.js";
import { signatures } from "../../src/scan/catalog.js";
import { random } from "./scenes.js";
import { trainingRows, isHeld, type Drawn } from "./worker.js";
import { CACHE, HELD, readClips } from "./cache.js";

const flag = (name: string, value: number) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? Number(process.argv[i + 1]) : value; };
const TREES = flag("trees", 700), TWEAKS = flag("tweaks", 300), STEP = flag("step", 3), CLEAN = flag("clean", 2500), DEPTH = 5, RATE = .12, BINS = 32;
const started = Date.now(), log = (m: string) => console.log(`[${((Date.now() - started) / 1000).toFixed(0)}s] ${m}`);

// ---- Clips are drawn once and appended to a file, so an interrupted run carries on where it stopped.
const [part, parts] = (process.argv[process.argv.indexOf("--shard") + 1] ?? "").includes("/") && process.argv.includes("--shard") ? process.argv[process.argv.indexOf("--shard") + 1]!.split("/").map(Number) as [number, number] : [0, 1];
const jobs = plan("train", { step: STEP, clean: CLEAN }).filter((_, i) => i % parts === part).map(j => ({ ...j, rows: true })), wanted = new Set(jobs.map(j => j.seed));
if (process.argv.includes("--fresh")) await fs.rm(CACHE, { force: true });
await fs.mkdir("benchmarks/study/.cache", { recursive: true });
const seen = new Set<number>(); for await (const d of readClips()) seen.add(d.seed);
const missing = jobs.filter(j => !seen.has(j.seed)); let drawn = 0, batch: Buffer[] = [];
if (missing.length) await drawAll(missing, d => {
  const body = serialize(d), head = Buffer.alloc(4); head.writeUInt32LE(body.length); batch.push(head, body); drawn++;
  if (drawn % 200 === 0 || drawn === missing.length) { appendFileSync(CACHE, Buffer.concat(batch)); batch = []; log(`drew ${drawn}/${missing.length} clips`); }
});
if (process.argv.includes("--draw-only")) process.exit(0);

const K = FEATURES.length, rows: Float32Array[] = [], label: number[] = [], weight: number[] = [], check: boolean[] = [], held: Drawn[] = []; let clips = 0;
// Real footage (benchmarks/study/real.ts draw --set train), with --with-real, counts double: it is what the scanner is for.
const REAL = 20_000_000, isReal = (d: Drawn) => d.seed >= REAL, files = (await fs.readdir("benchmarks/study/.cache")).filter(f => process.argv.includes("--with-real") && f.startsWith("real-train-")).sort().map(f => `benchmarks/study/.cache/${f}`); let real = 0;
// Retire the original test set into development only when explicitly requested.
const pilot = process.argv.includes("--retire-pilot");
if (pilot && files.length) throw new Error("Use separate footage for the audit.");
async function* everything() {
  yield* readClips();
  for (const f of files) yield* readClips(f);
  if (pilot) {
    for await (const d of readClips("benchmarks/study/.cache/real-test-0.bin")) {
      yield { ...d, ...trainingRows(d.evidence, d.truth) };
    }
  }
}
const examples: Example[] = [];
for await (const d of everything()) {
  if (!isReal(d) && !wanted.has(d.seed)) continue;
  clips++; const times = isReal(d) ? 2 : 1; if (isReal(d)) real++;
  const good = d.labels!.reduce((a, b) => a + b, 0), keep = pilot && isReal(d) ? Math.floor(d.seed / 1000000) % 5 === 0 : isHeld(d.seed);
  d.labels!.forEach((y, i) => { rows.push(d.rows!.slice(i * K, i * K + K)); label.push(y); weight.push(times * (y ? 1 / Math.sqrt(good) : .5)); check.push(keep); });
  if (!keep && good) {
    const sig = signatures()[d.signature]!;
    if (sig.extent !== "full" && !["flicker", "zfight", "stuck-area", "tear", "stuck-pixel", "missing-texture", "line", "bars"].includes(sig.family)) {
      let best = -Infinity, selected = 0;
      d.labels!.forEach((y, i) => {
        const mass = d.rows![i * K + 2]! / 2 + d.rows![i * K + 4]!;
        if (y && mass > best) { best = mass; selected = i; }
      });
      examples.push({ family: sig.family, x: d.rows!.slice(selected * K, (selected + 1) * K) });
    }
  }
  if (keep) { delete d.rows; delete d.labels; held.push(d); }
}
// The held-back clips on their own: all that dev.ts needs.
await fs.writeFile(HELD, Buffer.concat(held.flatMap(d => { const body = serialize(d), head = Buffer.alloc(4); head.writeUInt32LE(body.length); return [head, body]; })));
log(`${clips} training clips (${real} from real footage), ${held.length} held back`);
const N = rows.length;
log(`${N} candidates, ${label.reduce((a, b) => a + b, 0)} from real oddities`);

const edges = Array.from({ length: K }, (_, f) => { const v = Array.from({ length: 4000 }, (_, i) => rows[Math.floor(i / 4000 * N)]![f]!).sort((a, b) => a - b); return [...new Set(Array.from({ length: BINS - 1 }, (_, b) => v[Math.floor((b + 1) / BINS * v.length)]!))]; });
const binned = edges.map((cuts, f) => Uint8Array.from({ length: N }, (_, i) => { const v = rows[i]![f]!; let lo = 0, hi = cuts.length; while (lo < hi) { const m = (lo + hi) >> 1; if (v <= cuts[m]!) hi = m; else lo = m + 1; } return lo; }));
const train = Uint32Array.from(rows.keys()).filter(i => !check[i]), test = Uint32Array.from(rows.keys()).filter(i => check[i]);
const r = random(2026), F = new Float64Array(N);
const share = train.reduce((a, i) => a + label[i]! * weight[i]!, 0) / train.reduce((a, i) => a + weight[i]!, 0), bias = Math.log(share / (1 - share)); F.fill(bias);
const loss = () => { let s = 0, w = 0; for (const i of test) { const p = 1 / (1 + Math.exp(-F[i]!)); s -= weight[i]! * Math.log(Math.max(1e-7, label[i] ? p : 1 - p)); w += weight[i]!; } return s / w; };

function grow(): Tree {
  const G = new Float64Array(N), Hs = new Float64Array(N), sample = train.filter(() => r() < .5), use = Array.from({ length: K }, (_, f) => f).filter(() => r() < .6), tree: Tree = [];
  for (const i of sample) { const p = 1 / (1 + Math.exp(-F[i]!)); G[i] = weight[i]! * (label[i]! - p); Hs[i] = weight[i]! * p * (1 - p); }
  const build = (list: Uint32Array, depth: number): number => {
    let g = 0, h = 0; for (const i of list) { g += G[i]!; h += Hs[i]!; }
    const at = tree.push([-1, Math.round(RATE * g / (h + 2) * 1e4) / 1e4, 0, 0]) - 1;
    if (depth === DEPTH || list.length < 60) return at;
    let best = { gain: .5, f: -1, b: 0 };
    for (const f of use) {
      const hg = new Float64Array(BINS), hh = new Float64Array(BINS), col = binned[f]!; for (const i of list) { hg[col[i]!]! += G[i]!; hh[col[i]!]! += Hs[i]!; }
      let a = 0, b = 0; for (let k = 0; k < edges[f]!.length; k++) { a += hg[k]!; b += hh[k]!; if (b < 3 || h - b < 3) continue; const gain = a * a / (b + 2) + (g - a) ** 2 / (h - b + 2) - g * g / (h + 2); if (gain > best.gain) best = { gain, f, b: k }; }
    }
    if (best.f < 0) return at;
    const col = binned[best.f]!, left = build(list.filter(i => col[i]! <= best.b), depth + 1), right = build(list.filter(i => col[i]! > best.b), depth + 1);
    tree[at] = [best.f, edges[best.f]![best.b]!, left, right]; return at;
  };
  build(sample, 0); return tree;
}
const model: Model = { bias, cut: .5, trees: [], ...(examples.length >= 100 ? { families: fitFamilies(examples) } : {}) };
let low = loss(), used = 0; log(`loss before any round: ${low.toFixed(4)}`);
for (let round = 1; round <= TREES; round++) {
  const tree = grow(), add = (sign: number) => { for (let i = 0; i < N; i++) { let at = 0; const x = rows[i]!; while (tree[at]![0]! >= 0) at = x[tree[at]![0]!]! <= tree[at]![1]! ? tree[at]![2]! : tree[at]![3]!; F[i]! += sign * tree[at]![1]!; } };
  add(1); const now = loss();
  if (now < low - 1e-6) { low = now; model.trees.push(tree); used++; } else add(-1);
  if (round % 100 === 0) log(`round ${round}: ${used} kept, loss ${low.toFixed(4)}`);
}

// ---- Limits: random tweaks, judged on whole clips. Found oddities count for, clean clips with alarms count against.
let limits: Thresholds = { ...DEFAULTS };
// Drawn and real clips each count for half, however many there are of either.
if (pilot && !real) throw new Error("Retired pilot evidence is missing");
const groups = [held.filter(d => !isReal(d)), held.filter(isReal)].filter(g => g.some(d => d.truth) && g.some(d => !d.truth));
if (!groups.length) throw new Error("Need both untouched and injected validation clips. Increase the training sample.");
const scores = new WeakMap();
const measureOne = (list: Drawn[], limit: Thresholds, m: Model) => {
  let found = 0, named = 0, total = 0, alarms = 0, clean = 0, extra = 0;
  for (const d of list) { const o = judge(d, decide(d.evidence, { thresholds: limit, model: m, scores }).issues); if (d.truth) { total++; if (o.found) found++; if (o.named) named++; if (o.extra) extra++; } else { clean++; if (o.extra) alarms++; } }
  return { found: found / total, named: named / total, alarms: alarms / clean, extra: extra / total, value: found / total + .5 * named / total - 1.3 * alarms / clean - .3 * extra / total };
};
const measure = (limit: Thresholds, m: Model) => { const each = groups.map(g => measureOne(g, limit, m)), mean = (k: keyof (typeof each)[number]) => each.reduce((a, e) => a + e[k], 0) / each.length; return { found: mean("found"), named: mean("named"), alarms: mean("alarms"), extra: mean("extra"), value: mean("value"), each }; };
let best = measure(limits, model), changes = 0; log(`limits before: ${JSON.stringify(best)}`);
const names = Object.keys(limits) as Array<keyof Thresholds>;
for (let round = 1; round <= TWEAKS; round++) {
  const next = { ...limits }, m = { ...model };
  if (round % 6 === 0) m.cut = Math.max(.1, Math.min(.98, model.cut + (r() - .5) * .3));
  else { const k = names[Math.floor(r() * names.length)]!; next[k] = Number((next[k] * Math.exp((r() - .5) * .9)).toPrecision(3)); }
  m.cut = Math.round(m.cut * 1000) / 1000;
  const now = measure(next, m);
  if (now.value > best.value) { best = now; limits = next; model.cut = Math.round(m.cut * 1000) / 1000; changes++; }
  if (round % 50 === 0) log(`round ${TREES + round}: ${changes} limit changes kept, found ${(best.found * 100).toFixed(1)}%, clean clips alarmed ${(best.alarms * 100).toFixed(1)}%`);
}
await fs.writeFile("src/scan/model.json", `${JSON.stringify(model)}\n`);
await fs.writeFile("src/scan/thresholds.json", `${JSON.stringify(limits, null, 2)}\n`);
await fs.writeFile("benchmarks/study/improve-log.json", `${JSON.stringify({ rounds: TREES + TWEAKS, kept: used + changes, trees: used, limitChanges: changes, familyExamples: examples.length, trainingClips: clips, realClips: real, retiredPilot: pilot, candidates: N, heldBack: best }, null, 2)}\n`);
log(`${TREES + TWEAKS} rounds tried, ${used + changes} kept. Held-back training clips: ${JSON.stringify(best)}`);
