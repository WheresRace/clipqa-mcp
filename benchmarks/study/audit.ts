import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import { additionalIssues, decide } from "../../src/scan/decide.js";
import { signatures } from "../../src/scan/catalog.js";
import { readClips } from "./cache.js";
import type { Drawn, Job } from "./worker.js";
import { drawAll, interval, judge } from "./pool.js";

// Freeze both policies before opening the audit set. The two runs share extraction and matching.
const ref = "f651a0e6983150dd2b070b3f0a0de2ab9a49b4a3";
const load = (name: string) => JSON.parse(execFileSync("git", ["show", ref + ":src/scan/" + name + ".json"], { encoding: "utf8" }));
const old = { model: load("model"), thresholds: load("thresholds") };
const csv = ["seed,signature,previous_found,previous_named,previous_extra,current_found,current_named,current_extra,sensitive_found,sensitive_named,sensitive_extra"];
const counts = () => ({ found: 0, named: 0, alarm: 0, extra: 0, exact: 0 });
const before = counts(), after = counts(), sensitive = counts(), seen = new Set<number>(), sources = new Set<number>();
let faults = 0, controls = 0;
const drawn = process.argv.includes("--drawn");
function evaluate(clip: Drawn) {
  if (clip.seed < 101_000_000 || seen.has(clip.seed)) throw new Error("Invalid audit seed");
  seen.add(clip.seed);
  sources.add(Math.floor(clip.seed / 1000));
  if (clip.truth) faults++; else controls++;
  const row = [clip.seed, clip.truth ? signatures()[clip.signature]!.id : "untouched"];
  const previous = decide(clip.evidence, old).issues, current = decide(clip.evidence).issues;
  for (const [totals, issues] of [[before, previous], [after, current], [sensitive, [...current, ...additionalIssues(current, previous)]]] as const) {
    const o = judge(clip, issues);
    totals.found += +o.found;
    totals.named += +o.named;
    totals.exact += +(o.found && o.timing === 0);
    if (clip.truth) totals.extra += +(o.extra > 0);
    else totals.alarm += +(o.extra > 0);
    row.push(+o.found, +o.named, o.extra);
  }
  csv.push(row.join(","));
}
if (drawn) {
  const indices = Map.groupBy(signatures().map((s, i) => ({ family: s.family, i })), s => s.family);
  const jobs: Job[] = [];
  for (const group of indices.values()) {
    for (const fraction of [.125, .375, .625, .875]) {
      jobs.push({ seed: 200_000_000 + jobs.length, signature: group[Math.floor(group.length * fraction)]!.i, baseline: false });
    }
  }
  for (let i = 0; i < 96; ++i) jobs.push({ seed: 201_000_000 + i, signature: -1, baseline: false });
  await drawAll(jobs, evaluate);
} else {
  for await (const clip of readClips("benchmarks/study/.cache/real-audit-0.bin")) evaluate(clip);
}
if (!faults || !controls) throw new Error("Run real.ts draw --set audit --per-app 1 --turns 6 first");
function rate(k: number, n: number) {
  const pct = (x: number) => (100 * x).toFixed(1) + "%";
  return k + "/" + n + " - " + pct(k/n) + " (" + interval(k,n).map(pct).join(" to ") + ")";
}
const metrics = [
  ["Matched injected fault", "found", faults],
  ["Correct family", "named", faults],
  ["Matched at exact first frame", "exact", faults],
  ["Extra report in injected stretch", "extra", faults],
  ["Untouched stretch flagged", "alarm", controls],
] as const;
const name = drawn ? "synthetic" : "audit";
const report = [
  drawn ? "# Paired generated scenes" : "# Paired recording study", "",
  (drawn ? "Four examples per family, " : sources.size + " recordings, ") + faults + " injected stretches and " + controls + " untouched stretches. Both versions received the same decoded evidence. [Anonymous rows](" + name + ".csv)", "",
  "| Measure | 0.5.0 | Updated scanner | High sensitivity |", "|---|---|---|---|",
  ...metrics.map(([title, key, n]) => "| " + title + " | " + rate(before[key], n) + " | " + rate(after[key], n) + " | " + rate(sensitive[key], n) + " |"), "",
  "These descriptive 95% Wilson intervals treat stretches as independent. Stretches may overlap within a recording. High sensitivity was added after the initial comparison, so its results are exploratory. The baseline uses the model and thresholds from commit " + ref + ". See [method and limitations](../STUDY.md).", ""
].join("\n");
await fs.mkdir("docs/study", { recursive: true });
await fs.writeFile("docs/study/" + name + ".csv", csv.join("\n") + "\n");
await fs.writeFile("docs/study/" + name.toUpperCase() + ".md", report);
console.log(report);
